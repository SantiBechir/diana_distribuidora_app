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
    await db.exec(sql);
  }
  await db.exec('SET ROLE anon');
  const client = { nombre: 'Cliente sin conexión', cuil: '20-33444555-9', saldo_centavos: 0, created_at: '2026-11-04T12:00:00Z' };
  await apply(1, 'clientes', 101, 'create', client);
  const stamp = await scalar('SELECT updated_at FROM clientes WHERE id=$1', [uuid(101)]);
  await apply(1, 'clientes', 101, 'create', client);
  assert.equal(await scalar('SELECT count(*)::int FROM clientes'), 1);
  assert.equal(await scalar('SELECT count(*)::int FROM demo_sync_operations'), 1);
  assert.deepEqual(await scalar('SELECT updated_at FROM clientes WHERE id=$1', [uuid(101)]), stamp);
  checks += 3;

  await query('UPDATE clientes SET saldo_centavos=12345 WHERE id=$1', [uuid(101)]);
  await apply(1, 'clientes', 101, 'create', client);
  assert.equal(await scalar('SELECT saldo_centavos::int FROM clientes WHERE id=$1', [uuid(101)]), 12345);
  await apply(2, 'clientes', 101, 'update', { nombre: 'Nombre corregido' });
  assert.equal(await scalar('SELECT saldo_centavos::int FROM clientes WHERE id=$1', [uuid(101)]), 12345);
  assert.equal(await scalar('SELECT nombre FROM clientes WHERE id=$1', [uuid(101)]), 'Nombre corregido');
  checks += 3;
  await rejects(() => apply(2, 'clientes', 101, 'update', { nombre: 'Contenido distinto' }), /otro contenido/);
  assert.equal(await scalar('SELECT nombre FROM clientes WHERE id=$1', [uuid(101)]), 'Nombre corregido');
  checks++;

  await apply(3, 'productos', 102, 'create', { nombre: 'Papa', unidad: 'Bolsa', precio_costo_centavos: 101, precio_venta_centavos: 203 });
  await apply(4, 'proveedores', 103, 'create', { nombre: 'Proveedor', telefono: '3442-456789', saldo_centavos: 900 });
  await apply(5, 'productos', 102, 'update', { activo: false });
  assert.equal(await scalar('SELECT activo FROM productos WHERE id=$1', [uuid(102)]), false);
  await apply(6, 'productos', 102, 'update', { activo: true });
  assert.equal(await scalar('SELECT activo FROM productos WHERE id=$1', [uuid(102)]), true);
  checks += 2;

  await rejects(() => apply(7, 'productos', 104, 'create', { nombre: 'Precio inválido', precio_costo_centavos: -1 }), /check constraint/);
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 0);
  assert.equal(await scalar('SELECT count(*)::int FROM demo_sync_operations WHERE operation_id=$1', [uuid(7)]), 0);
  checks += 2;
  await apply(7, 'productos', 104, 'create', { nombre: 'Precio corregido', precio_costo_centavos: 100 });
  await apply(7, 'productos', 104, 'create', { nombre: 'Precio corregido', precio_costo_centavos: 100 });
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 1);
  checks++;

  // Edición combinada con un alta cuyo primer envío pudo completarse antes del corte.
  const originalCreated = await scalar('SELECT created_at FROM clientes WHERE id=$1', [uuid(101)]);
  await apply(8, 'clientes', 101, 'create', { ...client, nombre: 'Alta y edición combinadas', created_at: '2026-11-05T12:00:00Z' });
  assert.equal(await scalar('SELECT count(*)::int FROM clientes WHERE id=$1', [uuid(101)]), 1);
  assert.equal(await scalar('SELECT nombre FROM clientes WHERE id=$1', [uuid(101)]), 'Alta y edición combinadas');
  assert.deepEqual(await scalar('SELECT created_at FROM clientes WHERE id=$1', [uuid(101)]), originalCreated);
  checks += 3;

  await rejects(() => apply(9, 'pedidos', 101, 'update', { notas: 'No autorizado por esta RPC' }), /Entidad/);
  await rejects(() => apply(10, 'clientes; DROP TABLE clientes', 101, 'update', { nombre: 'Intento' }), /Entidad/);
  await rejects(() => apply(11, 'clientes', 101, 'update', { id: uuid(999) }), /campos no permitidos/);
  await rejects(() => apply(12, 'clientes', 101, 'update', { user_id: uuid(999) }), /campos no permitidos/);
  await rejects(() => apply(13, 'clientes', 101, 'update', {}), /No hay cambios/);
  await rejects(() => apply(14, 'clientes', 999, 'update', { nombre: 'Inexistente' }), /eliminado/);
  assert.equal(await scalar('SELECT count(*)::int FROM demo_sync_operations WHERE operation_id=$1', [uuid(14)]), 0);
  checks++;

  await apply(15, 'productos', 104, 'delete');
  await apply(15, 'productos', 104, 'delete');
  assert.equal(await scalar('SELECT count(*)::int FROM productos WHERE id=$1', [uuid(104)]), 0);
  checks++;
  const pedido = await scalar('SELECT guardar_pedido($1::jsonb,$2::jsonb)', [JSON.stringify({ cliente_id: uuid(101) }), JSON.stringify([
    { producto_id: uuid(102), proveedor_id: uuid(103), cantidad: 1, precio_unit_costo_centavos: 101, precio_unit_venta_centavos: 203 },
  ])]);
  assert.ok(pedido);
  await rejects(() => apply(16, 'clientes', 101, 'delete'), /foreign key constraint/);
  assert.equal(await scalar('SELECT count(*)::int FROM demo_sync_operations WHERE operation_id=$1', [uuid(16)]), 0);
  assert.equal(await scalar('SELECT count(*)::int FROM clientes WHERE id=$1', [uuid(101)]), 1);
  checks += 3;
  console.log(`OK: ${checks} comprobaciones PostgreSQL de migraciones, recibos, reintentos, validación y relaciones.`);
} finally { await db.close(); }
