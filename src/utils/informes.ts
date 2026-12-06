import type { Finanzas } from '../offline/Finanzas';
import { pendiente } from '../offline/Finanzas';
import type { PedidoCompleto } from '../types/database.types';
import { fechaPedidoISO, masReciente } from './pedido';

const diaArgentina = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const fechaInforme = (fecha: string | Date) => diaArgentina.format(new Date(fecha));

export type FiltroEstadoGanancia = 'Pagado' | 'Todos' | 'Pagado Parcialmente' | 'Impago';

export interface FiltrosGanancia {
  estado?: FiltroEstadoGanancia;
  clienteId?: string;
}

export interface CompraProducto {
  id: string;
  pedidoId: string;
  numeroPedido?: number;
  fecha: string;
  producto: string;
  unidad: string;
  cantidad: number;
  precioUnitCostoCentavos: number;
  subtotalCostoCentavos: number;
  proveedorId: string;
  proveedor: string;
}

export function armarInformes(finanzas: Finanzas) {
  const vigentes = finanzas.pedidos.filter(pedido => pedido.estado !== 'Cancelado').sort(masReciente);
  const impagos = vigentes.map(pedido => ({ pedido, pendiente: pendiente(pedido) })).filter(fila => fila.pendiente > 0);
  const proveedores = finanzas.proveedores
    .map(proveedor => ({ id: proveedor.id, nombre: proveedor.nombre, ...finanzas.proveedor(proveedor.id) }))
    .filter(fila => fila.deuda > 0)
    .sort((a, b) => b.deuda - a.deuda || a.nombre.localeCompare(b.nombre, 'es-AR'));
  const clientes = finanzas.clientes
    .map(cliente => ({ id: cliente.id, nombre: cliente.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-AR'));
  const compras: CompraProducto[] = [];
  for (const pedido of vigentes) {
    for (const linea of pedido.pedido_lineas) {
      compras.push({
        id: linea.id,
        pedidoId: pedido.id,
        numeroPedido: pedido.numero_pedido,
        fecha: pedido.fecha,
        producto: linea.producto.nombre,
        unidad: linea.producto.unidad,
        cantidad: linea.cantidad,
        precioUnitCostoCentavos: linea.precio_unit_costo_centavos,
        subtotalCostoCentavos: linea.subtotal_costo_centavos,
        proveedorId: linea.proveedor_id,
        proveedor: linea.proveedor?.nombre ?? 'Sin proveedor',
      });
    }
  }
  return { vigentes, impagos, proveedores, compras, clientes };
}

export function filtrarPedidosGanancia(
  vigentes: PedidoCompleto[],
  desde: string,
  hasta: string,
  filtros: FiltrosGanancia = {}
): PedidoCompleto[] {
  const inicio = desde.trim();
  const fin = hasta.trim();
  if (inicio) fechaPedidoISO(inicio);
  if (fin) fechaPedidoISO(fin);
  if (inicio && fin && inicio > fin) {
    throw new Error('La fecha desde debe ser anterior o igual a la fecha hasta.');
  }
  const estado = filtros.estado ?? 'Pagado';
  const clienteId = filtros.clienteId?.trim() ?? '';
  return vigentes.filter(pedido => {
    if (pedido.estado === 'Cancelado') return false;
    if (estado !== 'Todos' && pedido.estado !== estado) return false;
    if (clienteId && pedido.cliente_id !== clienteId) return false;
    const dia = fechaInforme(pedido.fecha);
    if (inicio && dia < inicio) return false;
    if (fin && dia > fin) return false;
    return true;
  });
}

export function gananciaPorPeriodo(
  vigentes: PedidoCompleto[],
  desde: string,
  hasta: string,
  filtros: FiltrosGanancia = {}
) {
  const filtrados = filtrarPedidosGanancia(vigentes, desde, hasta, filtros);
  return filtrados.reduce(
    (totales, pedido) => {
      totales.pedidos++;
      totales.venta += pedido.total_centavos;
      totales.costo += pedido.total_costo_centavos;
      return totales;
    },
    { pedidos: 0, venta: 0, costo: 0 }
  );
}
