import {
  PedidoInsert,
  PedidoUpdate,
  PedidoLineaInsert,
  PedidoCompleto,
  EstadoPedido,
} from '../../types/database.types';

export interface CreatePedidoInput {
  pedido: PedidoInsert;
  lineas: Omit<PedidoLineaInsert, 'pedido_id'>[];
}

export interface UpdatePedidoInput {
  pedido?: PedidoUpdate;
  lineas?: Omit<PedidoLineaInsert, 'pedido_id'>[];
}

export interface PedidoFiltros {
  clienteId?: string;
  estado?: EstadoPedido;
  desde?: Date;
  hasta?: Date;
}

export interface IPedidoRepository {
  getAll(filtros?: PedidoFiltros): Promise<PedidoCompleto[]>;
  getById(id: string): Promise<PedidoCompleto | null>;
  getByCliente(clienteId: string): Promise<PedidoCompleto[]>;
  getByDateRange(desde: Date, hasta: Date): Promise<PedidoCompleto[]>;
  getByEstado(estado: EstadoPedido): Promise<PedidoCompleto[]>;
  create(input: CreatePedidoInput): Promise<PedidoCompleto>;
  update(id: string, input: UpdatePedidoInput): Promise<PedidoCompleto>;
  cancel(id: string): Promise<void>;
  getGananciaTotal(desde?: Date, hasta?: Date): Promise<number>;
}
