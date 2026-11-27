import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';
import { pedidoService } from '../services';
import { useSyncState } from '../hooks/useSyncState';
import { archivoBoleta, descargarBoleta } from '../utils/boleta';
import { efectivo, pendiente } from '../offline/Finanzas';
import { esEditable } from '../utils/pedido';
import { confirmAction } from '../utils/confirmAction';
import { PedidoCompleto } from '../types/database.types';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { formatCentavos } from '../utils/money';
import { colors } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'PedidoDetail'>;

export default function PedidoDetailScreen({ route, navigation }: Props) {
  const { revision } = useSyncState();
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pedido, setPedido] = useState<PedidoCompleto | null>(null);
  const [mostrarPagos, setMostrarPagos] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setError('');
    pedidoService.getById(route.params.id).then(data => {
      if (active) { setPedido(data); if (!data) setError('No se encontró el pedido.'); }
    }).catch(err => { if (active) setError(err.message || 'No se pudo cargar el pedido.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [route.params.id, reload, revision]));

  const cancel = async () => {
    if (!pedido || busy) return;
    if (!await confirmAction('Cancelar pedido', 'El pedido quedará cancelado y podrás consultar su detalle.', 'Cancelar pedido')) return;
    setBusy(true);
    setActionError('');
    try { await pedidoService.cancel(pedido.id); }
    catch (err: any) { setActionError(err.message); }
    finally { setBusy(false); }
  };

  const descargarPDF = () => {
    if (!pedido) return;
    setActionError('');
    try {
      descargarBoleta(archivoBoleta(pedido));
    } catch {
      setActionError('No se pudo generar la boleta PDF.');
    }
  };

  const estadoColor = !pedido
    ? colors.subtext
    : pedido.estado === 'Pagado'
      ? colors.primary
      : pedido.estado === 'Impago'
        ? colors.danger
        : pedido.estado === 'Pagado Parcialmente'
          ? colors.warning
          : colors.subtext;

  const pagado = pedido ? efectivo(pedido) : 0;
  const saldoPendiente = pedido ? pendiente(pedido) : 0;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {loading ? <ActivityIndicator color={colors.primary} /> : error ? (
        <>
          <FieldError message={error} />
          <TouchableOpacity onPress={() => setReload(value => value + 1)}><Text style={styles.link}>Reintentar</Text></TouchableOpacity>
        </>
      ) : pedido && (
        <>
          <Text style={styles.title}>{pedido.numero_pedido ? `Pedido #${pedido.numero_pedido}` : 'Pedido'}</Text>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.heading}>{pedido.cliente.nombre}</Text>
              <View style={[styles.badge, { backgroundColor: estadoColor + '20' }]}>
                <Text style={[styles.badgeText, { color: estadoColor }]}>{pedido.estado}</Text>
              </View>
            </View>
            <Text style={styles.text}>{new Date(pedido.fecha).toLocaleDateString('es-AR')}</Text>
          </Card>

          <View style={styles.actions}>
            {saldoPendiente > 0 && (
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.primaryBtn}
                onPress={() => navigation.navigate('FormPago', {
                  tipo: 'cobro',
                  titular: pedido.cliente_id,
                  nombre: pedido.cliente.nombre,
                  cuil: pedido.cliente.cuil,
                  pedidoId: pedido.id,
                })}
              >
                <Text style={styles.primaryBtnText}>Registrar Pago</Text>
              </TouchableOpacity>
            )}

            {Platform.OS === 'web' && pedido.estado !== 'Cancelado' && (
              <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={descargarPDF}>
                <Text style={styles.primaryBtnText}>Descargar boleta PDF</Text>
              </TouchableOpacity>
            )}

            {pedido.pagos_clientes.length > 0 && (
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.secondaryBtn}
                onPress={() => setMostrarPagos(v => !v)}
              >
                <Text style={styles.secondaryBtnText}>{mostrarPagos ? 'Ocultar Pagos' : 'Ver Pagos'}</Text>
              </TouchableOpacity>
            )}

            {esEditable(pedido) && (
              <>
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={busy}
                  style={styles.secondaryBtn}
                  onPress={() => navigation.navigate('NewPedido', { id: pedido.id })}
                >
                  <Text style={styles.secondaryBtnText}>Modificar</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={busy}
                  style={styles.dangerBtn}
                  onPress={() => void cancel()}
                >
                  <Text style={styles.dangerBtnText}>Cancelar pedido</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {mostrarPagos && pedido.pagos_clientes.length > 0 && (
            <Card style={{ marginTop: 12 }}>
              <Text style={styles.heading}>Pagos aplicados a este pedido</Text>
              {pedido.pagos_clientes.map(p => (
                <View key={p.id} style={styles.pagoRow}>
                  <Text style={styles.text}>{new Date(p.fecha).toLocaleDateString('es-AR')}</Text>
                  <Text style={styles.pagoMonto}>{formatCentavos(p.monto_centavos)}</Text>
                </View>
              ))}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => navigation.navigate('CuentaPagos', {
                  tipo: 'cobro',
                  titular: pedido.cliente_id,
                  nombre: pedido.cliente.nombre,
                  cuil: pedido.cliente.cuil,
                })}
              >
                <Text style={styles.link}>Ir a pagos del cliente</Text>
              </TouchableOpacity>
            </Card>
          )}

          <FieldError message={actionError} />
          <Text style={styles.sectionTitle}>Productos</Text>
          {pedido.pedido_lineas.map(linea => (
            <Card key={linea.id} style={{ marginBottom: 10 }}>
              <Text style={styles.heading}>{linea.producto.nombre}</Text>
              <Text style={styles.text}>{linea.cantidad} {linea.producto.unidad} · {linea.proveedor?.nombre}</Text>
              <Text style={styles.text}>
                Costo: {formatCentavos(linea.precio_unit_costo_centavos)} | Venta: {formatCentavos(linea.precio_unit_venta_centavos)}
              </Text>
              <Text style={styles.subtotal}>Subtotal: {formatCentavos(linea.subtotal_venta_centavos)}</Text>
            </Card>
          ))}

          <Card>
            <Text style={styles.text}>Total a pagar a proveedor(es): {formatCentavos(pedido.total_costo_centavos)}</Text>
            <Text style={styles.title}>Total a cobrar: {formatCentavos(pedido.total_centavos)}</Text>
            <Text style={[styles.heading, { color: pedido.total_centavos - pedido.total_costo_centavos < 0 ? colors.danger : colors.primary }]}>
              Ganancia bruta: {formatCentavos(pedido.total_centavos - pedido.total_costo_centavos)}
            </Text>
            {pagado > 0 && <Text style={styles.text}>Monto pagado: {formatCentavos(pagado)}</Text>}
            {pedido.estado !== 'Cancelado' && (
              <Text style={styles.heading}>Saldo pendiente: {formatCentavos(saldoPendiente)}</Text>
            )}
          </Card>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40, maxWidth: 850, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, marginVertical: 10 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 16, marginBottom: 10 },
  heading: { fontSize: 17, fontWeight: '700', color: colors.text, marginVertical: 4 },
  subtotal: { fontSize: 16, fontWeight: '700', color: colors.primaryDark, marginTop: 6 },
  text: { color: colors.subtext, lineHeight: 24 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  primaryBtn: { backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12 },
  primaryBtnText: { color: colors.white, fontWeight: '700' },
  secondaryBtn: { backgroundColor: colors.primaryLight, borderColor: colors.primary, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12 },
  secondaryBtnText: { color: colors.primaryDark, fontWeight: '700' },
  dangerBtn: { backgroundColor: '#FEE2E2', borderColor: colors.danger, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12 },
  dangerBtnText: { color: colors.danger, fontWeight: '700' },
  pagoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  pagoMonto: { fontWeight: '700', color: colors.primaryDark },
  link: { color: colors.primary, paddingVertical: 10, fontWeight: '700' },
});
