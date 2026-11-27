import { Producto, ProductoInsert, ProductoUpdate } from '../../types/database.types';

export interface IProductoRepository {
  getAll(includeArchived?: boolean): Promise<Producto[]>;
  getById(id: string): Promise<Producto | null>;
  search(query: string, includeArchived?: boolean): Promise<Producto[]>;
  create(data: ProductoInsert): Promise<Producto>;
  update(id: string, data: ProductoUpdate): Promise<Producto>;
  archive(id: string): Promise<void>;
}
