import { PedidoCompleto, PedidoLineaInsert } from '../types/database.types';
import { parseMoneyInput, pesosToCentavos } from '../utils/money';

export type NuevaLineaPedido = Omit<PedidoLineaInsert, 'pedido_id'>;
export interface LineaPedidoForm {
  producto_id: string;
  proveedor_id: string;
  cantidad: string;
  costo: string;
  venta: string;
}

export function lineaDesdeFormulario(form: LineaPedidoForm): NuevaLineaPedido {
  if (!form.producto_id) throw new Error('Seleccioná un producto.');
  if (!form.proveedor_id) throw new Error('Seleccioná un proveedor para esta línea.');
  const cantidad = parseMoneyInput(form.cantidad);
  if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 9999999999.99) {
    throw new Error('La cantidad debe ser mayor a cero y tener hasta dos decimales.');
  }
  const costo = parseMoneyInput(form.costo);
  if (!Number.isFinite(costo) || costo < 0) {
    throw new Error('Ingresá un precio de costo válido, no negativo y con hasta dos decimales.');
  }
  if (!form.venta.trim()) {
    throw new Error('Ingrese el precio de venta.');
  }
  const venta = parseMoneyInput(form.venta);
  if (!Number.isFinite(venta) || venta < 0) {
    throw new Error('Ingresá un precio de venta válido, no negativo y con hasta dos decimales.');
  }
  return {
    producto_id: form.producto_id,
    proveedor_id: form.proveedor_id,
    cantidad,
    precio_unit_costo_centavos: pesosToCentavos(costo),
    precio_unit_venta_centavos: pesosToCentavos(venta),
  };
}

export function totalesPedido(lineas: NuevaLineaPedido[]) {
  let costo = 0;
  let venta = 0;
  for (const linea of lineas) {
    const cantidad = linea.cantidad;
    if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 9999999999.99 ||
        Number(cantidad.toFixed(2)) !== cantidad) {
      throw new Error('Cantidad inválida: usá valores positivos con hasta dos decimales.');
    }
    if (!linea.producto_id || !linea.proveedor_id) throw new Error('Cada línea requiere producto y proveedor.');
    for (const precio of [linea.precio_unit_costo_centavos, linea.precio_unit_venta_centavos]) {
      if (!Number.isSafeInteger(precio) || precio < 0) throw new Error('Los precios deben ser centavos enteros no negativos.');
    }
    const unidades = Math.round(cantidad * 100);
    costo += Math.round(unidades * linea.precio_unit_costo_centavos / 100);
    venta += Math.round(unidades * linea.precio_unit_venta_centavos / 100);
    if (!Number.isSafeInteger(costo) || !Number.isSafeInteger(venta)) throw new Error('El total excede el importe permitido.');
  }
  return { costo, venta, ganancia: venta - costo };
}

export function fechaPedidoISO(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) throw new Error('Ingresá la fecha como AAAA-MM-DD.');
  const [year, month, day] = match.slice(1).map(Number);
  const fecha = new Date(year, month - 1, day, 12);
  if (fecha.getFullYear() !== year || fecha.getMonth() !== month - 1 || fecha.getDate() !== day) {
    throw new Error('La fecha no es válida.');
  }
  return fecha.toISOString();
}

export function esEditable(pedido: PedidoCompleto) {
  return pedido.estado === 'Impago' && pedido.pagos_clientes.length === 0;
}

export function fechaLocal(fecha: Date) {
  return [fecha.getFullYear(), String(fecha.getMonth() + 1).padStart(2, '0'), String(fecha.getDate()).padStart(2, '0')].join('-');
}

export function masReciente(a: PedidoCompleto, b: PedidoCompleto) {
  return Date.parse(b.fecha) - Date.parse(a.fecha) || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id);
}

export function proveedoresDePedido(pedido: PedidoCompleto): string {
  const nombres = [...new Set(pedido.pedido_lineas.map(l => l.proveedor?.nombre).filter((n): n is string => Boolean(n)))];
  return nombres.join(', ');
}

/** Búsqueda libre de pedidos por cliente, proveedor, fecha o número de pedido (CU2 FA3). */
export function matchesPedido(pedido: PedidoCompleto, query: string): boolean {
  const q = query.trim().toLocaleLowerCase('es-AR');
  if (!q) return true;
  if (pedido.cliente.nombre.toLocaleLowerCase('es-AR').includes(q)) return true;
  if (proveedoresDePedido(pedido).toLocaleLowerCase('es-AR').includes(q)) return true;
  const sinNumeral = q.startsWith('#') ? q.slice(1).trim() : q;
  if (sinNumeral && pedido.numero_pedido != null && String(pedido.numero_pedido).includes(sinNumeral)) return true;
  if (sinNumeral && pedido.id.toLocaleLowerCase('es-AR').startsWith(sinNumeral)) return true;
  const fecha = new Date(pedido.fecha);
  const iso = fechaLocal(fecha);
  const ar = fecha.toLocaleDateString('es-AR');
  return iso.includes(q) || ar.toLocaleLowerCase('es-AR').includes(q);
}
