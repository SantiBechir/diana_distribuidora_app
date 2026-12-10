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

export function armarInformes(finanzas: Finanzas) {
  const vigentes = finanzas.pedidos.filter(pedido => pedido.estado !== 'Cancelado').sort(masReciente);
  const impagos = vigentes.map(pedido => ({ pedido, pendiente: pendiente(pedido) })).filter(fila => fila.pendiente > 0);
  const proveedores = finanzas.proveedores
    .map(proveedor => ({ id: proveedor.id, nombre: proveedor.nombre, deuda: finanzas.proveedor(proveedor.id).deuda }))
    .filter(fila => fila.deuda > 0)
    .sort((a, b) => b.deuda - a.deuda || a.nombre.localeCompare(b.nombre, 'es-AR'));
  const clientes = finanzas.clientes
    .map(cliente => ({ id: cliente.id, nombre: cliente.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-AR'));
  return { vigentes, impagos, proveedores, clientes };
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
