import type { PedidoCompleto } from '../types/database.types';
import type { Row } from './types';

export function orderRow(detalle: PedidoCompleto): Row {
  return {
    id: detalle.id,
    nombre: detalle.cliente.nombre,
    created_at: detalle.created_at,
    updated_at: detalle.updated_at ?? detalle.created_at,
    detalle,
  };
}

export function orderPayload(pedido: PedidoCompleto) {
  return {
    cliente_id: pedido.cliente_id,
    fecha: pedido.fecha,
    estado: pedido.estado === 'Cancelado' ? 'Cancelado' : 'Impago',
    created_at: pedido.created_at,
    lineas: pedido.pedido_lineas.map(linea => ({
      id: linea.id,
      producto_id: linea.producto_id,
      proveedor_id: linea.proveedor_id,
      cantidad: linea.cantidad,
      precio_unit_costo_centavos: linea.precio_unit_costo_centavos,
      precio_unit_venta_centavos: linea.precio_unit_venta_centavos,
    })),
  };
}

// Completar los campos de conveniencia en pesos al leer la vista PostgreSQL.
export function hydrateOrder(p: PedidoCompleto): PedidoCompleto {
  return {
    ...p,
    total: p.total_centavos / 100,
    cliente: { ...p.cliente, saldo: p.cliente.saldo_centavos / 100 },
    pedido_lineas: p.pedido_lineas.map(l => ({
      ...l,
      precio_unit_costo: l.precio_unit_costo_centavos / 100,
      precio_unit_venta: l.precio_unit_venta_centavos / 100,
      producto: {
        ...l.producto,
        precio_costo: l.producto.precio_costo_centavos / 100,
        precio_venta: l.producto.precio_venta_centavos / 100,
      },
      proveedor: l.proveedor && { ...l.proveedor, saldo: l.proveedor.saldo_centavos / 100 },
    })),
    pagos_clientes: p.pagos_clientes.map(pago => ({
      ...pago,
      cobro_id: pago.cobro_id ?? pago.id,
      monto: pago.monto_centavos / 100,
    })),
  };
}
