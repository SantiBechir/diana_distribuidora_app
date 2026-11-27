import { pedidoRepository } from '../repositories';
import type { IPedidoRepository, CreatePedidoInput, PedidoFiltros } from '../repositories/interfaces/IPedidoRepository';
export * from '../utils/pedido';

export class PedidoService {
  constructor(private repo: IPedidoRepository = pedidoRepository) {}
  getAll(filtros?: PedidoFiltros) { return this.repo.getAll(filtros); }
  getById(id: string) { return this.repo.getById(id); }
  create(input: CreatePedidoInput) { return this.repo.create(input); }
  update(id: string, input: CreatePedidoInput) { return this.repo.update(id, input); }
  cancel(id: string) { return this.repo.cancel(id); }
}
