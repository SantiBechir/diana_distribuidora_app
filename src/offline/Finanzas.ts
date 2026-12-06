import type { PagoCliente, PedidoCompleto } from '../types/database.types';
import type { Row } from './types';

export type TipoPago = 'cobro' | 'proveedor';
export type Distribucion = Record<string, number>;

export interface CobroCliente {
  id: string; // cobro_id
  cliente_id: string;
  fecha: string;
  monto_centavos: number;
  pedidos: string[];
  reparto: Distribucion;
  created_at: string;
}

export interface PagoProveedorRegistro {
  id: string;
  proveedor_id: string;
  fecha: string;
  monto_centavos: number;
  created_at: string;
}

export interface BorradorCobro {
  id: string;
  cliente_id: string;
  fecha: string;
  monto_centavos: number;
  pedidos: string[];
}

export interface BorradorPagoProveedor {
  id: string;
  proveedor_id: string;
  fecha: string;
  monto_centavos: number;
}

export const suma = (valores: Distribucion) => Object.values(valores).reduce((a, b) => a + b, 0);
export const efectivo = (p: PedidoCompleto) => p.pagos_clientes.reduce((n, v) => n + v.monto_centavos, 0);
export const pendiente = (p: PedidoCompleto) =>
  p.estado === 'Cancelado' ? 0 : Math.max(0, p.total_centavos - efectivo(p));

export function mismoReparto(a: Distribucion, b: Distribucion) {
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(id => a[id] === b[id]);
}

export class Finanzas {
  readonly pedidos: PedidoCompleto[];
  readonly cobros: CobroCliente[];
  readonly pagosProveedores: PagoProveedorRegistro[];
  private clienteIds: Set<string>;
  private proveedorIds: Set<string>;

  constructor(
    readonly clientes: Row[],
    readonly proveedores: Row[],
    pedidos: PedidoCompleto[],
    pagosClientes: Row[] = [],
    pagosProveedores: Row[] = []
  ) {
    this.clienteIds = new Set(clientes.map(row => row.id));
    this.proveedorIds = new Set(proveedores.map(row => row.id));

    this.cobros = pagosClientes.map(row => ({
      id: row.id,
      cliente_id: String(row.cliente_id),
      fecha: String(row.fecha),
      monto_centavos: Number(row.monto_centavos),
      pedidos: Array.isArray(row.pedidos) ? (row.pedidos as string[]) : Object.keys((row.reparto as Distribucion) ?? {}),
      reparto: (row.reparto as Distribucion) ?? {},
      created_at: row.created_at,
    }));

    this.pagosProveedores = pagosProveedores.map(row => ({
      id: row.id,
      proveedor_id: String(row.proveedor_id),
      fecha: String(row.fecha),
      monto_centavos: Number(row.monto_centavos),
      created_at: row.created_at,
    }));

    const cobroIds = new Set(this.cobros.map(c => c.id));
    const imputaciones = new Map<string, PagoCliente[]>();
    for (const c of this.cobros) {
      for (const [pedidoId, monto] of Object.entries(c.reparto)) {
        const lista = imputaciones.get(pedidoId) ?? [];
        lista.push({
          id: c.id,
          cobro_id: c.id,
          pedido_id: pedidoId,
          cliente_id: c.cliente_id,
          fecha: c.fecha,
          monto_centavos: monto,
          monto: monto / 100,
          created_at: c.created_at,
        });
        imputaciones.set(pedidoId, lista);
      }
    }

    this.pedidos = pedidos.map(p => {
      const historicos = p.pagos_clientes.filter(pc => !cobroIds.has(pc.cobro_id ?? pc.id));
      const pagos = [
        ...historicos,
        ...(imputaciones.get(p.id) ?? []).map(pc => {
          const guardado = p.pagos_clientes.find(v => (v.cobro_id ?? v.id) === pc.cobro_id);
          return guardado ? { ...pc, id: guardado.id } : pc;
        }),
      ].sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha) || a.created_at.localeCompare(b.created_at));

      const cubierto = pagos.reduce((s, v) => s + v.monto_centavos, 0);
      const estado =
        p.estado === 'Cancelado'
          ? 'Cancelado'
          : cubierto <= 0
            ? 'Impago'
            : cubierto >= p.total_centavos
              ? 'Pagado'
              : 'Pagado Parcialmente';
      return { ...p, pagos_clientes: pagos, estado };
    });
  }

  cobrosDeCliente(clienteId: string): CobroCliente[] {
    return this.cobros
      .filter(c => c.cliente_id === clienteId)
      .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  }

  pagosDeProveedor(proveedorId: string): PagoProveedorRegistro[] {
    return this.pagosProveedores
      .filter(p => p.proveedor_id === proveedorId)
      .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  }

  cliente(id: string) {
    const deuda = this.pedidos
      .filter(p => p.cliente_id === id && p.estado !== 'Cancelado')
      .reduce((n, p) => n + pendiente(p), 0);
    return { deuda };
  }

  proveedor(id: string) {
    let costo = 0;
    for (const p of this.pedidos) {
      if (p.estado === 'Cancelado') continue;
      for (const l of p.pedido_lineas) {
        if (l.proveedor_id === id) costo += l.subtotal_costo_centavos;
      }
    }
    const pagado = this.pagosDeProveedor(id).reduce((n, m) => n + m.monto_centavos, 0);
    return { costo, pagado, deuda: costo - pagado };
  }

  prepararCobro(input: BorradorCobro): Omit<CobroCliente, 'created_at'> {
    if (!Number.isSafeInteger(input.monto_centavos) || input.monto_centavos <= 0) {
      throw new Error('Ingresá un importe mayor a cero.');
    }
    if (!this.clienteIds.has(input.cliente_id) || !Number.isFinite(Date.parse(input.fecha))) {
      throw new Error('Revisá el cliente y la fecha del pago.');
    }
    const anterior = this.cobros.find(c => c.id === input.id);
    if (anterior && anterior.cliente_id !== input.cliente_id) {
      throw new Error('No se puede cambiar el cliente de un pago existente.');
    }
    if (anterior && Date.parse(input.fecha) !== Date.parse(anterior.fecha)) {
      throw new Error('No se puede modificar la fecha de un pago existente.');
    }
    const pedidosUnicos = [...new Set(input.pedidos)];
    const seleccion = this.pedidos
      .filter(p => p.cliente_id === input.cliente_id && p.estado !== 'Cancelado' && pedidosUnicos.includes(p.id))
      .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha) || Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
    if (!seleccion.length || seleccion.length !== pedidosUnicos.length) {
      throw new Error('Seleccioná pedidos vigentes de este cliente.');
    }

    let resto = input.monto_centavos;
    const reparto: Distribucion = {};
    for (const p of seleccion) {
      const disponible = pendiente(p) + (anterior?.reparto[p.id] ?? 0);
      const asignado = Math.min(resto, Math.max(0, disponible));
      if (asignado > 0) {
        reparto[p.id] = asignado;
        resto -= asignado;
      }
    }
    if (!Object.keys(reparto).length) {
      throw new Error('Elegí al menos un pedido con deuda.');
    }
    if (resto > 0) {
      throw new Error('El importe supera el saldo pendiente de los pedidos seleccionados.');
    }
    return {
      id: input.id,
      cliente_id: input.cliente_id,
      fecha: input.fecha,
      monto_centavos: input.monto_centavos,
      pedidos: pedidosUnicos,
      reparto,
    };
  }

  prepararPagoProveedor(input: BorradorPagoProveedor): Omit<PagoProveedorRegistro, 'created_at'> {
    if (!Number.isSafeInteger(input.monto_centavos) || input.monto_centavos <= 0) {
      throw new Error('Ingresá un importe mayor a cero.');
    }
    if (!this.proveedorIds.has(input.proveedor_id) || !Number.isFinite(Date.parse(input.fecha))) {
      throw new Error('Revisá el proveedor y la fecha del pago.');
    }
    const anterior = this.pagosProveedores.find(p => p.id === input.id);
    if (anterior && anterior.proveedor_id !== input.proveedor_id) {
      throw new Error('No se puede cambiar el proveedor de un pago existente.');
    }
    if (anterior && Date.parse(input.fecha) !== Date.parse(anterior.fecha)) {
      throw new Error('No se puede modificar la fecha de un pago existente.');
    }
    const disponible = this.proveedor(input.proveedor_id).deuda + (anterior?.monto_centavos ?? 0);
    if (input.monto_centavos > disponible) {
      throw new Error('El importe supera la deuda disponible del proveedor.');
    }
    return {
      id: input.id,
      proveedor_id: input.proveedor_id,
      fecha: input.fecha,
      monto_centavos: input.monto_centavos,
    };
  }

  prepararSaldoPedido(pedidoId: string, cobroId: string, fecha: string): Omit<CobroCliente, 'created_at'> {
    const pedido = this.pedidos.find(p => p.id === pedidoId);
    if (!pedido) {
      throw new Error('No se encontró el pedido.');
    }
    if (pedido.estado === 'Cancelado') {
      throw new Error('No se puede saldar un pedido cancelado.');
    }
    const saldo = pendiente(pedido);
    if (saldo <= 0) {
      throw new Error('Este pedido ya está saldado.');
    }
    return this.prepararCobro({
      id: cobroId,
      cliente_id: pedido.cliente_id,
      fecha,
      monto_centavos: saldo,
      pedidos: [pedido.id],
    });
  }
}
