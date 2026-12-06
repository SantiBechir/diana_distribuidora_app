import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Modal, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';
import { pedidoService } from '../services';
import { pagoService } from '../services/pagoService';
import { useSyncState } from '../hooks/useSyncState';
import { archivoBoleta, descargarBoleta } from '../utils/boleta';
import { efectivo, pendiente } from '../offline/Finanzas';
import { esEditable, fechaLocal } from '../utils/pedido';
import { confirmAction } from '../utils/confirmAction';
import { PedidoCompleto } from '../types/database.types';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { formatCentavos, formatCentavosCompact } from '../utils/money';
import { colors } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'PedidoDetail'>;

export default function PedidoDetailScreen({ route, navigation }: Props) {
  const { revision } = useSyncState();
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [pedido, setPedido] = useState<PedidoCompleto | null>(null);
  const [mostrarPagos, setMostrarPagos] = useState(false);
  const [confirmarSaldo, setConfirmarSaldo] = useState(false);
  const [deudaCliente, setDeudaCliente] = useState<number | null>(null);
  const [saldoError, setSaldoError] = useState('');
  const [rentabilidadAbierta, setRentabilidadAbierta] = useState(false);
  const rentabilidadAnim = useRef(new Animated.Value(0)).current;

  const toggleRentabilidad = () => {
    const next = !rentabilidadAbierta;
    setRentabilidadAbierta(next);
    Animated.timing(rentabilidadAnim, {
      toValue: next ? 1 : 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  };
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
    if (!pedido || busyRef.current) return;
    if (!await confirmAction('Cancelar pedido', 'El pedido quedará cancelado y podrás consultar su detalle.', 'Cancelar pedido')) return;
    busyRef.current = true;
    setBusy(true);
    setActionError('');
    try { await pedidoService.cancel(pedido.id); }
    catch (err: any) { setActionError(err.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const abrirSaldarPedido = () => {
    if (!pedido || busyRef.current) return;
    setSaldoError('');
    setActionError('');
    setDeudaCliente(null);
    setConfirmarSaldo(true);
    pagoService.cuentas()
      .then(fin => setDeudaCliente(fin.cliente(pedido.cliente_id).deuda))
      .catch(() => undefined);
  };

  const confirmarSaldarPedido = async () => {
    if (!pedido || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaldoError('');
    try {
      await pagoService.saldarPedido(pedido.id);
      setConfirmarSaldo(false);
    } catch (err: any) {
      setSaldoError(err?.message || 'No se pudo saldar el pedido.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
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
            <Text style={styles.text}>{fechaLocal(new Date(pedido.fecha))}</Text>

            <View style={styles.cardDivider} />

            <View style={styles.financeGrid}>
              <View style={styles.financeCol}>
                <Text style={styles.financeLabel}>Total</Text>
                <Text style={styles.financeValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {formatCentavosCompact(pedido.total_centavos)}
                </Text>
              </View>
              <View style={styles.financeCol}>
                <Text style={styles.financeLabel}>Pagado</Text>
                <Text style={styles.financeValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {formatCentavosCompact(pagado)}
                </Text>
              </View>
              <View style={[styles.financeCol, styles.financeColRight]}>
                <Text style={styles.financeLabel}>Saldo</Text>
                <Text
                  style={[
                    styles.financeSaldo,
                    { color: saldoPendiente > 0 ? colors.warning : colors.primary },
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {formatCentavosCompact(saldoPendiente)}
                </Text>
              </View>
            </View>

            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${
                      pedido.total_centavos > 0
                        ? Math.min(100, Math.max(0, (pagado / pedido.total_centavos) * 100))
                        : 0
                    }%`,
                  },
                ]}
              />
            </View>
          </Card>

          <View style={styles.actions}>
            {saldoPendiente > 0 && (
              <>
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
                  onPress={abrirSaldarPedido}
                >
                  <Text style={styles.primaryBtnText}>Saldar pedido</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={busy}
                  style={styles.secondaryBtn}
                  onPress={() => navigation.navigate('FormPago', {
                    tipo: 'cobro',
                    titular: pedido.cliente_id,
                    nombre: pedido.cliente.nombre,
                    cuil: pedido.cliente.cuil,
                    pedidoId: pedido.id,
                  })}
                >
                  <Text style={styles.secondaryBtnText}>Registrar Pago</Text>
                </TouchableOpacity>
              </>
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
                  <Text style={styles.text}>{fechaLocal(new Date(p.fecha))}</Text>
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

          <View style={styles.profitCollapsible}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: rentabilidadAbierta }}
              aria-expanded={rentabilidadAbierta}
              aria-controls="rentabilidad-detalle"
              activeOpacity={0.75}
              onPress={toggleRentabilidad}
              style={styles.profitTrigger}
            >
              <Text style={styles.profitTriggerLabel}>Ganancia bruta</Text>
              <View style={styles.profitTriggerRight}>
                <Text
                  style={[
                    styles.profitTriggerValue,
                    { color: pedido.total_centavos - pedido.total_costo_centavos < 0 ? colors.danger : colors.primaryDark },
                  ]}
                >
                  {formatCentavos(pedido.total_centavos - pedido.total_costo_centavos)}
                </Text>
                <Animated.Text
                  style={[
                    styles.profitChevron,
                    {
                      transform: [
                        {
                          rotate: rentabilidadAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: ['0deg', '180deg'],
                          }),
                        },
                      ],
                    },
                  ]}
                >
                  ▾
                </Animated.Text>
              </View>
            </TouchableOpacity>

            <Animated.View
              nativeID="rentabilidad-detalle"
              style={[
                styles.profitDetailsWrap,
                {
                  maxHeight: rentabilidadAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 60] }),
                  opacity: rentabilidadAnim,
                },
              ]}
            >
              <View style={styles.profitInnerDivider} />
              <View style={styles.profitDetailRow}>
                <Text style={styles.profitDetailLabel}>Costo proveedores</Text>
                <View style={styles.profitTriggerRight}>
                  <Text style={styles.profitDetailValue}>{formatCentavos(pedido.total_costo_centavos)}</Text>
                  <View style={styles.profitChevronSpacer} />
                </View>
              </View>
            </Animated.View>
          </View>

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

          <Modal
            visible={confirmarSaldo}
            transparent
            animationType="fade"
            onRequestClose={() => { if (!busy) setConfirmarSaldo(false); }}
          >
            <View style={styles.modalBackdrop}>
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>¿Estás seguro de saldar el pedido?</Text>
                <Text style={styles.modalRow}>
                  Pedido: <Text style={styles.modalBold}>{pedido.numero_pedido ? `#${pedido.numero_pedido}` : pedido.id.slice(0, 8)}</Text>
                </Text>
                <Text style={styles.modalRow}>
                  Cliente: <Text style={styles.modalBold}>{pedido.cliente.nombre}</Text>
                </Text>
                <Text style={styles.modalRow}>
                  CUIL: <Text style={styles.modalBold}>{pedido.cliente.cuil || 'No informado'}</Text>
                </Text>
                {pagado > 0 && (
                  <Text style={styles.modalMeta}>
                    Total del pedido {formatCentavos(pedido.total_centavos)} · Ya abonado {formatCentavos(pagado)}
                  </Text>
                )}
                <Text style={styles.modalAmount}>
                  Monto a abonar: {formatCentavos(saldoPendiente)}
                </Text>
                <Text style={styles.modalMeta}>Fecha del pago: {fechaLocal(new Date())}</Text>
                {deudaCliente !== null && (
                  <Text style={styles.modalMeta}>
                    Deuda restante del cliente: {formatCentavos(Math.max(0, deudaCliente - saldoPendiente))}
                  </Text>
                )}
                <FieldError message={saldoError} />
                <View style={styles.modalActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={busy}
                    style={[styles.modalSecondaryBtn, busy && { opacity: 0.6 }]}
                    onPress={() => setConfirmarSaldo(false)}
                  >
                    <Text style={styles.modalSecondaryBtnText}>Cancelar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={busy}
                    style={[styles.modalPrimaryBtn, busy && { opacity: 0.6 }]}
                    onPress={() => void confirmarSaldarPedido()}
                  >
                    <Text style={styles.modalPrimaryBtnText}>{busy ? 'Guardando…' : 'Confirmar pago'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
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
  cardDivider: { height: 1, backgroundColor: colors.border, marginVertical: 12 },
  financeGrid: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  financeCol: { flex: 1, minWidth: 0 },
  financeColRight: { alignItems: 'flex-end' },
  financeLabel: { fontSize: 11, fontWeight: '600', color: colors.subtext, textTransform: 'uppercase' },
  financeValue: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 2 },
  financeSaldo: { fontSize: 18, fontWeight: '800', marginTop: 2 },
  progressTrack: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: 'hidden', marginTop: 12 },
  progressFill: { height: '100%', borderRadius: 2, backgroundColor: colors.primary },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  primaryActionBtn: {
    flex: 1.4,
    height: 42,
    borderRadius: 10,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  primaryActionText: { color: colors.white, fontWeight: '700', fontSize: 13 },
  secondaryActionBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  secondaryActionText: { color: colors.text, fontWeight: '600', fontSize: 13, textAlign: 'center' },
  profitCollapsible: {
    marginTop: 12,
    marginBottom: 12,
    backgroundColor: colors.primaryLight,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  profitTrigger: {
    minHeight: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  profitTriggerLabel: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  profitTriggerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  profitTriggerValue: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  profitChevron: { width: 18, textAlign: 'center', fontSize: 18, lineHeight: 20, color: colors.primaryDark },
  profitChevronSpacer: { width: 18 },
  profitDetailsWrap: { overflow: 'hidden' },
  profitInnerDivider: { height: 1, backgroundColor: 'rgba(22, 101, 52, 0.15)', marginVertical: 8 },
  profitDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  profitDetailLabel: { fontSize: 13, color: colors.primaryDark, opacity: 0.78 },
  profitDetailValue: { fontSize: 13, color: colors.primaryDark, opacity: 0.78, fontWeight: '500' },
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 12 },
  modalRow: { fontSize: 15, color: colors.subtext, marginVertical: 2 },
  modalBold: { fontWeight: '700', color: colors.text },
  modalAmount: { fontSize: 18, fontWeight: '700', color: colors.primaryDark, marginTop: 10, marginBottom: 4 },
  modalMeta: { fontSize: 14, color: colors.subtext, marginVertical: 2 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalSecondaryBtn: {
    flex: 1,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalSecondaryBtnText: { color: colors.text, fontWeight: '700' },
  modalPrimaryBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalPrimaryBtnText: { color: colors.white, fontWeight: '700' },
});
