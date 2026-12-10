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
  const localRequire = name => {
    if (name === '../repositories') return {};
    return name.startsWith('.') ? load(path.resolve(path.dirname(filename), `${name}.ts`)) : require(name);
  };
  vm.runInThisContext(`(function(require,exports){${code}\n})`, { filename })(localRequire, exports);
  return exports;
}
const { LocalStore } = load('src/offline/LocalStore.ts');
const { OfflinePedidoRepository } = load('src/repositories/local/OfflinePedidoRepository.ts');
const { clientesVisibles } = load('src/utils/clientSearch.ts');
const { matchesPedido, proveedoresDePedido } = load('src/utils/pedido.ts');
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
  return {
    db, store, close: () => db.close(), rejectQueue: () => { rejectQueue = true; },
    pedidos: new OfflinePedidoRepository(store, randomUUID),
    clientes: new OfflineClienteRepository(store, randomUUID),
    productos: new OfflineProductoRepository(store, randomUUID),
    proveedores: new OfflineProveedorRepository(store, randomUUID),
  };
}

function server() {
  const records = {
    clientes: new Map(),
    productos: new Map(),
    proveedores: new Map(),
    pedidos: new Map(),
    pagos_clientes: new Map(),
    pagos_proveedores: new Map(),
  };
  const receipts = new Set();
  return {
    records, receipts,
    async apply(change) {
      if (receipts.has(change.operationId)) return;
      const table = records[change.entity];
      if (change.action === 'delete') table.delete(change.recordId);
      else {
        if (change.action === 'update' && !table.has(change.recordId)) throw Object.assign(new Error('El registro fue eliminado'), { retryable: false });
        table.set(change.recordId, { ...table.get(change.recordId), ...change.payload, id: change.recordId, updated_at: '2026-11-27T12:00:00Z' });
      }
      receipts.add(change.operationId);
    },
    async list(entity) { return [...records[entity].values()].map(row => ({ ...row })); },
  };
}

test('Alta, edición, búsqueda y baja de producto funcionan sin servidor y sobreviven al cierre', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-offline-'));
  const filename = path.join(folder, 'demo.db');
  let app = local(filename);
  try {
    const cliente = await app.clientes.create({ nombre: 'Cliente offline', cuil: '20-33444555-9', notas: 'Entrega mañana' });
    await app.clientes.update(cliente.id, { nombre: 'Cliente editado', telefono: '3442-456789' });
    const producto = await app.productos.create({ nombre: 'Papas', unidad: 'Cajón', precio_costo_centavos: 101, precio_venta_centavos: 203 });
    assert.equal((await app.productos.getById(producto.id)).unidad, 'Cajón');
    await app.productos.archive(producto.id);
    const proveedor = await app.proveedores.create({ nombre: 'Proveedor', direccion: 'Ruta 14' });
    await app.proveedores.update(proveedor.id, { direccion: 'Ruta 14 Km 120' });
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
    assert.equal((await app.proveedores.getById(proveedor.id)).direccion, 'Ruta 14 Km 120');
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
  const gateway = {
    ...remote, async apply(change) {
      await remote.apply(change);
      if (loseResponse) { loseResponse = false; throw new Error('Conexión cortada después del commit'); }
    },
  };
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
  const gateway = {
    ...remote, async apply(change) {
      await remote.apply(change);
      if (edit) { edit = false; await app.clientes.update(cliente.id, { nombre: 'Nombre nuevo' }); }
    },
  };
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
  const gateway = {
    ...remote, async apply(change) {
      if (reject) throw Object.assign(new Error('Dato rechazado por el servidor'), { retryable: false });
      await remote.apply(change);
    },
  };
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

test('Las ediciones envían solo sus campos modificados', async () => {
  const app = local();
  const remote = server();
  try {
    const cliente = await app.clientes.create({ nombre: 'Cliente' });
    const engine = new SyncEngine(app.store, remote);
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    engine.setOnline(false);
    await app.clientes.update(cliente.id, { nombre: 'Nuevo nombre' });
    assert.deepEqual((await app.store.queue())[0].payload, { nombre: 'Nuevo nombre' });
    engine.setOnline(true); await engine.sync();
    assert.equal((await app.clientes.getById(cliente.id)).nombre, 'Nuevo nombre');
  } finally { app.close(); }
});

test('Clientes muestra todos ordenados por más recientes y busca por nombre o CUIL', () => {
  const clientes = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), nombre: 'Almacén ' + i,
    cuil: i === 0 ? '20-33444555-9' : null, created_at: new Date(2026, 0, i + 1).toISOString(),
  }));
  assert.deepEqual(clientesVisibles(clientes, '').map(c => c.id), ['11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0']);
  assert.deepEqual(clientesVisibles(clientes, '20334445559').map(c => c.id), ['0']);
  assert.equal(clientesVisibles(clientes, 'almacén').length, 12);
});

async function fixturePedido(app) {
  const cliente = await app.clientes.create({ nombre: 'Cliente' });
  const producto = await app.productos.create({ nombre: 'Mercadería', precio_costo_centavos: 200, precio_venta_centavos: 400 });
  const proveedor = await app.proveedores.create({ nombre: 'Distribuidora Notari' });
  return {
    pedido: { cliente_id: cliente.id, fecha: '2026-11-26T12:00:00Z' },
    lineas: [{
      producto_id: producto.id, proveedor_id: proveedor.id, cantidad: 2,
      precio_unit_costo_centavos: 300000, precio_unit_venta_centavos: 500000,
    }],
  };
}

test('Pedido completo sobrevive al cierre, conserva UUID, aplica filtros y calcula la ganancia editada', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-pedido-'));
  const filename = path.join(folder, 'app.db');
  let app = local(filename);
  try {
    const input = await fixturePedido(app);
    const p = await app.pedidos.create(input);
    const linea = { ...p.pedido_lineas[0], cantidad: 3 };
    await app.pedidos.update(p.id, { lineas: [linea] });
    const op = (await app.store.queue()).find(q => q.entity === 'pedidos');
    assert.equal(op.action, 'create');
    app.close(); app = local(filename);
    const restored = await app.pedidos.getById(p.id);
    assert.equal(restored.total_costo_centavos, 900000);
    assert.equal(restored.total_centavos, 1500000);
    assert.equal(restored.total_centavos - restored.total_costo_centavos, 600000);
    assert.equal(await app.pedidos.getGananciaTotal(), 0); // Impago no suma ganancia
    assert.equal(restored.pedido_lineas[0].id, linea.id);
    assert.equal((await app.store.queue()).find(q => q.entity === 'pedidos').operationId, op.operationId);
    const filtros = { clienteId: input.pedido.cliente_id, estado: 'Impago', desde: new Date(p.fecha), hasta: new Date(p.fecha) };
    assert.equal((await app.pedidos.getAll(filtros)).length, 1);
    for (const cambio of [{ estado: 'Cancelado' }, { clienteId: randomUUID() }, { desde: new Date('2026-11-27') }])
      assert.equal((await app.pedidos.getAll({ ...filtros, ...cambio })).length, 0);
    await app.pedidos.cancel(p.id);
    await assert.rejects(() => app.pedidos.update(p.id, { lineas: [linea] }), /sin cobros/);
    assert.equal((await app.pedidos.getById(p.id)).pedido_lineas.length, 1);
    assert.equal(await app.pedidos.getGananciaTotal(), 0);
  } finally { app.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('RF3.5 y RF3.3: el último pedido actualiza el producto y editar manualmente el producto tiene efecto real', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const productoId = input.lineas[0].producto_id;
    const primero = await app.pedidos.create(input);
    assert.equal((await app.productos.getById(productoId)).precio_costo_centavos, 300000);
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 500000);

    // Edición manual en catálogo (RF3.3) prevalece y no queda tapada por el pedido anterior.
    await app.productos.update(productoId, { precio_costo_centavos: 350000, precio_venta_centavos: 550000 });
    assert.equal((await app.productos.getById(productoId)).precio_costo_centavos, 350000);
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 550000);

    // Pedido retroactivo (fecha más vieja) no pisa el precio actual.
    const retro = await app.pedidos.create({
      pedido: { ...input.pedido, fecha: '2026-01-01T12:00:00Z' },
      lineas: [{ ...input.lineas[0], precio_unit_costo_centavos: 50, precio_unit_venta_centavos: 60 }],
    });
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 550000);

    // Un nuevo pedido más reciente sí vuelve a actualizar los precios del producto (RF3.5).
    await new Promise(resolve => setTimeout(resolve, 5));
    const segunda = { ...input.lineas[0], precio_unit_costo_centavos: 80000, precio_unit_venta_centavos: 120000 };
    const ultimo = await app.pedidos.create({ pedido: input.pedido, lineas: [...input.lineas, segunda] });
    assert.equal((await app.productos.getById(productoId)).precio_costo_centavos, 80000);
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 120000);

    // Editar el último pedido actualiza el precio y cancelar restaura el del vigente anterior.
    await app.pedidos.update(ultimo.id, { lineas: [{ ...segunda, precio_unit_venta_centavos: 130000 }] });
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 130000);
    await app.pedidos.cancel(ultimo.id);
    assert.equal((await app.productos.getById(productoId)).precio_venta_centavos, 500000);
    assert.equal((await app.pedidos.getById(primero.id)).pedido_lineas[0].precio_unit_venta_centavos, 500000);
    assert.equal((await app.pedidos.getById(retro.id)).pedido_lineas[0].precio_unit_venta_centavos, 60);
  } finally { app.close(); }
});

test('Búsqueda libre de pedidos por cliente, proveedor, fecha y número de pedido (CU2 FA3)', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const p = await app.pedidos.create(input);
    const conNumero = { ...p, numero_pedido: 42 };
    assert.equal(proveedoresDePedido(conNumero), 'Distribuidora Notari');
    assert.equal(matchesPedido(conNumero, 'cliente'), true);
    assert.equal(matchesPedido(conNumero, 'notari'), true);
    assert.equal(matchesPedido(conNumero, '#42'), true);
    assert.equal(matchesPedido(conNumero, '42'), true);
    assert.equal(matchesPedido(conNumero, '#'), false);
    assert.equal(matchesPedido(conNumero, '#   '), false);
    assert.equal(matchesPedido(conNumero, '2026-11-26'), true);
    assert.equal(matchesPedido(conNumero, 'inexistente'), false);
  } finally { app.close(); }
});

test('El detalle con cobros permanece consultable y bloquea editar y cancelar localmente', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const pedido = await app.pedidos.create(input);
    await app.store.acknowledge((await app.store.queue()).find(q => q.entity === 'pedidos'));
    const row = await app.store.get('pedidos', pedido.id);
    const detalle = { ...pedido, estado: 'Pagado Parcialmente', pagos_clientes: [{ id: randomUUID(), cobro_id: randomUUID(), monto_centavos: 250 }] };
    await app.store.merge('pedidos', [{ ...row, detalle }], await app.store.barrier());
    assert.equal((await app.pedidos.getById(pedido.id)).pagos_clientes.length, 1);
    await assert.rejects(() => app.pedidos.cancel(pedido.id), /sin cobros/);
    await assert.rejects(() => app.pedidos.update(pedido.id, input), /sin cobros/);
    assert.equal((await app.store.queue()).filter(change => change.entity === 'pedidos').length, 0);
  } finally { app.close(); }
});

test('Un catálogo rechazado detiene su pedido; un cobro concurrente deja la edición fallida en la cola', async () => {
  const app = local(); const remote = server(); let rechazarProveedor = true; let intentosPedido = 0;
  try {
    const input = await fixturePedido(app);
    const p = await app.pedidos.create(input);
    const engine = new SyncEngine(app.store, {
      ...remote, async apply(change) {
        if (change.entity === 'proveedores' && rechazarProveedor) throw Object.assign(new Error('Proveedor rechazado'), { retryable: false });
        if (change.entity === 'pedidos') { intentosPedido++; throw Object.assign(new Error('El pedido ya tiene cobros'), { retryable: false }); }
        await remote.apply(change);
      },
    });
    await engine.initialize(); engine.setOnline(true); await engine.sync();
    assert.equal(intentosPedido, 0);
    rechazarProveedor = false; await engine.retry();
    assert.equal(intentosPedido, 1);
    const pendiente = (await app.store.queue()).find(q => q.entity === 'pedidos');
    assert.equal(pendiente.status, 'failed'); assert.match(pendiente.error, /cobros/);
    assert.equal((await app.pedidos.getById(p.id)).pedido_lineas.length, 1);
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

async function registrarCobro(app, draft, esNuevo = true) {
  const id = draft.id ?? randomUUID();
  const datos = (await app.store.finanzas()).prepararCobro({
    id, fecha: '2026-11-26T12:00:00Z', ...draft,
  });
  await app.store.write('pagos_clientes', id, { nombre: 'Cobro de cliente', ...datos }, esNuevo);
  return datos;
}

async function registrarPagoProv(app, draft, esNuevo = true) {
  const id = draft.id ?? randomUUID();
  const datos = (await app.store.finanzas()).prepararPagoProveedor({
    id, fecha: '2026-11-26T12:00:00Z', ...draft,
  });
  await app.store.write('pagos_proveedores', id, { nombre: 'Pago a proveedor', ...datos }, esNuevo);
  return datos;
}

test('Cobros múltiples persisten, se corrigen y rechazan excedentes (sin crédito)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-pagos-'));
  const file = path.join(dir, 'app.db'); let app = local(file);
  try {
    const input = await fixturePedido(app);
    const titular = input.pedido.cliente_id;
    let dia = 1;
    const nuevo = precio => app.pedidos.create({
      ...input,
      pedido: { ...input.pedido, fecha: new Date(2026, 0, dia++, 12).toISOString() },
      lineas: [{ ...input.lineas[0], cantidad: 1, precio_unit_venta_centavos: precio }],
    });
    const a = await nuevo(1000000), b = await nuevo(800000);

    // Rechaza cobrar más del saldo pendiente de los pedidos seleccionados (sin crédito)
    await assert.rejects(
      () => registrarCobro(app, { cliente_id: titular, pedidos: [a.id], monto_centavos: 1200000 }),
      /supera/
    );

    const cobro = await registrarCobro(app, { cliente_id: titular, pedidos: [b.id, a.id], monto_centavos: 1200000 });
    assert.deepEqual(cobro.reparto, { [a.id]: 1000000, [b.id]: 200000 });
    assert.equal((await app.pedidos.getById(a.id)).estado, 'Pagado');
    assert.equal((await app.pedidos.getById(b.id)).estado, 'Pagado Parcialmente');

    // Modificar pago reduciendo monto: B vuelve a Impago y A queda Pagado Parcialmente
    const corregido = await registrarCobro(app, { id: cobro.id, cliente_id: titular, pedidos: [a.id, b.id], monto_centavos: 700000 }, false);
    assert.deepEqual(corregido.reparto, { [a.id]: 700000 });
    assert.equal((await app.pedidos.getById(a.id)).estado, 'Pagado Parcialmente');
    assert.equal((await app.pedidos.getById(b.id)).estado, 'Impago');

    app.close(); app = local(file);
    const fin = await app.store.finanzas();
    assert.deepEqual(fin.cliente(titular), { deuda: 1100000 });
    assert.equal(fin.cobrosDeCliente(titular).length, 1);
    assert.equal(fin.cobrosDeCliente(titular)[0].monto_centavos, 700000);
  } finally { app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Deudas independientes por proveedor, corrección del pago y protección al cancelar mercadería ya pagada', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const titular = input.lineas[0].proveedor_id;
    const otro = await app.proveedores.create({ nombre: 'Otro proveedor' });
    const p = await app.pedidos.create({
      ...input,
      lineas: [
        { ...input.lineas[0], cantidad: 1, precio_unit_costo_centavos: 1000000 },
        { ...input.lineas[0], proveedor_id: otro.id, cantidad: 1, precio_unit_costo_centavos: 45000 },
      ],
    });
    const pago = await registrarPagoProv(app, { proveedor_id: titular, monto_centavos: 400000 });
    assert.equal((await app.proveedores.getById(titular)).saldo_centavos, 600000);
    assert.equal((await app.proveedores.getById(otro.id)).saldo_centavos, 45000);
    await assert.rejects(() => registrarPagoProv(app, { proveedor_id: titular, monto_centavos: 600100 }), /supera/);
    await assert.rejects(() => app.pedidos.cancel(p.id), /superiores/);
    await registrarPagoProv(app, { id: pago.id, proveedor_id: titular, monto_centavos: 250000 }, false);
    assert.equal((await app.proveedores.getById(titular)).saldo_centavos, 750000);
    await app.pedidos.update(p.id, { lineas: [{ ...input.lineas[0], cantidad: 1, precio_unit_costo_centavos: 800000 }] });
    assert.equal((await app.proveedores.getById(titular)).saldo_centavos, 550000);
    assert.equal((await app.proveedores.getById(otro.id)).saldo_centavos, 0);
  } finally { app.close(); }
});

test('Migrar SQLite v1 a v3 conserva la cola de clientes y purga registros obsoletos de movimientos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diana-v3-'));
  const file = path.join(dir, 'app.db');
  const viejo = new DatabaseSync(file);
  const { schema } = load('src/offline/LocalStore.ts');
  viejo.exec(schema);
  const id = randomUUID(), movId = randomUUID(), operationId = randomUUID(), fecha = new Date().toISOString();
  const cliente = { id, nombre: 'Pendiente anterior', created_at: fecha, updated_at: fecha, saldo_centavos: 0 };
  viejo.prepare("INSERT INTO local_records(entity,id,data) VALUES('clientes',?,?)").run(id, JSON.stringify(cliente));
  viejo.prepare("INSERT INTO local_records(entity,id,data) VALUES('movimientos',?,?)").run(movId, JSON.stringify({ id: movId, nombre: 'Obsoleto' }));
  viejo.prepare("INSERT INTO sync_outbox(entity,record_id,operation_id,action,payload) VALUES('clientes',?,?,'create',?)")
    .run(id, operationId, JSON.stringify(cliente));
  viejo.close();
  const app = local(file);
  try {
    assert.equal((await app.store.queue()).length, 1);
    assert.equal((await app.store.queue())[0].operationId, operationId);
    assert.equal(await app.store.getMeta('finanzas_primera_descarga'), null);
    assert.equal((await app.clientes.getById(id)).nombre, cliente.nombre);
  } finally { app.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Informes: ganancia solo pagados por defecto, filtros por estado/cliente, impagos y deuda proveedor', async () => {
  const { armarInformes, filtrarPedidosGanancia, gananciaPorPeriodo } = load('src/utils/informes.ts');
  const app = local();
  try {
    const input = await fixturePedido(app);
    const proveedor = input.lineas[0].proveedor_id;
    const cliente = input.pedido.cliente_id;
    const otroCliente = await app.clientes.create({ nombre: 'Almacén Sur' });
    // 02:30 UTC del día 27 todavía es 26 en Buenos Aires.
    const cubierto = await app.pedidos.create({ ...input, pedido: { cliente_id: cliente, fecha: '2026-11-27T02:30:00Z' } });
    await registrarCobro(app, { cliente_id: cliente, pedidos: [cubierto.id], monto_centavos: 1000000 });
    const impago = await app.pedidos.create({ ...input, lineas: [{ ...input.lineas[0], cantidad: 1 }] });
    const parcial = await app.pedidos.create({
      ...input,
      pedido: { cliente_id: otroCliente.id, fecha: '2026-11-26T15:00:00Z' },
      lineas: [{ ...input.lineas[0], cantidad: 1 }],
    });
    await registrarCobro(app, { cliente_id: otroCliente.id, pedidos: [parcial.id], monto_centavos: 200000 });
    const cancelado = await app.pedidos.create(input);
    await app.pedidos.cancel(cancelado.id);
    await registrarPagoProv(app, { proveedor_id: proveedor, monto_centavos: 400000 });

    const informe = armarInformes(await app.store.finanzas());
    // Por defecto solo cuenta pedidos Pagados (ignora impagos, parciales y cancelados)
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26'), { pedidos: 1, venta: 1000000, costo: 600000 });
    assert.equal(await app.pedidos.getGananciaTotal(), 400000);
    // Filtros por estado y por cliente
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26', { estado: 'Todos' }), { pedidos: 3, venta: 2000000, costo: 1200000 });
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26', { estado: 'Impago' }), { pedidos: 1, venta: 500000, costo: 300000 });
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26', { estado: 'Pagado Parcialmente' }), { pedidos: 1, venta: 500000, costo: 300000 });
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26', { estado: 'Todos', clienteId: otroCliente.id }), { pedidos: 1, venta: 500000, costo: 300000 });
    assert.deepEqual(gananciaPorPeriodo(informe.vigentes, '2026-11-26', '2026-11-26', { estado: 'Pagado', clienteId: otroCliente.id }), { pedidos: 0, venta: 0, costo: 0 });
    // Fechas abiertas (allowClear) funcionan sin error
    assert.equal(filtrarPedidosGanancia(informe.vigentes, '', '', { estado: 'Pagado' }).length, 1);
    assert.equal(gananciaPorPeriodo(informe.vigentes, '2026-11-27', '2026-11-27').pedidos, 0);
    assert.throws(() => gananciaPorPeriodo(informe.vigentes, '2026-11-27', '2026-11-26'), /anterior/);
    assert.throws(() => gananciaPorPeriodo(informe.vigentes, '2026-11-31', '2026-12-01'), /válida/);
    assert.deepEqual(informe.clientes.map(c => c.nombre), ['Almacén Sur', 'Cliente']);
    assert.deepEqual(
      informe.impagos.map(({ pedido, pendiente }) => [pedido.id, pendiente]).sort((a, b) => a[0].localeCompare(b[0])),
      [[impago.id, 500000], [parcial.id, 300000]].sort((a, b) => a[0].localeCompare(b[0]))
    );
    assert.deepEqual(informe.proveedores.map(({ id, deuda }) => [id, deuda]), [[proveedor, 800000]]);
  } finally { app.close(); }
});

test('Saldar pedido abona el total pendiente (impago o parcial) y rechaza pedidos saldados o cancelados', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const cliente = input.pedido.cliente_id;
    const impago = await app.pedidos.create(input); // 1.000.000
    const parcial = await app.pedidos.create(input); // 1.000.000
    const cancelado = await app.pedidos.create(input);
    await app.pedidos.cancel(cancelado.id);

    // Saldar pedido impago abona el total
    let fin = await app.store.finanzas();
    const cobroTotal = fin.prepararSaldoPedido(impago.id, randomUUID(), '2026-11-26T15:00:00Z');
    assert.equal(cobroTotal.monto_centavos, 1000000);
    assert.deepEqual(cobroTotal.reparto, { [impago.id]: 1000000 });
    await app.store.write('pagos_clientes', cobroTotal.id, { nombre: 'Cobro de cliente', ...cobroTotal }, true);
    assert.equal((await app.pedidos.getById(impago.id)).estado, 'Pagado');

    // Pedido ya saldado no se puede volver a saldar
    fin = await app.store.finanzas();
    assert.throws(() => fin.prepararSaldoPedido(impago.id, randomUUID(), '2026-11-26T15:00:00Z'), /ya está saldado/);
    assert.throws(() => fin.prepararSaldoPedido(cancelado.id, randomUUID(), '2026-11-26T15:00:00Z'), /cancelado/);

    // Saldar pedido parcialmente pagado abona exactamente el saldo pendiente
    await registrarCobro(app, { cliente_id: cliente, pedidos: [parcial.id], monto_centavos: 350000 });
    assert.equal((await app.pedidos.getById(parcial.id)).estado, 'Pagado Parcialmente');
    fin = await app.store.finanzas();
    const cobroSaldo = fin.prepararSaldoPedido(parcial.id, randomUUID(), '2026-11-26T15:00:00Z');
    assert.equal(cobroSaldo.monto_centavos, 650000);
    await app.store.write('pagos_clientes', cobroSaldo.id, { nombre: 'Cobro de cliente', ...cobroSaldo }, true);
    assert.equal((await app.pedidos.getById(parcial.id)).estado, 'Pagado');
    assert.equal((await app.store.finanzas()).cliente(cliente).deuda, 0);
  } finally { app.close(); }
});

test('No permite modificar la fecha de un pago existente (cobro de cliente ni pago a proveedor)', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const cliente = input.pedido.cliente_id;
    const proveedor = input.lineas[0].proveedor_id;
    const pedido = await app.pedidos.create(input);

    const cobro = await registrarCobro(app, {
      cliente_id: cliente,
      pedidos: [pedido.id],
      monto_centavos: 400000,
      fecha: '2026-11-26T15:00:00Z',
    });
    // Modificar monto conservando fecha original funciona
    await registrarCobro(app, {
      id: cobro.id,
      cliente_id: cliente,
      pedidos: [pedido.id],
      monto_centavos: 500000,
      fecha: '2026-11-26T15:00:00.000Z',
    }, false);
    // Modificar fecha se rechaza
    await assert.rejects(
      () => registrarCobro(app, {
        id: cobro.id,
        cliente_id: cliente,
        pedidos: [pedido.id],
        monto_centavos: 500000,
        fecha: '2026-11-27T15:00:00Z',
      }, false),
      /modificar la fecha/
    );

    const pagoProv = await registrarPagoProv(app, {
      proveedor_id: proveedor,
      monto_centavos: 200000,
      fecha: '2026-11-26T15:00:00Z',
    });
    await assert.rejects(
      () => registrarPagoProv(app, {
        id: pagoProv.id,
        proveedor_id: proveedor,
        monto_centavos: 250000,
        fecha: '2026-11-28T15:00:00Z',
      }, false),
      /modificar la fecha/
    );
  } finally { app.close(); }
});

test('Errores técnicos de sincronización (Failed to fetch, AbortError) se traducen a mensajes claros en español', async () => {
  const { formatearErrorSincronizacion, mensajeErrorSincronizacion } = load('src/utils/syncError.ts');

  for (const raw of ['Failed to fetch', 'TypeError: Failed to fetch', 'TypeError: Network request failed', 'TypeError: Load failed']) {
    const info = formatearErrorSincronizacion(raw);
    assert.equal(info.esConexion, true);
    assert.equal(info.titulo, 'Sin conexión con el servidor');
    assert.doesNotMatch(info.detalle, /fetch/i);
    // Idempotente al re-formatear el mensaje ya traducido
    const repetido = formatearErrorSincronizacion(mensajeErrorSincronizacion(raw));
    assert.equal(repetido.esConexion, true);
    assert.equal(repetido.titulo, info.titulo);
  }

  const timeout = formatearErrorSincronizacion('AbortError: signal is aborted without reason');
  assert.equal(timeout.esConexion, true);
  assert.equal(timeout.titulo, 'La conexión tardó demasiado');

  const negocio = formatearErrorSincronizacion('El pedido ya tiene cobros');
  assert.equal(negocio.esConexion, false);
  assert.equal(negocio.detalle, 'El pedido ya tiene cobros');

  // SyncEngine nunca expone "Failed to fetch" en el snapshot
  const app = local();
  try {
    await app.clientes.create({ nombre: 'Prueba red' });
    const engine = new SyncEngine(app.store, {
      async apply() { throw new TypeError('Failed to fetch'); },
      async list() { throw new TypeError('Failed to fetch'); },
    });
    await engine.initialize();
    engine.setOnline(true);
    await engine.sync();
    assert.ok(engine.getSnapshot().error);
    assert.doesNotMatch(engine.getSnapshot().error, /failed to fetch/i);
    assert.match(engine.getSnapshot().error, /Sin conexión con el servidor/);
  } finally { app.close(); }
});

test('ClienteService rechaza nombres y CUIL duplicados al crear o modificar', async () => {
  const { ClienteService } = load('src/services/clienteService.ts');
  const app = local();
  try {
    const service = new ClienteService(app.clientes);
    const primero = await service.create({ nombre: 'Almacén Don Pepe', cuil: '20123456789' });
    await assert.rejects(() => service.create({ nombre: '  almacén don pepe  ' }), /Ya existe un cliente con el nombre/);
    await assert.rejects(() => service.create({ nombre: 'Otro Cliente', cuil: '20-12345678-9' }), /Ya existe un cliente con el CUIL/);

    const segundo = await service.create({ nombre: 'Verdulería Sur', cuil: '27-98765432-1' });
    // Editar el mismo cliente conservando su nombre/CUIL funciona
    await service.update(primero.id, { nombre: 'Almacén Don Pepe', cuil: '20-12345678-9', notas: 'Actualizado' });
    // Editar para duplicar el nombre o CUIL de otro cliente se rechaza
    await assert.rejects(() => service.update(segundo.id, { nombre: 'almacén don pepe' }), /Ya existe otro cliente con el nombre/);
    await assert.rejects(() => service.update(segundo.id, { cuil: '20123456789' }), /Ya existe otro cliente con el CUIL/);
  } finally { app.close(); }
});

test('RF3.5: cancelar un pedido antiguo no pisa el precio actual y quitar una línea del último pedido restaura el previo', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const prodA = input.lineas[0].producto_id;
    const prodB = (await app.productos.create({ nombre: 'Tomate', precio_costo_centavos: 1000, precio_venta_centavos: 2000 })).id;
    const prov = input.lineas[0].proveedor_id;

    // 1. Pedido viejo de prodA a $1000/$2000
    const viejo = await app.pedidos.create({
      pedido: { ...input.pedido, fecha: '2026-05-01T12:00:00Z' },
      lineas: [{ producto_id: prodA, proveedor_id: prov, cantidad: 1, precio_unit_costo_centavos: 1000, precio_unit_venta_centavos: 2000 }],
    });
    // 2. Pedido posterior de prodA a $3000/$5000
    await app.pedidos.create({
      pedido: { ...input.pedido, fecha: '2026-05-10T12:00:00Z' },
      lineas: [{ producto_id: prodA, proveedor_id: prov, cantidad: 1, precio_unit_costo_centavos: 3000, precio_unit_venta_centavos: 5000 }],
    });
    // 3. Usuario edita manualmente prodA de vuelta a $1000/$2000 y cancela el pedido viejo -> NO debe pisarlo con $3000/$5000
    await app.productos.update(prodA, { precio_costo_centavos: 1000, precio_venta_centavos: 2000 });
    await app.pedidos.cancel(viejo.id);
    assert.equal((await app.productos.getById(prodA)).precio_venta_centavos, 2000);

    // 4. Pedido más reciente con prodA ($4000/$7000) y prodB ($1500/$2500); al quitar prodA en edición, restaura $3000/$5000
    const ultimo = await app.pedidos.create({
      pedido: { ...input.pedido, fecha: '2026-05-20T12:00:00Z' },
      lineas: [
        { producto_id: prodA, proveedor_id: prov, cantidad: 1, precio_unit_costo_centavos: 4000, precio_unit_venta_centavos: 7000 },
        { producto_id: prodB, proveedor_id: prov, cantidad: 1, precio_unit_costo_centavos: 1500, precio_unit_venta_centavos: 2500 },
      ],
    });
    assert.equal((await app.productos.getById(prodA)).precio_venta_centavos, 7000);
    await app.pedidos.update(ultimo.id, {
      lineas: [{ producto_id: prodB, proveedor_id: prov, cantidad: 2, precio_unit_costo_centavos: 1500, precio_unit_venta_centavos: 2500 }],
    });
    assert.equal((await app.productos.getById(prodA)).precio_costo_centavos, 3000);
    assert.equal((await app.productos.getById(prodA)).precio_venta_centavos, 5000);
  } finally { app.close(); }
});

test('Renombrar cliente, producto o proveedor offline se refleja inmediatamente en los pedidos cacheados', async () => {
  const app = local();
  try {
    const input = await fixturePedido(app);
    const pedido = await app.pedidos.create(input);
    const clienteId = input.pedido.cliente_id;
    const productoId = input.lineas[0].producto_id;
    const proveedorId = input.lineas[0].proveedor_id;

    await app.clientes.update(clienteId, { nombre: 'Cliente Renombrado' });
    await app.productos.update(productoId, { nombre: 'Papa Lavada', unidad: 'Cajón' });
    await app.proveedores.update(proveedorId, { nombre: 'Notari Central' });

    const actualizado = await app.pedidos.getById(pedido.id);
    assert.equal(actualizado.cliente.nombre, 'Cliente Renombrado');
    assert.equal(actualizado.pedido_lineas[0].producto.nombre, 'Papa Lavada');
    assert.equal(actualizado.pedido_lineas[0].producto.unidad, 'Cajón');
    assert.equal(actualizado.pedido_lineas[0].proveedor.nombre, 'Notari Central');
    // Los precios históricos de la línea del pedido se mantienen intactos
    assert.equal(actualizado.pedido_lineas[0].precio_unit_venta_centavos, 500000);
  } finally { app.close(); }
});

test('Boleta PDF genera bytes válidos sin DOM y exporta vía caché + hoja nativa en móvil (iOS/Android)', async () => {
  const { bytesBoleta, nombreArchivoBoleta } = load('src/utils/boleta.ts');
  const app = local();
  try {
    const input = await fixturePedido(app);
    const pedido = await app.pedidos.create(input);
    const conNumero = { ...pedido, numero_pedido: 15 };

    assert.equal(nombreArchivoBoleta(pedido), `boleta-${pedido.id}.pdf`);
    assert.equal(nombreArchivoBoleta(conNumero), 'boleta-15.pdf');

    const { nombre, bytes } = bytesBoleta(conNumero);
    assert.equal(nombre, 'boleta-15.pdf');
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString('ascii'), '%PDF-');

    const cancelado = { ...conNumero, estado: 'Cancelado' };
    assert.throws(() => bytesBoleta(cancelado), /cancelado/);

    // Simular ejecución en iOS/Android con mocks de react-native, expo-file-system y expo-sharing
    let creado = null;
    let escrito = null;
    let compartido = null;
    let sharingDisponible = true;
    const orden = [];

    const code = ts.transpileModule(fs.readFileSync(path.resolve('src/utils/exportarBoleta.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exportsMod = {};
    const mockRequire = name => {
      if (name === 'react-native') return { Platform: { OS: 'ios' } };
      if (name === 'expo-file-system') {
        return {
          Paths: { cache: 'file:///cache/' },
          File: class MockExpoFile {
            constructor(dir, fileName) { this.uri = `${dir}${fileName}`; }
            create(opts) { orden.push('create'); creado = { uri: this.uri, opts }; }
            async write(data) {
              await Promise.resolve();
              orden.push('write');
              escrito = data;
            }
          },
        };
      }
      if (name === 'expo-sharing') {
        return {
          isAvailableAsync: async () => sharingDisponible,
          shareAsync: async (uri, opts) => { orden.push('share'); compartido = { uri, opts }; },
        };
      }
      if (name === './boleta') return load('src/utils/boleta.ts');
      return require(name);
    };
    vm.runInThisContext(`(function(require,exports){${code}\n})`, { filename: 'exportarBoleta.ts' })(mockRequire, exportsMod);

    await exportsMod.exportarBoletaPDF(conNumero);
    assert.deepEqual(orden, ['create', 'write', 'share']);
    assert.deepEqual(creado, { uri: 'file:///cache/boleta-15.pdf', opts: { intermediates: true, overwrite: true } });
    assert.ok(escrito instanceof Uint8Array && escrito.length > 100);
    assert.equal(Buffer.from(escrito.slice(0, 5)).toString('ascii'), '%PDF-');
    assert.deepEqual(compartido, {
      uri: 'file:///cache/boleta-15.pdf',
      opts: {
        mimeType: 'application/pdf',
        UTI: 'com.adobe.pdf',
        dialogTitle: 'Boleta Pedido #15',
      },
    });

    sharingDisponible = false;
    await assert.rejects(() => exportsMod.exportarBoletaPDF(conNumero), /no permite exportar/);
  } finally { app.close(); }
});
