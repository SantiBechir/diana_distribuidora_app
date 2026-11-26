const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Cargar el núcleo TS puro sin arrancar Expo ni el runtime nativo.
const modules = new Map();
function load(file) {
  const filename = path.resolve(file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {};
  modules.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = name => name.startsWith('.') ? load(path.resolve(path.dirname(filename), `${name}.ts`)) : require(name);
  vm.runInThisContext(`(function(require,exports){${code}\n})`, { filename })(localRequire, exports);
  return exports;
}
const { LocalStore } = load('src/offline/LocalStore.ts');
const { SyncEngine } = load('src/offline/SyncEngine.ts');
const { OfflineClienteRepository, OfflineProductoRepository, OfflineProveedorRepository } = load('src/repositories/local/OfflineRepositories.ts');

function local(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  let rejectQueue = false;
  const connection = {
    async exec(sql) { db.exec(sql); },
    async run(sql, ...args) {
      if (rejectQueue && sql.includes('INSERT INTO sync_outbox')) throw new Error('Simulación de disco lleno');
      return db.prepare(sql).run(...args);
    },
    async first(sql, ...args) { return db.prepare(sql).get(...args) ?? null; },
    async all(sql, ...args) { return db.prepare(sql).all(...args); },
  };
  const store = new LocalStore(async () => connection, randomUUID);
  return { db, store, close: () => db.close(), rejectQueue: () => { rejectQueue = true; },
    clientes: new OfflineClienteRepository(store, randomUUID), productos: new OfflineProductoRepository(store, randomUUID),
    proveedores: new OfflineProveedorRepository(store, randomUUID) };
}

function server() {
  const records = { clientes: new Map(), productos: new Map(), proveedores: new Map() };
  const receipts = new Set();
  return { records, receipts,
    async apply(change) {
      if (receipts.has(change.operationId)) return;
      const table = records[change.entity];
      if (change.action === 'delete') table.delete(change.recordId);
      else {
        if (change.action === 'update' && !table.has(change.recordId)) throw Object.assign(new Error('El registro fue eliminado'), { retryable: false });
        table.set(change.recordId, { ...table.get(change.recordId), ...change.payload, id: change.recordId, updated_at: '2026-11-04T12:00:00Z' });
      }
      receipts.add(change.operationId);
    },
    async list(entity) { return [...records[entity].values()].map(row => ({ ...row })); },
  };
}

test('Alta, edición, búsqueda y archivado funcionan sin servidor y sobreviven al cierre', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-offline-'));
  const filename = path.join(folder, 'demo.db');
  let app = local(filename);
  try {
    const cliente = await app.clientes.create({ nombre: 'Cliente offline', cuil: '20-33444555-9', notas: 'Entrega mañana' });
    await app.clientes.update(cliente.id, { nombre: 'Cliente editado', telefono: '3442-456789' });
    const producto = await app.productos.create({ nombre: 'Papas', precio_costo_centavos: 101, precio_venta_centavos: 203 });
    await app.productos.archive(producto.id);
    const proveedor = await app.proveedores.create({ nombre: 'Proveedor', saldo_centavos: 12345 });
    await app.proveedores.update(proveedor.id, { telefono: '3442-456789' });
    assert.equal((await app.clientes.search('20334445559'))[0].id, cliente.id);
    const pending = await app.store.queue();
    assert.equal(pending.length, 3);
    assert.ok(pending.every(item => item.action === 'create'));
    app.close();
    app = local(filename);
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Cliente editado');
    assert.equal((await app.clientes.getById(cliente.id)).notas, 'Entrega mañana');
    assert.equal((await app.productos.getAll()).length, 0);
    assert.equal((await app.productos.getAll(true))[0].activo, false);
    assert.equal((await app.proveedores.getById(proveedor.id)).saldo_centavos, 12345);
    assert.deepEqual((await app.store.queue()).map(item => item.operationId), pending.map(item => item.operationId));
    const remote = server();
    const engine = new SyncEngine(app.store, remote);
    await engine.initialize();
    engine.setOnline(true);
    await engine.sync();
    assert.equal(remote.records.clientes.size, 1);
    assert.equal(remote.records.productos.size, 1);
    assert.equal(remote.records.proveedores.size, 1);
    assert.equal((await app.store.queue()).length, 0);
    assert.equal(remote.records.clientes.get(cliente.id).nombre, 'Cliente editado');
  } finally { app.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('Un fallo de SQLite revierte juntos el registro y la cola', async () => {
  const app = local();
  try {
    await app.store.initialize();
    app.rejectQueue();
    await assert.rejects(() => app.clientes.create({ nombre: 'No persistir' }), /disco lleno/);
    assert.equal((await app.clientes.getAll()).length, 0);
    assert.equal((await app.store.queue()).length, 0);
  } finally { app.close(); }
});

test('Corte después del commit remoto y reinicio: reintenta el mismo UUID sin duplicar', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-retry-'));
  const filename = path.join(folder, 'demo.db');
  let app = local(filename);
  const remote = server();
  let loseResponse = true;
  const gateway = { ...remote, async apply(change) {
    await remote.apply(change);
    if (loseResponse) { loseResponse = false; throw new Error('Conexión cortada después del commit'); }
  } };
  try {
    const cliente = await app.clientes.create({ nombre: 'Sin duplicados' });
    const operationId = (await app.store.queue())[0].operationId;
    let engine = new SyncEngine(app.store, gateway);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    assert.equal((await app.store.queue()).length, 1);
    assert.equal(remote.records.clientes.size, 1);
    app.close(); app = local(filename);
    assert.equal((await app.store.queue())[0].operationId, operationId);
    engine = new SyncEngine(app.store, gateway);
    await engine.initialize();
    await app.store.retry();
    engine.setOnline(true); await engine.sync();
    assert.equal((await app.store.queue()).length, 0);
    assert.equal(remote.receipts.size, 1);
    assert.equal(remote.records.clientes.get(cliente.id).nombre, 'Sin duplicados');
  } finally { app.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('Una edición durante un envío no se confirma ni se pierde con la respuesta anterior', async () => {
  const app = local();
  const remote = server();
  const cliente = await app.clientes.create({ nombre: 'Nombre inicial' });
  let edit = true;
  const gateway = { ...remote, async apply(change) {
    await remote.apply(change);
    if (edit) { edit = false; await app.clientes.update(cliente.id, { nombre: 'Nombre nuevo' }); }
  } };
  try {
    const engine = new SyncEngine(app.store, gateway);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    assert.equal((await app.store.queue()).length, 0);
    assert.equal(remote.records.clientes.size, 1);
    assert.equal(remote.records.clientes.get(cliente.id).nombre, 'Nombre nuevo');
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Nombre nuevo');
    assert.equal(remote.receipts.size, 2);
  } finally { app.close(); }
});

test('Descargas protegen cambios pendientes, altas locales y ediciones posteriores al inicio', async () => {
  const app = local();
  try {
    const cliente = await app.clientes.create({ nombre: 'Local' });
    const barrier = await app.store.barrier();
    await app.store.merge('clientes', [], barrier);
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Local');
    await app.store.acknowledge((await app.store.queue())[0]);
    await app.store.merge('clientes', [{ ...cliente, nombre: 'Respuesta vieja' }], barrier);
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Local');
    const before = await app.store.barrier();
    await app.clientes.update(cliente.id, { nombre: 'Editado durante descarga' });
    await app.store.acknowledge((await app.store.queue())[0]);
    await app.store.merge('clientes', [], before);
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Editado durante descarga');
    await app.store.merge('clientes', [], await app.store.barrier());
    assert.equal(await app.clientes.getById(cliente.id), null);
  } finally { app.close(); }
});

test('Los errores permanentes quedan visibles y corregir el registro genera un reintento nuevo', async () => {
  const app = local();
  const remote = server();
  let reject = true;
  const gateway = { ...remote, async apply(change) {
    if (reject) throw Object.assign(new Error('Dato rechazado por el servidor'), { retryable: false });
    await remote.apply(change);
  } };
  try {
    const cliente = await app.clientes.create({ nombre: 'Para corregir' });
    const first = (await app.store.queue())[0].operationId;
    const engine = new SyncEngine(app.store, gateway);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    assert.equal(engine.getSnapshot().queue[0].status, 'failed');
    assert.match(engine.getSnapshot().queue[0].error, /rechazado/);
    engine.setOnline(false);
    await app.clientes.update(cliente.id, { nombre: 'Corregido' });
    const next = (await app.store.queue())[0];
    assert.notEqual(next.operationId, first);
    assert.equal(next.status, 'pending');
    reject = false;
    engine.setOnline(true); await engine.sync();
    assert.equal(remote.records.clientes.get(cliente.id).nombre, 'Corregido');
    assert.equal((await app.store.queue()).length, 0);
  } finally { app.close(); }
});

test('Las ediciones envían solo sus campos y no pisan saldos actualizados por el servidor', async () => {
  const app = local();
  const remote = server();
  try {
    const cliente = await app.clientes.create({ nombre: 'Cliente', saldo_centavos: 100 });
    const engine = new SyncEngine(app.store, remote);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    engine.setOnline(false);
    remote.records.clientes.get(cliente.id).saldo_centavos = 999;
    await app.clientes.update(cliente.id, { nombre: 'Nuevo nombre' });
    assert.deepEqual((await app.store.queue())[0].payload, { nombre: 'Nuevo nombre' });
    engine.setOnline(true); await engine.sync();
    assert.equal((await app.clientes.getById(cliente.id)).saldo_centavos, 999);
  } finally { app.close(); }
});

test('Eliminar un alta pendiente conserva una operación de eliminación por si hubo un commit remoto', async () => {
  const app = local();
  const remote = server();
  try {
    const cliente = await app.clientes.create({ nombre: 'Eliminar' });
    await remote.apply((await app.store.queue())[0]);
    await app.clientes.delete(cliente.id);
    assert.equal(await app.clientes.getById(cliente.id), null);
    assert.equal((await app.store.queue())[0].action, 'delete');
    const engine = new SyncEngine(app.store, remote);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    assert.equal(remote.records.clientes.size, 0);
    assert.equal((await app.store.queue()).length, 0);
  } finally { app.close(); }
});
