import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = path.resolve('.tmp/db-verification/node_modules/@electric-sql/pglite/dist/index.js');
if (!fs.existsSync(modulePath)) {
  throw new Error('Prepará el verificador: npm install --prefix .tmp/db-verification @electric-sql/pglite@0.5.14 --no-save --no-package-lock --ignore-scripts');
}
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const query = (sql, args = []) => db.query(sql, args);
const scalar = async (sql, args = []) => Object.values((await query(sql, args)).rows[0])[0];
const apply = (operation, entity, id, action, payload = {}) => query('SELECT apply_demo_change($1,$2,$3,$4,$5::jsonb)',
  [uuid(operation), entity, uuid(id), action, JSON.stringify(payload)]);
let checks = 0;
async function rejects(fn, pattern) { await assert.rejects(fn, pattern); checks++; }

try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';`);
  const files = fs.readdirSync('supabase/migrations').filter(file => file.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join('supabase/migrations', file), 'utf8')
      .replace(/^CREATE EXTENSION.*;\r?$/gm, '');
    if (file.endsWith('_limpieza_esquema.sql')) {
      // Simular una base de fase 5 con datos en movimientos, notas, telefono y pagos antes de limpiar.
      await db.exec('BEGIN');
      await query("INSERT INTO proveedores(id,nombre,direccion,telefono,saldo_centavos) VALUES ($1,'Notari','Mercado','11-4444',0)", [uuid(901)]);
      await query("INSERT INTO productos(id,nombre,unidad,precio_costo_centavos,precio_venta_centavos) VALUES ($1,'Papa','Bolsa',850000,1200000)", [uuid(902)]);
      await query("INSERT INTO clientes(id,nombre,saldo_centavos) VALUES ($1,'Pepe',0)", [uuid(903)]);
      await query("INSERT INTO pedidos(id,cliente_id,total_centavos,total_costo_centavos,estado,notas) VALUES ($1,$2,2400000,1700000,'Impago','Nota vieja')", [uuid(904), uuid(903)]);
      await query("INSERT INTO pedido_lineas(pedido_id,producto_id,proveedor_id,cantidad,precio_unit_costo_centavos,precio_unit_venta_centavos,subtotal_costo_centavos,subtotal_venta_centavos) VALUES ($1,$2,$3,2,850000,1200000,1700000,2400000)", [uuid(904), uuid(902), uuid(901)]);
      await query("INSERT INTO pagos_clientes(id,cobro_id,cliente_id,pedido_id,monto_centavos,metodo_pago) VALUES ($1,$1,$2,$3,1000000,'Efectivo')", [uuid(905), uuid(903), uuid(904)]);
      await db.exec(sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, ''));
      assert.equal(await scalar("SELECT to_regclass('public.movimientos')"), null);
      assert.equal(await scalar("SELECT to_regclass('public.credito_movimientos')"), null);
      assert.equal(await scalar("SELECT to_regclass('public.pagos_vigentes')"), null);
      assert.equal(await scalar("SELECT estado FROM pedidos WHERE id=$1", [uuid(904)]), 'Pagado Parcialmente');
      assert.equal(Number(await scalar("SELECT saldo_centavos FROM clientes WHERE id=$1", [uuid(903)])), 1400000);
      assert.equal(Number(await scalar("SELECT saldo_centavos FROM proveedores WHERE id=$1", [uuid(901)])), 1700000);
      await db.exec('ROLLBACK');
      checks += 6;
    }
    await db.exec(sql);
  }

  // Verificar que solo existen las 7 tablas de negocio + demo_sync_operations
  const tablas = (await query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r => r.tablename);
  assert.deepEqual(tablas, ['clientes', 'demo_sync_operations', 'pagos_clientes', 'pagos_proveedores', 'pedido_lineas', 'pedidos', 'productos', 'proveedores']);
  checks++;

  // Semilla sobre esquema limpio
  await db.exec('BEGIN');
  await db.exec(fs.readFileSync('supabase/seed.sql', 'utf8'));
  assert.equal(Number(await scalar('SELECT max(saldo_centavos) FROM proveedores')), 1700000);
  assert.equal(Number(await scalar('SELECT max(saldo_centavos) FROM clientes')), 1400000);
  assert.equal(await scalar('SELECT estado FROM pedidos'), 'Pagado Parcialmente');
  checks += 3;
  await db.exec('ROLLBACK');

  await db.exec('SET ROLE anon');
  const client = { nombre: 'Cliente sin conexión', cuil: '20-33444555-9', saldo_centavos: 0, created_at: '2026-11-04T12:00:00Z' };
  await apply(1, 'clientes', 101, 'create', client);
  const stamp = await scalar('SELECT updated_at FROM clientes WHERE id=$1', [uuid(101)]);
  await apply(1, 'clientes', 101, 'create', client);
  assert.equal(await scalar('SELECT count(*)::int FROM clientes'), 1);
  assert.equal(await scalar('SELECT count(*)::int FROM demo_sync_operations'), 1);
  assert.deepEqual(await scalar('SELECT updated_at FROM clientes WHERE id=$1', [uuid(101)]), stamp);
  checks += 3;

  await apply(2, 'clientes', 101, 'update', { nombre: 'Nombre corregido' });
  assert.equal(await scalar('SELECT nombre FROM clientes WHERE id=$1', [uuid(101)]), 'Nombre corregido');
  checks++;
  await rejects(() => apply(2, 'clientes', 101, 'update', { nombre: 'Contenido distinto' }), /otro contenido/);

  await apply(3, 'productos', 102, 'create', { nombre: 'Papa', unidad: 'Bolsa', precio_costo_centavos: 101, precio_venta_centavos: 203 });
  await apply(3001, 'productos', 105, 'create', { nombre: 'Tomate', unidad: 'Cajón', precio_costo_centavos: 500, precio_venta_centavos: 800 });
  assert.equal(await scalar('SELECT unidad FROM productos WHERE id=$1', [uuid(105)]), 'Cajón');
  await rejects(() => apply(3002, 'productos', 106, 'create', { nombre: 'Inválido', unidad: 'Pallet' }), /check constraint/);
  checks++;
  await apply(4, 'proveedores', 103, 'create', { nombre: 'Proveedor', direccion: 'Ruta 14', saldo_centavos: 0 });
  await rejects(() => apply(40, 'proveedores', 103, 'update', { telefono: '3442-456789' }), /campos no permitidos/);
  await apply(5, 'productos', 102, 'update', { activo: false });
  assert.equal(await scalar('SELECT activo FROM productos WHERE id=$1', [uuid(102)]), false);
  await apply(6, 'productos', 102, 'update', { activo: true });
  assert.equal(await scalar('SELECT activo FROM productos WHERE id=$1', [uuid(102)]), true);
  checks += 2;

  await rejects(() => apply(7, 'productos', 104, 'create', { nombre: 'Precio inválido', precio_costo_centavos: -1 }), /check constraint/);
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 0);
  await apply(7, 'productos', 104, 'create', { nombre: 'Precio corregido', precio_costo_centavos: 100 });
  await apply(7, 'productos', 104, 'create', { nombre: 'Precio corregido', precio_costo_centavos: 100 });
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 1);
  checks += 2;

  await apply(15, 'productos', 104, 'delete');
  await apply(15, 'productos', 104, 'delete');
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 0);
  checks++;

  const orderId = uuid(220);
  const line = {
    id: uuid(221), producto_id: uuid(102), proveedor_id: uuid(103), cantidad: 2,
    precio_unit_costo_centavos: 300000, precio_unit_venta_centavos: 500000,
  };
  const payload = {
    cliente_id: uuid(101), fecha: '2026-11-26T15:00:00Z', created_at: '2026-11-26T15:01:00Z',
    estado: 'Impago', lineas: [line],
  };
  const saveOrder = (op, action, value, id = orderId) => query('SELECT apply_pedido_change($1,$2,$3,$4::jsonb)',
    [uuid(op), id, action, JSON.stringify(value)]);
  const snapshot = () => scalar('SELECT detalle FROM pedidos_demo WHERE id=$1', [orderId]);

  await saveOrder(30, 'create', payload);
  await saveOrder(30, 'create', payload); // idempotente
  let order = await snapshot();
  assert.equal(order.pedido_lineas.length, 1);
  assert.equal(order.total_centavos, 1000000);
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM clientes WHERE id=$1', [uuid(101)])), 1000000);
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM proveedores WHERE id=$1', [uuid(103)])), 600000);
  checks += 4;

  const edited = { ...payload, lineas: [{ ...line, cantidad: 3 }] };
  await saveOrder(31, 'update', edited);
  order = await snapshot();
  assert.equal(order.total_centavos, 1500000);
  assert.equal(order.total_costo_centavos, 900000);
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM clientes WHERE id=$1', [uuid(101)])), 1500000);
  checks += 3;

  // Cobros directos en pagos_clientes (múltiples pedidos, corrección y rechazo de excedentes)
  const applyCobro = (op, cobroId, action, value) => query('SELECT apply_pago_cliente_change($1,$2,$3,$4::jsonb)',
    [uuid(op), cobroId, action, JSON.stringify(value)]);
  const applyProv = (op, pagoId, action, value) => query('SELECT apply_pago_proveedor_change($1,$2,$3,$4::jsonb)',
    [uuid(op), pagoId, action, JSON.stringify(value)]);

  const orderB = uuid(222);
  await saveOrder(32, 'create', {
    ...payload,
    fecha: '2026-11-27T15:00:00Z',
    lineas: [{ ...line, id: uuid(223), cantidad: 1, precio_unit_venta_centavos: 500000 }],
  }, orderB);

  // Rechaza excedente superior al saldo pendiente
  await rejects(
    () => applyCobro(300, uuid(400), 'create', { cliente_id: uuid(101), fecha: '2026-11-27', monto_centavos: 2100000, pedidos: [orderId, orderB] }),
    /supera/
  );

  // Pago múltiple válido (1.500.000 a orderId + 200.000 a orderB)
  const cobro1 = uuid(401);
  await applyCobro(301, cobro1, 'create', { cliente_id: uuid(101), fecha: '2026-11-27', monto_centavos: 1700000, pedidos: [orderId, orderB] });
  await applyCobro(301, cobro1, 'create', { cliente_id: uuid(101), fecha: '2026-11-27', monto_centavos: 1700000, pedidos: [orderId, orderB] });
  assert.equal(await scalar('SELECT estado FROM pedidos WHERE id=$1', [orderId]), 'Pagado');
  assert.equal(await scalar('SELECT estado FROM pedidos WHERE id=$1', [orderB]), 'Pagado Parcialmente');
  assert.equal(await scalar('SELECT count(*)::int FROM pagos_clientes WHERE cobro_id=$1', [cobro1]), 2);
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM clientes WHERE id=$1', [uuid(101)])), 300000);
  checks += 4;

  // Pedido con cobros bloquea edición y cancelación
  await rejects(() => saveOrder(33, 'update', edited), /sin cobros/);
  await rejects(() => saveOrder(34, 'update', { ...edited, estado: 'Cancelado' }), /sin cobros/);

  // Modificación de cobro reduciendo a 1.000.000 (desimputa orderB -> Impago)
  await applyCobro(302, cobro1, 'update', { cliente_id: uuid(101), fecha: '2026-11-27', monto_centavos: 1000000, pedidos: [orderId, orderB] });
  assert.equal(await scalar('SELECT estado FROM pedidos WHERE id=$1', [orderId]), 'Pagado Parcialmente');
  assert.equal(await scalar('SELECT estado FROM pedidos WHERE id=$1', [orderB]), 'Impago');
  assert.equal(await scalar('SELECT count(*)::int FROM pagos_clientes WHERE cobro_id=$1', [cobro1]), 1);
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM clientes WHERE id=$1', [uuid(101)])), 1000000);
  checks += 4;

  // Pago a proveedor (deuda actual = 900.000 + 300.000 = 1.200.000)
  const pagoP1 = uuid(402);
  await applyProv(303, pagoP1, 'create', { proveedor_id: uuid(103), fecha: '2026-11-27', monto_centavos: 400000 });
  await applyProv(303, pagoP1, 'create', { proveedor_id: uuid(103), fecha: '2026-11-27', monto_centavos: 400000 });
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM proveedores WHERE id=$1', [uuid(103)])), 800000);
  await rejects(() => applyProv(304, pagoP1, 'update', { proveedor_id: uuid(103), fecha: '2026-11-27', monto_centavos: 1200001 }), /supera/);
  await applyProv(305, pagoP1, 'update', { proveedor_id: uuid(103), fecha: '2026-11-27', monto_centavos: 500000 });
  assert.equal(Number(await scalar('SELECT saldo_centavos FROM proveedores WHERE id=$1', [uuid(103)])), 700000);
  checks += 2;

  console.log(`OK: ${checks} comprobaciones PostgreSQL de esquema limpio (7 entidades), migración, recibos y pagos.`);
} finally { await db.close(); }
