import type { IClienteRepository } from '../interfaces/IClienteRepository';
import type { IProductoRepository } from '../interfaces/IProductoRepository';
import type { IProveedorRepository } from '../interfaces/IProveedorRepository';
import type { Cliente, ClienteInsert, ClienteUpdate, Producto, ProductoInsert, ProductoUpdate, Proveedor, ProveedorInsert, ProveedorUpdate } from '../../types/database.types';
import { LocalStore } from '../../offline/LocalStore';
import { Row } from '../../offline/types';
import { matchesCliente } from '../../utils/clientSearch';

function cliente(row: Row): Cliente {
  return { ...row, saldo_centavos: Number(row.saldo_centavos), saldo: Number(row.saldo_centavos) / 100 } as unknown as Cliente;
}
function producto(row: Row): Producto {
  return { ...row, activo: Boolean(row.activo), precio_costo_centavos: Number(row.precio_costo_centavos),
    precio_venta_centavos: Number(row.precio_venta_centavos), precio_costo: Number(row.precio_costo_centavos) / 100,
    precio_venta: Number(row.precio_venta_centavos) / 100 } as unknown as Producto;
}
function proveedor(row: Row): Proveedor {
  return { ...row, saldo_centavos: Number(row.saldo_centavos), saldo: Number(row.saldo_centavos) / 100 } as unknown as Proveedor;
}
function validId(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('El identificador debe ser un UUID.');
  return id;
}
function importe(value: number, negative = false) {
  if (!Number.isSafeInteger(value) || (!negative && value < 0)) throw new Error('El importe debe ser un entero válido en centavos.');
  return value;
}

export class OfflineClienteRepository implements IClienteRepository {
  constructor(private store: LocalStore, private uuid: () => string) {}
  async getAll() { return (await this.store.list('clientes')).map(cliente); }
  async getById(id: string) { const row = await this.store.get('clientes', id); return row ? cliente(row) : null; }
  async search(query: string) { return (await this.getAll()).filter(row => matchesCliente(row, query)); }
  async create(data: ClienteInsert) {
    return cliente(await this.store.write('clientes', validId(data.id ?? this.uuid()), {
      nombre: data.nombre.trim(), cuil: data.cuil ?? null, direccion: data.direccion ?? null,
      telefono: data.telefono ?? null, mail: data.mail ?? null, tipo: data.tipo ?? 'Regular',
      notas: data.notas ?? null, saldo_centavos: importe(data.saldo_centavos ?? 0, true),
    }, true));
  }
  async update(id: string, data: ClienteUpdate) {
    if (data.saldo_centavos !== undefined) importe(data.saldo_centavos, true);
    return cliente(await this.store.write('clientes', id, { ...data }));
  }
  delete(id: string) { return this.store.remove('clientes', id); }
  async updateSaldo(id: string, value: number) { await this.store.write('clientes', id, { saldo_centavos: importe(value, true) }); }
}

export class OfflineProductoRepository implements IProductoRepository {
  constructor(private store: LocalStore, private uuid: () => string) {}
  async getAll(includeArchived = false) {
    return (await this.store.list('productos')).map(producto).filter(row => includeArchived || row.activo);
  }
  async getById(id: string) { const row = await this.store.get('productos', id); return row ? producto(row) : null; }
  async search(query: string, includeArchived = false) {
    return (await this.getAll(includeArchived)).filter(row => row.nombre.toLocaleLowerCase('es-AR').includes(query.trim().toLocaleLowerCase('es-AR')));
  }
  async create(data: ProductoInsert) {
    return producto(await this.store.write('productos', validId(data.id ?? this.uuid()), {
      nombre: data.nombre.trim(), descripcion: data.descripcion ?? null, unidad: data.unidad ?? 'Kg',
      precio_costo_centavos: importe(data.precio_costo_centavos ?? 0), precio_venta_centavos: importe(data.precio_venta_centavos ?? 0), activo: data.activo ?? true,
    }, true));
  }
  async update(id: string, data: ProductoUpdate) {
    if (data.precio_costo_centavos !== undefined) importe(data.precio_costo_centavos);
    if (data.precio_venta_centavos !== undefined) importe(data.precio_venta_centavos);
    return producto(await this.store.write('productos', id, { ...data }));
  }
  async archive(id: string) { await this.store.write('productos', id, { activo: false }); }
  async restore(id: string) { await this.store.write('productos', id, { activo: true }); }
  async updatePreciosSugeridos(id: string, costo: number, venta: number) {
    await this.store.write('productos', id, { precio_costo_centavos: importe(costo), precio_venta_centavos: importe(venta) });
  }
}

export class OfflineProveedorRepository implements IProveedorRepository {
  constructor(private store: LocalStore, private uuid: () => string) {}
  async getAll() { return (await this.store.list('proveedores')).map(proveedor); }
  async getById(id: string) { const row = await this.store.get('proveedores', id); return row ? proveedor(row) : null; }
  async search(query: string) {
    return (await this.getAll()).filter(row => row.nombre.toLocaleLowerCase('es-AR').includes(query.trim().toLocaleLowerCase('es-AR')));
  }
  async create(data: ProveedorInsert) {
    return proveedor(await this.store.write('proveedores', validId(data.id ?? this.uuid()), {
      nombre: data.nombre.trim(), direccion: data.direccion ?? null, telefono: data.telefono ?? null,
      saldo_centavos: importe(data.saldo_centavos ?? 0),
    }, true));
  }
  async update(id: string, data: ProveedorUpdate) {
    if (data.saldo_centavos !== undefined) importe(data.saldo_centavos);
    return proveedor(await this.store.write('proveedores', id, { ...data }));
  }
  delete(id: string) { return this.store.remove('proveedores', id); }
  async updateSaldo(id: string, value: number) { await this.store.write('proveedores', id, { saldo_centavos: importe(value) }); }
}
