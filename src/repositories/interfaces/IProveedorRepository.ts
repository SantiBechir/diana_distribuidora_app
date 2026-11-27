import { Proveedor, ProveedorInsert, ProveedorUpdate } from '../../types/database.types';

export interface IProveedorRepository {
  getAll(): Promise<Proveedor[]>;
  getById(id: string): Promise<Proveedor | null>;
  search(query: string): Promise<Proveedor[]>;
  create(data: ProveedorInsert): Promise<Proveedor>;
  update(id: string, data: ProveedorUpdate): Promise<Proveedor>;
}
