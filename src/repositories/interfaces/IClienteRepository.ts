import { Cliente, ClienteInsert, ClienteUpdate } from '../../types/database.types';

export interface IClienteRepository {
  getAll(): Promise<Cliente[]>;
  getById(id: string): Promise<Cliente | null>;
  search(query: string): Promise<Cliente[]>;
  create(data: ClienteInsert): Promise<Cliente>;
  update(id: string, data: ClienteUpdate): Promise<Cliente>;
  delete(id: string): Promise<void>;
}
