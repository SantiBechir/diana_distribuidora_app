import { LocalStore } from '../../offline/LocalStore';
import { orderRow } from '../../offline/orderRecord';
import type { Cliente, EstadoPedido, PedidoCompleto, Producto, Proveedor } from '../../types/database.types';
import type { CreatePedidoInput, IPedidoRepository, PedidoFiltros, UpdatePedidoInput } from '../interfaces/IPedidoRepository';
import { esEditable, masReciente, totalesPedido } from '../../utils/pedido';

export class OfflinePedidoRepository implements IPedidoRepository {
  constructor(private store: LocalStore, private uuid: () => string) {}

  private async pedidos() {
    return (await this.store.finanzas()).pedidos;
  }

  async getAll(filtros: PedidoFiltros = {}) {
    return (await this.pedidos()).filter(p => {
      const fecha = Date.parse(p.fecha);
      return (!filtros.clienteId || p.cliente_id === filtros.clienteId) && (!filtros.estado || p.estado === filtros.estado)
        && (!filtros.desde || fecha >= filtros.desde.getTime()) && (!filtros.hasta || fecha <= filtros.hasta.getTime());
    }).sort(masReciente);
  }

  async getById(id: string) {
    return (await this.pedidos()).find(p => p.id === id) ?? null;
  }
  getByCliente(clienteId: string) { return this.getAll({ clienteId }); }
  getByDateRange(desde: Date, hasta: Date) { return this.getAll({ desde, hasta }); }
  getByEstado(estado: EstadoPedido) { return this.getAll({ estado }); }
  async getGananciaTotal(desde?: Date, hasta?: Date) {
    return (await this.getAll({ desde, hasta })).filter(p => p.estado === 'Pagado')
      .reduce((total, p) => total + p.total_centavos - p.total_costo_centavos, 0);
  }

  private async editable(id: string) {
    const pedido = await this.getById(id);
    if (!pedido) throw new Error('El pedido ya no existe.');
    if (!esEditable(pedido)) throw new Error('Solo se puede modificar o cancelar un pedido impago sin cobros.');
    return pedido;
  }

  create(input: CreatePedidoInput) { return this.save(input.pedido.id ?? this.uuid(), input); }
  async update(id: string, input: UpdatePedidoInput) { return this.save(id, input, await this.editable(id)); }

  async cancel(id: string) {
    const pedido = await this.editable(id);
    await this.store.write('pedidos', id, orderRow({ ...pedido, estado: 'Cancelado', updated_at: new Date().toISOString() }));
    await this.restaurarPreciosProductos(pedido);
  }

  /** RF3.5: actualiza precio de costo y venta en productos si el pedido guardado es el más reciente vigente. */
  private async actualizarPreciosProductos(pedido: PedidoCompleto) {
    const vigentes = (await this.pedidos()).filter(p => p.estado !== 'Cancelado').sort(masReciente);
    const ultimosPorProducto = new Map<string, { costo: number; venta: number }>();
    for (const linea of pedido.pedido_lineas) {
      ultimosPorProducto.set(linea.producto_id, {
        costo: linea.precio_unit_costo_centavos,
        venta: linea.precio_unit_venta_centavos,
      });
    }
    for (const [productoId, precios] of ultimosPorProducto.entries()) {
      const masRecienteDelProducto = vigentes.find(p => p.pedido_lineas.some(l => l.producto_id === productoId));
      if (masRecienteDelProducto?.id !== pedido.id) continue;
      const prod = await this.store.get('productos', productoId);
      if (!prod) continue;
      if (Number(prod.precio_costo_centavos) !== precios.costo || Number(prod.precio_venta_centavos) !== precios.venta) {
        await this.store.write('productos', productoId, {
          precio_costo_centavos: precios.costo,
          precio_venta_centavos: precios.venta,
        });
      }
    }
  }

  /** Al cancelar o quitar líneas de un pedido, si el producto seguía con esos precios exactos y el pedido era el más reciente, restaura los del pedido vigente anterior. */
  private async restaurarPreciosProductos(pedidoAnterior: PedidoCompleto, soloProductos?: Set<string>) {
    const vigentes = (await this.pedidos())
      .filter(p => p.estado !== 'Cancelado' && p.id !== pedidoAnterior.id)
      .sort(masReciente);
    const ultimosAnterior = new Map<string, { costo: number; venta: number }>();
    for (const linea of pedidoAnterior.pedido_lineas) {
      if (soloProductos && !soloProductos.has(linea.producto_id)) continue;
      ultimosAnterior.set(linea.producto_id, {
        costo: linea.precio_unit_costo_centavos,
        venta: linea.precio_unit_venta_centavos,
      });
    }
    for (const [productoId, preciosAnterior] of ultimosAnterior.entries()) {
      const prod = await this.store.get('productos', productoId);
      if (!prod) continue;
      if (Number(prod.precio_costo_centavos) !== preciosAnterior.costo || Number(prod.precio_venta_centavos) !== preciosAnterior.venta) {
        continue; // El usuario ya editó el precio manualmente después; respetarlo.
      }
      const previo = vigentes.find(p => p.pedido_lineas.some(l => l.producto_id === productoId));
      if (!previo) continue;
      // Solo restaurar si el pedido anterior/cancelado era más reciente que el vigente encontrado.
      if (masReciente(pedidoAnterior, previo) > 0) continue;
      const lineaPrev = [...previo.pedido_lineas].reverse().find(l => l.producto_id === productoId)!;
      await this.store.write('productos', productoId, {
        precio_costo_centavos: lineaPrev.precio_unit_costo_centavos,
        precio_venta_centavos: lineaPrev.precio_unit_venta_centavos,
      });
    }
  }

  private async save(id: string, input: UpdatePedidoInput, previo?: PedidoCompleto) {
    const header = input.pedido ?? {};
    if (header.estado !== undefined && header.estado !== 'Impago') throw new Error('El estado de pago no se modifica al guardar un pedido.');
    const clienteId = header.cliente_id ?? previo?.cliente_id;
    if (!clienteId) throw new Error('Debe seleccionar un cliente.');
    const lineas = input.lineas ?? previo?.pedido_lineas;
    if (!lineas?.length) throw new Error('Agregue al menos un producto al pedido.');
    const totales = totalesPedido(lineas);
    const ahora = new Date().toISOString();
    const fecha = header.fecha ?? previo?.fecha ?? ahora;
    if (!Number.isFinite(Date.parse(fecha))) throw new Error('Fecha inválida.');
    const [cliente, productos, proveedores] = await Promise.all([
      this.store.get('clientes', clienteId),
      this.store.list('productos'),
      this.store.list('proveedores'),
    ]);
    if (!cliente) throw new Error('El cliente ya no está disponible.');
    const detalle: PedidoCompleto = {
      ...previo,
      id,
      cliente_id: clienteId,
      cliente: { ...cliente, saldo: Number(cliente.saldo_centavos) / 100 } as unknown as Cliente,
      fecha,
      created_at: previo?.created_at ?? ahora,
      updated_at: ahora,
      estado: 'Impago',
      total: totales.venta / 100,
      total_centavos: totales.venta,
      total_costo_centavos: totales.costo,
      pagos_clientes: previo?.pagos_clientes ?? [],
      pedido_lineas: lineas.map(l => {
        const producto = productos.find(p => p.id === l.producto_id);
        const proveedor = proveedores.find(p => p.id === l.proveedor_id);
        if (!producto || !proveedor) throw new Error('Falta un producto o proveedor de este pedido.');
        const subtotal = totalesPedido([l]);
        return {
          ...l,
          id: l.id ?? this.uuid(),
          pedido_id: id,
          created_at: l.created_at ?? ahora,
          producto: {
            ...producto,
            precio_costo: Number(producto.precio_costo_centavos) / 100,
            precio_venta: Number(producto.precio_venta_centavos) / 100,
          } as unknown as Producto,
          proveedor: { ...proveedor, saldo: Number(proveedor.saldo_centavos) / 100 } as unknown as Proveedor,
          subtotal_costo_centavos: subtotal.costo,
          subtotal_venta_centavos: subtotal.venta,
          precio_unit_costo: l.precio_unit_costo_centavos / 100,
          precio_unit_venta: l.precio_unit_venta_centavos / 100,
        };
      }),
    };
    await this.store.write('pedidos', id, orderRow(detalle), !previo);
    await this.actualizarPreciosProductos(detalle);
    if (previo) {
      const actuales = new Set(detalle.pedido_lineas.map(l => l.producto_id));
      const quitados = new Set(previo.pedido_lineas.map(l => l.producto_id).filter(pid => !actuales.has(pid)));
      if (quitados.size > 0) {
        await this.restaurarPreciosProductos(previo, quitados);
      }
    }
    return (await this.getById(id))!;
  }
}
