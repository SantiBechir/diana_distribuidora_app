import { randomUUID } from 'expo-crypto';
import { localStore } from '../offline/runtime';
import type { CobroCliente, PagoProveedorRegistro } from '../offline/Finanzas';
import { fechaLocal, fechaPedidoISO } from '../utils/pedido';

export const pagoService = {
  cuentas: () => localStore.finanzas(),
  nuevoId: () => randomUUID(),
  async guardarCobro(datos: Omit<CobroCliente, 'created_at'>, esNuevo: boolean) {
    await localStore.write('pagos_clientes', datos.id, {
      nombre: 'Cobro de cliente',
      cliente_id: datos.cliente_id,
      fecha: datos.fecha,
      monto_centavos: datos.monto_centavos,
      pedidos: datos.pedidos,
      reparto: datos.reparto,
    }, esNuevo);
  },
  async saldarPedido(pedidoId: string) {
    const fin = await localStore.finanzas();
    const cobro = fin.prepararSaldoPedido(
      pedidoId,
      randomUUID(),
      fechaPedidoISO(fechaLocal(new Date()))
    );
    await pagoService.guardarCobro(cobro, true);
    return cobro;
  },
  async guardarPagoProveedor(datos: Omit<PagoProveedorRegistro, 'created_at'>, esNuevo: boolean) {
    await localStore.write('pagos_proveedores', datos.id, {
      nombre: 'Pago a proveedor',
      proveedor_id: datos.proveedor_id,
      fecha: datos.fecha,
      monto_centavos: datos.monto_centavos,
    }, esNuevo);
  },
};
