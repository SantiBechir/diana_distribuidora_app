import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { clienteService, proveedorService } from '../services';
import { pagoService } from '../services/pagoService';
import { CobroCliente, Finanzas, PagoProveedorRegistro, pendiente, TipoPago } from '../offline/Finanzas';
import { useSyncState } from '../hooks/useSyncState';
import { useFormGuard } from '../hooks/useFormGuard';
import { matchesCliente } from '../utils/clientSearch';
import { fechaLocal, fechaPedidoISO } from '../utils/pedido';
import { formatCentavos as dinero, parseMoneyInput, pesosToCentavos } from '../utils/money';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { colors } from '../theme/colors';
import type { PedidoCompleto } from '../types/database.types';

type Props<R extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, R>;
const nombrePedido = (p: PedidoCompleto) => p.numero_pedido ? 'Pedido #' + p.numero_pedido : 'Pedido ' + p.id.slice(0, 8);
const esCobro = (t: TipoPago) => t === 'cobro';

function Boton({ texto, onPress, disabled = false, secondary = false }: { texto: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[s.boton, secondary && s.botonSecundario, disabled && { opacity: 0.5 }]}
    >
      <Text style={[s.botonTexto, secondary && s.botonSecundarioTexto]}>{texto}</Text>
    </TouchableOpacity>
  );
}

function useCuentas() {
  const { revision } = useSyncState();
  const [fin, setFin] = useState<Finanzas>();
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    let activo = true;
    pagoService.cuentas().then(f => { if (activo) { setFin(f); setError(''); } })
      .catch(e => { if (activo) setError(e.message); });
    return () => { activo = false; };
  }, [revision]));
  return { fin, error };
}

export function PagosScreen({ navigation }: Props<'Pagos'>) {
  const [tipo, setTipo] = useState<TipoPago>('cobro');
  const [q, setQ] = useState('');
  const [personas, setPersonas] = useState<{ id: string; nombre: string; cuil: string | null }[]>([]);
  const [error, setError] = useState('');
  const { fin, error: cuentaError } = useCuentas();

  useEffect(() => {
    let activo = true;
    const consulta = esCobro(tipo) ? clienteService.getAll() : proveedorService.getAll();
    consulta.then(rows => {
      if (activo) {
        setPersonas(rows.map(r => ({ id: r.id, nombre: r.nombre, cuil: 'cuil' in r && typeof r.cuil === 'string' ? r.cuil : null })));
        setError('');
      }
    }).catch(e => { if (activo) setError(e.message); });
    return () => { activo = false; };
  }, [tipo, fin]);

  const filtradas = personas.filter(p => matchesCliente(p, q));

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <View style={s.tabs}>
        {(['cobro', 'proveedor'] as const).map(t => (
          <TouchableOpacity
            key={t}
            accessibilityRole="button"
            accessibilityState={{ selected: tipo === t }}
            style={[s.tab, t === tipo && s.activo]}
            onPress={() => { if (t !== tipo) { setPersonas([]); setTipo(t); setQ(''); } }}
          >
            <Text style={s.tabText}>{esCobro(t) ? 'Cobros de clientes' : 'Pagos a proveedores'}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <TextInput
        accessibilityLabel="Buscar cuenta"
        style={s.input}
        value={q}
        onChangeText={setQ}
        placeholder={esCobro(tipo) ? 'Buscar por nombre o CUIL' : 'Buscar proveedor'}
      />

      <FieldError message={error || cuentaError} />

      {fin && filtradas.map(p => {
        const deuda = esCobro(tipo) ? fin.cliente(p.id).deuda : fin.proveedor(p.id).deuda;
        return (
          <TouchableOpacity
            accessibilityRole="button"
            key={p.id}
            onPress={() => navigation.navigate('CuentaPagos', { tipo, titular: p.id, nombre: p.nombre, cuil: p.cuil })}
          >
            <Card style={s.card}>
              <Text style={s.title}>{p.nombre}</Text>
              {esCobro(tipo) && p.cuil ? <Text style={s.text}>CUIL: {p.cuil}</Text> : null}
              <Text style={[s.total, { color: deuda > 0 ? colors.danger : colors.primaryDark }]}>
                Deuda: {dinero(deuda)}
              </Text>
            </Card>
          </TouchableOpacity>
        );
      })}

      {fin && !filtradas.length && <Text style={s.text}>No se encontraron cuentas.</Text>}
    </ScrollView>
  );
}

export function CuentaPagosScreen({ route, navigation }: Props<'CuentaPagos'>) {
  const { tipo, titular, nombre, cuil } = route.params;
  const { fin, error } = useCuentas();
  if (!fin) return error ? <FieldError message={error} /> : <ActivityIndicator />;

  const cliente = fin.cliente(titular);
  const proveedor = fin.proveedor(titular);
  const cobros = esCobro(tipo) ? fin.cobrosDeCliente(titular).slice(0, 5) : [];
  const pagosProv = esCobro(tipo) ? [] : fin.pagosDeProveedor(titular);
  const puedeCargar = esCobro(tipo)
    ? fin.pedidos.some(p => p.cliente_id === titular && pendiente(p) > 0)
    : proveedor.deuda > 0;

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      <Card>
        <Text style={s.title}>{nombre}</Text>
        {esCobro(tipo) && cuil ? <Text style={s.text}>CUIL: {cuil}</Text> : null}
        {esCobro(tipo) ? (
          <Text style={[s.total, { color: cliente.deuda > 0 ? colors.danger : colors.primaryDark }]}>
            Deuda: {dinero(cliente.deuda)}
          </Text>
        ) : (
          <>
            <Text style={s.text}>Costo de mercadería: {dinero(proveedor.costo)}</Text>
            <Text style={s.text}>Pagado: {dinero(proveedor.pagado)}</Text>
            <Text style={[s.total, { color: proveedor.deuda > 0 ? colors.danger : colors.primaryDark }]}>
              Deuda: {dinero(proveedor.deuda)}
            </Text>
          </>
        )}
      </Card>

      <Boton
        texto="Cargar Pago"
        disabled={!puedeCargar}
        onPress={() => navigation.navigate('FormPago', route.params)}
      />

      <Text style={s.title}>{esCobro(tipo) ? 'Últimos 5 pagos' : 'Pagos registrados'}</Text>

      {esCobro(tipo)
        ? cobros.map(c => (
          <TouchableOpacity
            accessibilityRole="button"
            key={c.id}
            onPress={() => navigation.navigate('FormPago', { ...route.params, pagoId: c.id })}
          >
            <Card style={s.card}>
              <Text style={s.title}>{dinero(c.monto_centavos)}</Text>
              <Text style={s.text}>{fechaLocal(new Date(c.fecha))} · Ver y modificar</Text>
            </Card>
          </TouchableOpacity>
        ))
        : pagosProv.map(p => (
          <TouchableOpacity
            accessibilityRole="button"
            key={p.id}
            onPress={() => navigation.navigate('FormPago', { ...route.params, pagoId: p.id })}
          >
            <Card style={s.card}>
              <Text style={s.title}>{dinero(p.monto_centavos)}</Text>
              <Text style={s.text}>{fechaLocal(new Date(p.fecha))} · Ver y modificar</Text>
            </Card>
          </TouchableOpacity>
        ))}

      {(esCobro(tipo) ? !cobros.length : !pagosProv.length) && (
        <Text style={s.text}>Todavía no hay pagos registrados.</Text>
      )}
      <FieldError message={error} />
    </ScrollView>
  );
}

export function FormPagoScreen(props: Props<'FormPago'>) {
  const { fin, error } = useCuentas();
  const [cuilResuelto, setCuilResuelto] = useState<string | null>(props.route.params.cuil ?? null);

  useEffect(() => {
    if (!esCobro(props.route.params.tipo) || props.route.params.cuil !== undefined) return;
    let activo = true;
    clienteService.getById(props.route.params.titular)
      .then(c => { if (activo) setCuilResuelto(c?.cuil ?? null); })
      .catch(() => undefined);
    return () => { activo = false; };
  }, [props.route.params.tipo, props.route.params.titular, props.route.params.cuil]);

  if (!fin) return error ? <FieldError message={error} /> : <ActivityIndicator />;

  const { tipo, pagoId } = props.route.params;
  const cobroOriginal = pagoId && esCobro(tipo) ? fin.cobros.find(c => c.id === pagoId) : undefined;
  const provOriginal = pagoId && !esCobro(tipo) ? fin.pagosProveedores.find(p => p.id === pagoId) : undefined;
  if (pagoId && !cobroOriginal && !provOriginal) return <FieldError message="No se encontró el pago." />;

  return (
    <Formulario
      key={props.route.key}
      navigation={props.navigation}
      params={{ ...props.route.params, cuil: cuilResuelto }}
      fin={fin}
      cobroOriginal={cobroOriginal}
      provOriginal={provOriginal}
    />
  );
}

function Formulario({
  navigation,
  params,
  fin,
  cobroOriginal,
  provOriginal,
}: {
  navigation: Props<'FormPago'>['navigation'];
  params: RootStackParamList['FormPago'];
  fin: Finanzas;
  cobroOriginal?: CobroCliente;
  provOriginal?: PagoProveedorRegistro;
}) {
  const { tipo, titular, nombre, cuil } = params;
  const esEdicion = Boolean(cobroOriginal || provOriginal);
  const [id] = useState(() => cobroOriginal?.id ?? provOriginal?.id ?? pagoService.nuevoId());
  const montoOriginal = cobroOriginal?.monto_centavos ?? provOriginal?.monto_centavos ?? 0;
  const [monto, setMonto] = useState(esEdicion ? String(montoOriginal / 100) : '');
  const fechaOriginalIso = cobroOriginal?.fecha ?? provOriginal?.fecha;
  const [fecha] = useState(() => fechaLocal(new Date(fechaOriginalIso ?? Date.now())));
  const [seleccion, setSeleccion] = useState<string[]>(
    cobroOriginal?.pedidos ?? (params.pedidoId ? [params.pedidoId] : [])
  );
  const [vistaCobro, setVistaCobro] = useState<Omit<CobroCliente, 'created_at'>>();
  const [vistaProv, setVistaProv] = useState<Omit<PagoProveedorRegistro, 'created_at'>>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const { exitAfterSave } = useFormGuard([monto, seleccion], saving);

  const pedidosDisponibles = useMemo(
    () =>
      fin.pedidos
        .filter(
          p =>
            p.cliente_id === titular &&
            p.estado !== 'Cancelado' &&
            (pendiente(p) > 0 || Boolean(cobroOriginal?.reparto[p.id]))
        )
        .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha)),
    [fin, titular, cobroOriginal]
  );

  const etiqueta = (pedidoId: string) => {
    const p = fin.pedidos.find(item => item.id === pedidoId);
    return p ? nombrePedido(p) : pedidoId;
  };

  const deudaCliente = fin.cliente(titular).deuda;
  const deudaProveedor = fin.proveedor(titular).deuda;

  // Máximo disponible según selección (o proveedor)
  const maximoDisponible = useMemo(() => {
    if (!esCobro(tipo)) return deudaProveedor + montoOriginal;
    return pedidosDisponibles
      .filter(p => seleccion.includes(p.id))
      .reduce((sum, p) => sum + pendiente(p) + (cobroOriginal?.reparto[p.id] ?? 0), 0);
  }, [tipo, deudaProveedor, montoOriginal, pedidosDisponibles, seleccion, cobroOriginal]);

  // Cálculo en vivo de "Deuda Restante:" (CU4 paso 5)
  const importeCentavosVivo = useMemo(() => {
    const num = parseMoneyInput(monto);
    if (!Number.isFinite(num) || num <= 0) return 0;
    try { return pesosToCentavos(num); } catch { return 0; }
  }, [monto]);

  const deudaBaseTotal = esCobro(tipo) ? deudaCliente + montoOriginal : deudaProveedor + montoOriginal;
  const deudaRestanteViva = Math.max(0, deudaBaseTotal - importeCentavosVivo);
  const excedeMaximo = importeCentavosVivo > maximoDisponible;

  const revisar = () => {
    try {
      const importe = pesosToCentavos(parseMoneyInput(monto));
      const fechaIso = fechaOriginalIso ?? fechaPedidoISO(fecha);
      if (esCobro(tipo)) {
        const datos = fin.prepararCobro({
          id,
          cliente_id: titular,
          fecha: fechaIso,
          monto_centavos: importe,
          pedidos: seleccion,
        });
        setVistaCobro(datos);
      } else {
        const datos = fin.prepararPagoProveedor({
          id,
          proveedor_id: titular,
          fecha: fechaIso,
          monto_centavos: importe,
        });
        setVistaProv(datos);
      }
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const guardar = async () => {
    if ((!vistaCobro && !vistaProv) || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      if (vistaCobro) await pagoService.guardarCobro(vistaCobro, !esEdicion);
      else if (vistaProv) await pagoService.guardarPagoProveedor(vistaProv, !esEdicion);
      exitAfterSave();
    } catch (e: any) {
      setError(e.message);
      setVistaCobro(undefined);
      setVistaProv(undefined);
    } finally {
      setSaving(false);
      busy.current = false;
    }
  };

  const confirmando = Boolean(vistaCobro || vistaProv);

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Text style={s.title}>{nombre}</Text>

      {confirmando ? (
        <Card>
          <Text style={s.title}>¿Estás seguro de guardar el pago?</Text>
          <Text style={s.label}>{esCobro(tipo) ? 'Cliente' : 'Proveedor'}: <Text style={s.highlight}>{nombre}</Text></Text>
          {esCobro(tipo) && (
            <Text style={s.label}>CUIL: <Text style={s.highlight}>{cuil || 'No informado'}</Text></Text>
          )}
          <Text style={s.total}>
            Monto del pago: {dinero(vistaCobro?.monto_centavos ?? vistaProv?.monto_centavos ?? 0)}
          </Text>
          <Text style={s.text}>Fecha: {fecha}</Text>

          {vistaCobro && (
            <>
              <Text style={s.label}>Aplicación por pedido:</Text>
              {Object.entries(vistaCobro.reparto).map(([pedidoId, n]) => (
                <Text key={pedidoId} style={s.text}>{etiqueta(pedidoId)}: {dinero(n)}</Text>
              ))}
              <Text style={s.total}>
                Deuda Restante: {dinero(Math.max(0, deudaBaseTotal - vistaCobro.monto_centavos))}
              </Text>
            </>
          )}

          {vistaProv && (
            <Text style={s.total}>
              Deuda Restante: {dinero(Math.max(0, deudaBaseTotal - vistaProv.monto_centavos))}
            </Text>
          )}

          <View style={s.footer}>
            <View style={{ flex: 1 }}>
              <Boton texto="Cancelar" secondary onPress={() => { setVistaCobro(undefined); setVistaProv(undefined); }} disabled={saving} />
            </View>
            <View style={{ flex: 1 }}>
              <Boton texto="Guardar" onPress={() => void guardar()} disabled={saving} />
            </View>
          </View>
        </Card>
      ) : (
        <>
          {esCobro(tipo) ? (
            <>
              <Text style={s.text}>Deuda actual: {dinero(deudaCliente)}</Text>
              <Text style={s.label}>Pedidos del pago</Text>
              {pedidosDisponibles.length > 1 && (
                <Boton
                  secondary
                  texto={seleccion.length === pedidosDisponibles.length ? 'Quitar selección' : 'Seleccionar todos'}
                  onPress={() => setSeleccion(seleccion.length === pedidosDisponibles.length ? [] : pedidosDisponibles.map(p => p.id))}
                />
              )}
              {pedidosDisponibles.map(p => {
                const disp = pendiente(p) + (cobroOriginal?.reparto[p.id] ?? 0);
                const checked = seleccion.includes(p.id);
                return (
                  <TouchableOpacity
                    key={p.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    onPress={() => setSeleccion(ids => ids.includes(p.id) ? ids.filter(x => x !== p.id) : [...ids, p.id])}
                    style={[s.tab, checked && s.activo]}
                  >
                    <Text style={s.tabText}>
                      {checked ? '✓ ' : ''}{nombrePedido(p)} · {fechaLocal(new Date(p.fecha))} · {dinero(disp)} pendiente
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </>
          ) : (
            <Text style={s.text}>Deuda disponible: {dinero(maximoDisponible)}</Text>
          )}

          <View style={s.importeHeader}>
            <Text style={[s.label, { marginTop: 0 }]}>Importe ($)</Text>
            {maximoDisponible > 0 && (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.quickSettleBtn}
                onPress={() => {
                  const pesos = maximoDisponible / 100;
                  setMonto(maximoDisponible % 100 === 0 ? String(pesos) : pesos.toFixed(2));
                  setError('');
                }}
              >
                <Text style={s.quickSettleText}>
                  {esCobro(tipo)
                    ? seleccion.length === 1
                      ? `Saldar pedido (${dinero(maximoDisponible)})`
                      : `Saldar seleccionados (${dinero(maximoDisponible)})`
                    : `Saldar deuda (${dinero(maximoDisponible)})`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <TextInput
            style={[s.input, excedeMaximo && { borderColor: colors.danger }]}
            accessibilityLabel="Importe del pago"
            placeholder="0,00"
            keyboardType="decimal-pad"
            value={monto}
            onChangeText={v => { setMonto(v); setError(''); }}
          />

          <Text style={[s.total, excedeMaximo && { color: colors.danger }]}>
            Deuda Restante: {dinero(deudaRestanteViva)}
          </Text>
          {excedeMaximo && (
            <FieldError
              message={
                esCobro(tipo)
                  ? `El importe supera el pendiente de los pedidos seleccionados (${dinero(maximoDisponible)}).`
                  : `El importe supera la deuda disponible (${dinero(maximoDisponible)}).`
              }
            />
          )}

          <Text style={s.label}>Fecha del pago</Text>
          <View
            accessible
            accessibilityLabel={`Fecha del pago: ${fecha}, no modificable`}
            style={[s.input, s.readonlyInput]}
          >
            <Text style={s.readonlyText}>{fecha}</Text>
            <Text style={s.readonlyBadge}>No modificable</Text>
          </View>

          <View style={s.footer}>
            <View style={{ flex: 1 }}>
              <Boton texto="Cancelar" secondary onPress={() => navigation.goBack()} />
            </View>
            <View style={{ flex: 1 }}>
              <Boton texto={esEdicion ? 'Guardar Cambios' : 'Guardar Pago'} onPress={revisar} />
            </View>
          </View>
        </>
      )}

      <FieldError message={error} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40, width: '100%', maxWidth: 800, alignSelf: 'center', gap: 8 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  activo: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  tabText: { fontWeight: '600', color: colors.text },
  input: { backgroundColor: colors.white, padding: 12, borderColor: colors.border, borderWidth: 1, borderRadius: 9, color: colors.text },
  boton: { backgroundColor: colors.primary, padding: 13, alignItems: 'center', borderRadius: 9, marginVertical: 4 },
  botonTexto: { color: colors.white, fontWeight: '700' },
  botonSecundario: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  botonSecundarioTexto: { color: colors.text },
  footer: { flexDirection: 'row', gap: 10, marginTop: 8 },
  card: { marginVertical: 4 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, marginVertical: 5 },
  total: { fontWeight: '700', fontSize: 16, color: colors.primaryDark, marginVertical: 6 },
  text: { color: colors.subtext, marginVertical: 4 },
  label: { fontWeight: '600', color: colors.text, marginTop: 8 },
  highlight: { fontWeight: '700', color: colors.text },
  importeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  quickSettleBtn: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickSettleText: {
    color: colors.primaryDark,
    fontWeight: '700',
    fontSize: 13,
  },
  readonlyInput: {
    backgroundColor: colors.bg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  readonlyText: {
    color: colors.subtext,
    fontWeight: '600',
  },
  readonlyBadge: {
    color: colors.subtext,
    fontSize: 12,
    fontWeight: '600',
  },
});
