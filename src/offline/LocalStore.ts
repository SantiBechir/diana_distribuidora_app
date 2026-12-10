import { Finanzas, Distribucion, mismoReparto } from './Finanzas';
import { Action, Change, Entity, PullBarrier, Row, SqlConnection, recordKey, writableData } from './types';

import type { Cliente, PedidoCompleto, Producto, Proveedor } from '../types/database.types';
import { esEditable } from '../utils/pedido';
import { orderPayload } from './orderRecord';

export const schema = `
  CREATE TABLE IF NOT EXISTS local_records (
    entity TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0, local_revision INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (entity, id)
  );
  CREATE TABLE IF NOT EXISTS sync_outbox (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL, record_id TEXT NOT NULL, operation_id TEXT NOT NULL UNIQUE,
    action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
    payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT, retry_at INTEGER NOT NULL DEFAULT 0,
    UNIQUE (entity, record_id)
  );
  CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('local_revision', '0');
  PRAGMA user_version = 1;
`;

interface Stored { data: string; deleted: number; local_revision: number }
interface Queued {
  sequence: number; entity: Entity; record_id: string; operation_id: string; action: Action; payload: string;
  status: 'pending' | 'failed'; attempts: number; error: string | null; retry_at: number; data: string | null;
}
type Event = 'local' | 'remote' | 'queue';

/** Único dueño de la conexión: serializa lecturas y transacciones, también en web. */
export class LocalStore {
  private ready?: Promise<SqlConnection>;
  private tail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(event: Event) => void>();

  constructor(
    private open: () => Promise<SqlConnection>,
    private uuid: () => string,
    private now = () => new Date().toISOString()
  ) {}

  subscribe(listener: (event: Event) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private emit(event: Event) { this.listeners.forEach(listener => listener(event)); }

  initialize(): Promise<SqlConnection> {
    if (!this.ready) this.ready = this.open().then(async db => {
      const version = await db.first<{ user_version: number }>('PRAGMA user_version');
      const currentVersion = version?.user_version ?? 0;
      if (currentVersion > 3) throw new Error('Esta base local requiere una versión más reciente de la app.');
      await db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
      if (!currentVersion) await db.exec(schema);
      if (currentVersion < 2) await this.transaction(db, async () => {
        await db.exec(`ALTER TABLE sync_outbox RENAME TO outbox_v1;
          CREATE TABLE sync_outbox (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, record_id TEXT NOT NULL,
            operation_id TEXT NOT NULL UNIQUE, action TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0, error TEXT, retry_at INTEGER NOT NULL DEFAULT 0);
          INSERT INTO sync_outbox SELECT * FROM outbox_v1;
          DROP TABLE outbox_v1;
          CREATE INDEX outbox_registro ON sync_outbox(entity, record_id, sequence);
          PRAGMA user_version = 2;`);
      });
      if (currentVersion < 3) await this.transaction(db, async () => {
        await db.exec(`DELETE FROM local_records WHERE entity = 'movimientos';
          DELETE FROM sync_outbox WHERE entity = 'movimientos';
          DELETE FROM sync_meta WHERE key = 'finanzas_primera_descarga';
          PRAGMA user_version = 3;`);
      });
      return db;
    }).catch(error => { this.ready = undefined; throw error; });
    return this.ready;
  }

  private serialized<T>(task: (db: SqlConnection) => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => task(await this.initialize()));
    this.tail = next.catch(() => undefined);
    return next;
  }

  private async transaction<T>(db: SqlConnection, task: () => Promise<T>) {
    await db.exec('BEGIN IMMEDIATE');
    try { const result = await task(); await db.exec('COMMIT'); return result; }
    catch (error) { await db.exec('ROLLBACK'); throw error; }
  }

  private async leerFinanzas(db: SqlConnection) {
    const datos = await db.all<{ entity: Entity; data: string }>(
      'SELECT entity, data FROM local_records WHERE deleted = 0'
    );
    const filas = (entity: Entity): Row[] => datos.filter(r => r.entity === entity).map(r => JSON.parse(r.data));
    const clientes = filas('clientes');
    const productos = filas('productos');
    const proveedores = filas('proveedores');
    const clientesById = new Map(clientes.map(r => [r.id, r]));
    const productosById = new Map(productos.map(r => [r.id, r]));
    const proveedoresById = new Map(proveedores.map(r => [r.id, r]));
    const pedidos = filas('pedidos').map(r => {
      const detalle = r.detalle as PedidoCompleto;
      const clienteActual = clientesById.get(detalle.cliente_id);
      const cliente: Cliente = clienteActual
        ? {
            ...detalle.cliente,
            ...(clienteActual as unknown as Cliente),
            saldo_centavos: Number(clienteActual.saldo_centavos ?? detalle.cliente.saldo_centavos ?? 0),
            saldo: Number(clienteActual.saldo_centavos ?? detalle.cliente.saldo_centavos ?? 0) / 100,
          }
        : detalle.cliente;
      const pedido_lineas = detalle.pedido_lineas.map(linea => {
        const prodActual = productosById.get(linea.producto_id);
        const provActual = proveedoresById.get(linea.proveedor_id);
        return {
          ...linea,
          producto: prodActual
            ? {
                ...linea.producto,
                ...(prodActual as unknown as Producto),
                activo: Boolean(prodActual.activo),
                precio_costo_centavos: Number(prodActual.precio_costo_centavos ?? linea.producto.precio_costo_centavos ?? 0),
                precio_venta_centavos: Number(prodActual.precio_venta_centavos ?? linea.producto.precio_venta_centavos ?? 0),
                precio_costo: Number(prodActual.precio_costo_centavos ?? linea.producto.precio_costo_centavos ?? 0) / 100,
                precio_venta: Number(prodActual.precio_venta_centavos ?? linea.producto.precio_venta_centavos ?? 0) / 100,
              }
            : linea.producto,
          proveedor: provActual
            ? {
                ...linea.proveedor,
                ...(provActual as unknown as Proveedor),
                saldo_centavos: Number(provActual.saldo_centavos ?? linea.proveedor?.saldo_centavos ?? 0),
                saldo: Number(provActual.saldo_centavos ?? linea.proveedor?.saldo_centavos ?? 0) / 100,
              }
            : linea.proveedor,
        };
      });
      return { ...detalle, cliente, pedido_lineas };
    });
    return new Finanzas(
      clientes,
      proveedores,
      pedidos,
      filas('pagos_clientes'),
      filas('pagos_proveedores')
    );
  }

  finanzas() { return this.serialized(db => this.leerFinanzas(db)); }

  list(entity: Entity): Promise<Row[]> {
    return this.serialized(async db => (await db.all<Stored>('SELECT data FROM local_records WHERE entity = ? AND deleted = 0', entity))
      .map(row => JSON.parse(row.data) as Row).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-AR')));
  }

  get(entity: Entity, id: string): Promise<Row | null> {
    return this.serialized(async db => {
      const row = await db.first<Stored>('SELECT data FROM local_records WHERE entity = ? AND id = ? AND deleted = 0', entity, id);
      return row ? JSON.parse(row.data) as Row : null;
    });
  }

  async write(entity: Entity, id: string, values: Record<string, unknown>, create = false): Promise<Row> {
    const result = await this.serialized(db => this.transaction(db, async () => {
      const existing = await db.first<Stored>('SELECT * FROM local_records WHERE entity = ? AND id = ?', entity, id);
      if (create && existing) throw new Error('Ese registro ya existe en el dispositivo.');
      if (!create && (!existing || existing.deleted)) throw new Error('El registro ya no está disponible en el dispositivo.');
      let cuentas: string[] = [];
      let customPayload: Record<string, unknown> | null = null;

      if (entity === 'pedidos' || entity === 'pagos_clientes' || entity === 'pagos_proveedores') {
        const fin = await this.leerFinanzas(db);
        if (entity === 'pagos_clientes') {
          const esperado = fin.prepararCobro({
            id,
            cliente_id: String(values.cliente_id),
            fecha: String(values.fecha),
            monto_centavos: Number(values.monto_centavos),
            pedidos: (values.pedidos as string[]) ?? [],
          });
          if (values.reparto && !mismoReparto(values.reparto as Distribucion, esperado.reparto)) {
            throw new Error('Cambió el saldo. Revisá nuevamente la vista previa.');
          }
          values = {
            nombre: 'Cobro de cliente',
            cliente_id: esperado.cliente_id,
            fecha: esperado.fecha,
            monto_centavos: esperado.monto_centavos,
            pedidos: esperado.pedidos,
            reparto: esperado.reparto,
          };
          cuentas = [esperado.cliente_id];
        } else if (entity === 'pagos_proveedores') {
          const esperado = fin.prepararPagoProveedor({
            id,
            proveedor_id: String(values.proveedor_id),
            fecha: String(values.fecha),
            monto_centavos: Number(values.monto_centavos),
          });
          values = {
            nombre: 'Pago a proveedor',
            proveedor_id: esperado.proveedor_id,
            fecha: esperado.fecha,
            monto_centavos: esperado.monto_centavos,
          };
          cuentas = [esperado.proveedor_id];
        } else {
          const pedido = { ...(values.detalle as PedidoCompleto) };
          const anterior = fin.pedidos.find(p => p.id === id);
          if (anterior && !esEditable(anterior)) {
            throw new Error('Solo se puede modificar o cancelar un pedido impago sin cobros.');
          }
          const proveedores = new Set([...(anterior?.pedido_lineas ?? []), ...pedido.pedido_lineas].map(l => l.proveedor_id));
          const costo = (p: PedidoCompleto | undefined, proveedor: string) =>
            !p || p.estado === 'Cancelado'
              ? 0
              : p.pedido_lineas.reduce((n, l) => n + (l.proveedor_id === proveedor ? l.subtotal_costo_centavos : 0), 0);
          for (const proveedor of proveedores) {
            if (fin.proveedor(proveedor).deuda + costo(pedido, proveedor) - costo(anterior, proveedor) < 0) {
              throw new Error('El cambio dejaría al proveedor con pagos superiores a su deuda.');
            }
          }
          cuentas = [...new Set([pedido.cliente_id, ...(anterior ? [anterior.cliente_id] : []), ...proveedores])];
          values = { ...values, detalle: pedido };
        }
      }

      const stamp = this.now();
      const patch = writableData(entity, values);
      const row = { ...(existing ? JSON.parse(existing.data) : { created_at: stamp }), ...patch, id, updated_at: stamp } as Row;
      if (!row.nombre?.trim()) throw new Error('El nombre es obligatorio.');

      let previous = await db.first<Queued>(
        'SELECT * FROM sync_outbox WHERE entity = ? AND record_id = ? ORDER BY sequence DESC LIMIT 1',
        entity, id
      );
      const isFinancial = entity === 'pedidos' || entity === 'pagos_clientes' || entity === 'pagos_proveedores';
      if (
        isFinancial &&
        previous &&
        await db.first(
          "SELECT sequence FROM sync_outbox WHERE entity IN ('pedidos','pagos_clientes','pagos_proveedores') AND sequence > ? LIMIT 1",
          previous.sequence
        )
      ) {
        previous = null;
      }

      const action: Action = create || previous?.action === 'create' ? 'create' : 'update';
      if (entity === 'pedidos') {
        customPayload = { ...orderPayload(row.detalle as PedidoCompleto), cuentas };
      } else if (entity === 'pagos_clientes') {
        customPayload = {
          cliente_id: row.cliente_id,
          fecha: row.fecha,
          monto_centavos: row.monto_centavos,
          pedidos: row.pedidos,
          created_at: row.created_at,
          cuentas,
        };
      } else if (entity === 'pagos_proveedores') {
        customPayload = {
          proveedor_id: row.proveedor_id,
          fecha: row.fecha,
          monto_centavos: row.monto_centavos,
          created_at: row.created_at,
          cuentas,
        };
      }

      const payload =
        customPayload ??
        (action === 'create'
          ? { ...writableData(entity, row), created_at: row.created_at }
          : { ...(previous?.action === 'update' ? JSON.parse(previous.payload) : {}), ...patch });

      await db.run("UPDATE sync_meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'local_revision'");
      const revision = await db.first<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'local_revision'");
      await db.run(
        `INSERT INTO local_records (entity, id, data, deleted, local_revision) VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(entity, id) DO UPDATE SET data = excluded.data, deleted = 0, local_revision = excluded.local_revision`,
        entity, id, JSON.stringify(row), Number(revision!.value)
      );
      await this.enqueue(db, entity, id, action, payload, previous?.sequence);
      return row;
    }));
    this.emit('local');
    return result;
  }

  async remove(entity: Entity, id: string) {
    await this.serialized(db => this.transaction(db, async () => {
      const row = await db.first<Stored>('SELECT * FROM local_records WHERE entity = ? AND id = ? AND deleted = 0', entity, id);
      if (!row) throw new Error('El registro ya no está disponible.');
      await db.run("UPDATE sync_meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'local_revision'");
      await db.run(
        `UPDATE local_records SET deleted = 1, local_revision = (SELECT CAST(value AS INTEGER) FROM sync_meta WHERE key = 'local_revision')
         WHERE entity = ? AND id = ?`,
        entity, id
      );
      const previous = await db.first<Queued>(
        'SELECT * FROM sync_outbox WHERE entity = ? AND record_id = ? ORDER BY sequence DESC LIMIT 1',
        entity, id
      );
      await this.enqueue(db, entity, id, 'delete', {}, previous?.sequence);
    }));
    this.emit('local');
  }

  private enqueue(db: SqlConnection, entity: Entity, id: string, action: Action, payload: Record<string, unknown>, sequence?: number) {
    const operationId = this.uuid();
    if (sequence !== undefined) {
      return db.run(
        "UPDATE sync_outbox SET operation_id = ?, action = ?, payload = ?, status = 'pending', attempts = 0, error = NULL, retry_at = 0 WHERE sequence = ?",
        operationId, action, JSON.stringify(payload), sequence
      );
    }
    return db.run(
      'INSERT INTO sync_outbox (entity, record_id, operation_id, action, payload) VALUES (?, ?, ?, ?, ?)',
      entity, id, operationId, action, JSON.stringify(payload)
    );
  }

  queue(): Promise<Change[]> {
    return this.serialized(async db => (await db.all<Queued>(`SELECT q.*, r.data FROM sync_outbox q
      LEFT JOIN local_records r ON r.entity = q.entity AND r.id = q.record_id ORDER BY q.sequence`)).map(row => ({
      operationId: row.operation_id,
      entity: row.entity,
      recordId: row.record_id,
      action: row.action,
      payload: JSON.parse(row.payload),
      status: row.status,
      attempts: row.attempts,
      error: row.error,
      retryAt: row.retry_at,
      label: row.data ? JSON.parse(row.data).nombre : row.record_id,
    })));
  }

  async acknowledge(change: Change) {
    await this.serialized(db => this.transaction(db, async () => {
      const current = await db.first<{ operation_id: string }>('SELECT operation_id FROM sync_outbox WHERE operation_id = ?', change.operationId);
      if (current?.operation_id !== change.operationId) return;
      await db.run('DELETE FROM sync_outbox WHERE operation_id = ?', change.operationId);
      if (change.action === 'delete') await db.run('DELETE FROM local_records WHERE entity = ? AND id = ?', change.entity, change.recordId);
    }));
    this.emit('queue');
  }

  async fail(change: Change, error: string, permanent: boolean, retryAt: number) {
    await this.serialized(db => db.run(
      'UPDATE sync_outbox SET status = ?, attempts = attempts + 1, error = ?, retry_at = ? WHERE operation_id = ?',
      permanent ? 'failed' : 'pending', error, retryAt, change.operationId
    ));
    this.emit('queue');
  }

  async retry(operationId?: string) {
    await this.serialized(db => operationId
      ? db.run("UPDATE sync_outbox SET status = 'pending', error = NULL, retry_at = 0 WHERE operation_id = ?", operationId)
      : db.run("UPDATE sync_outbox SET status = 'pending', error = NULL, retry_at = 0"));
    this.emit('queue');
  }

  barrier(): Promise<PullBarrier> {
    return this.serialized(async db => ({
      revision: Number((await db.first<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'local_revision'"))!.value),
      pendingKeys: (await db.all<{ entity: Entity; record_id: string }>('SELECT entity, record_id FROM sync_outbox')).map(row => recordKey(row.entity, row.record_id)),
    }));
  }

  merge(entity: Entity, rows: Row[], barrier: PullBarrier) {
    return this.mergeAll([{ entity, rows }], barrier);
  }

  async mergeAll(snapshots: { entity: Entity; rows: Row[] }[], barrier: PullBarrier) {
    const changed = await this.serialized(db => this.transaction(db, async () => {
      const pending = await db.all<{ entity: Entity; record_id: string }>('SELECT entity, record_id FROM sync_outbox');
      const protectedKeys = new Set([...barrier.pendingKeys, ...pending.map(row => recordKey(row.entity, row.record_id))]);
      let modified = false;
      for (const { entity, rows } of snapshots) {
        if (await this.mergeRows(db, entity, rows, protectedKeys, barrier)) modified = true;
      }
      return modified;
    }));
    if (changed) this.emit('remote');
  }

  private async mergeRows(db: SqlConnection, entity: Entity, rows: Row[], protectedKeys: Set<string>, barrier: PullBarrier) {
    const locals = await db.all<Stored & { id: string }>('SELECT * FROM local_records WHERE entity = ?', entity);
    const byId = new Map(locals.map(row => [row.id, row]));
    const remoteIds = new Set(rows.map(row => row.id));
    let modified = false;
    for (const row of rows) {
      const local = byId.get(row.id);
      if (protectedKeys.has(recordKey(entity, row.id)) || (local?.local_revision ?? 0) > barrier.revision) continue;
      const json = JSON.stringify(row);
      if (local?.data === json && !local.deleted) continue;
      await db.run(
        `INSERT INTO local_records (entity, id, data, deleted) VALUES (?, ?, ?, 0)
         ON CONFLICT(entity, id) DO UPDATE SET data = excluded.data, deleted = 0`,
        entity, row.id, json
      );
      modified = true;
    }
    for (const local of locals) {
      if (remoteIds.has(local.id) || protectedKeys.has(recordKey(entity, local.id)) || local.local_revision > barrier.revision) continue;
      await db.run('DELETE FROM local_records WHERE entity = ? AND id = ?', entity, local.id);
      modified = true;
    }
    return modified;
  }

  getMeta(key: string) {
    return this.serialized(async db => (await db.first<{ value: string }>('SELECT value FROM sync_meta WHERE key = ?', key))?.value ?? null);
  }
  setMeta(key: string, value: string) {
    return this.serialized(db => db.run(
      'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key, value
    ));
  }
}
