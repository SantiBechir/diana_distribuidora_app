export const entities = ['clientes', 'productos', 'proveedores', 'pedidos', 'pagos_clientes', 'pagos_proveedores'] as const;
export type Entity = typeof entities[number];
export type Row = { id: string; nombre: string; created_at: string; updated_at: string } & Record<string, unknown>;
export type Action = 'create' | 'update' | 'delete';
export interface Change {
  operationId: string;
  entity: Entity;
  recordId: string;
  action: Action;
  payload: Record<string, unknown>;
  status: 'pending' | 'failed';
  attempts: number;
  error: string | null;
  retryAt: number;
  label: string;
}
export type SqlValue = string | number | null;
export interface SqlConnection {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: SqlValue[]): Promise<unknown>;
  first<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}
export interface RemoteGateway {
  apply(change: Change): Promise<void>;
  list(entity: Entity): Promise<Row[]>;
}
export interface PullBarrier { revision: number; pendingKeys: string[] }
export const recordKey = (entity: Entity, id: string) => `${entity}:${id}`;
export const writableColumns: Record<Entity, readonly string[]> = {
  clientes: ['nombre', 'cuil', 'direccion', 'telefono', 'mail', 'tipo', 'notas', 'saldo_centavos'],
  productos: ['nombre', 'descripcion', 'unidad', 'precio_costo_centavos', 'precio_venta_centavos', 'activo'],
  proveedores: ['nombre', 'direccion', 'saldo_centavos'],
  pedidos: ['nombre', 'detalle'],
  pagos_clientes: ['nombre', 'cliente_id', 'fecha', 'monto_centavos', 'pedidos', 'reparto'],
  pagos_proveedores: ['nombre', 'proveedor_id', 'fecha', 'monto_centavos'],
};

export function writableData(entity: Entity, input: Record<string, unknown>) {
  return Object.fromEntries(writableColumns[entity].filter(key => input[key] !== undefined).map(key => [key, input[key]]));
}
