import { useSyncState } from '../hooks/useSyncState';
import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';
import { clienteService, productoService, proveedorService, pedidoService, fechaPedidoISO, lineaDesdeFormulario, totalesPedido, NuevaLineaPedido, LineaPedidoForm } from '../services';
import { esEditable, fechaLocal } from '../utils/pedido';
import { confirmAction } from '../utils/confirmAction';
import { Cliente, Producto, Proveedor, PedidoCompleto } from '../types/database.types';
import { useFormGuard } from '../hooks/useFormGuard';
import { SearchSelect } from '../components/SearchSelect';
import { DateInput } from '../components/DateInput';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { centavosToPesos, formatCentavos, parseMoneyInput, pesosToCentavos } from '../utils/money';
import { colors } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'NewPedido'>;
type LineaVista = { key: number; data: NuevaLineaPedido; producto: string; proveedor: string; unidad: string };
const emptyLine = (proveedorId = ''): LineaPedidoForm => ({
  producto_id: '', proveedor_id: proveedorId, cantidad: '1', costo: '', venta: '',
});

function lineasIniciales(pedido?: PedidoCompleto): LineaVista[] {
  return (pedido?.pedido_lineas ?? []).map((linea, key) => ({
    key,
    data: linea,
    producto: linea.producto.nombre,
    proveedor: linea.proveedor?.nombre ?? '',
    unidad: linea.producto.unidad,
  }));
}

export default function NewPedidoScreen(props: Props) {
  const id = props.route.params?.id;
  const [pedido, setPedido] = useState<PedidoCompleto>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setError('');
    pedidoService.getById(id).then(value => {
      if (!active) return;
      if (!value || !esEditable(value)) setError('Solo se puede editar un pedido impago sin cobros.');
      else setPedido(value);
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [id, attempt]);
  if (error) return (
    <View style={styles.content}>
      <FieldError message={error} />
      <TouchableOpacity onPress={() => setAttempt(a => a + 1)}><Text style={styles.link}>Reintentar</Text></TouchableOpacity>
    </View>
  );
  if (id && pedido?.id !== id) return <ActivityIndicator />;
  return <PedidoForm key={id ?? 'nuevo'} navigation={props.navigation} inicial={id ? pedido : undefined} />;
}

function PedidoForm({ navigation, inicial }: { navigation: Props['navigation']; inicial?: PedidoCompleto }) {
  const { revision } = useSyncState();
  const [editKey, setEditKey] = useState<number | null>(null);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [reload, setReload] = useState(0);
  const [clienteId, setClienteId] = useState(inicial?.cliente_id ?? '');
  const [fecha, setFecha] = useState(() => fechaLocal(inicial ? new Date(inicial.fecha) : new Date()));
  const [draft, setDraft] = useState<LineaPedidoForm>(() => emptyLine());
  const [lineas, setLineas] = useState<LineaVista[]>(() => lineasIniciales(inicial));
  const [lineError, setLineError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const busy = useRef(false);
  const nextKey = useRef(lineas.length);
  const defaultProvId = useRef('');
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const formSectionRef = useRef<ComponentRef<typeof View>>(null);
  const formSectionY = useRef(0);
  const [scrollTrigger, setScrollTrigger] = useState(0);
  const { markSaved } = useFormGuard([clienteId, fecha, draft.producto_id, draft.cantidad, draft.costo, draft.venta, lineas], saving);
  const totales = totalesPedido(lineas.map(linea => linea.data));
  const productoSeleccionado = productos.find(producto => producto.id === draft.producto_id);
  const perdida = Number.isFinite(parseMoneyInput(draft.venta)) && Number.isFinite(parseMoneyInput(draft.costo))
    && parseMoneyInput(draft.venta) < parseMoneyInput(draft.costo);

  // Subtotal en vivo de la línea en preparación (CU2 FA1 paso 7)
  const subtotalDraft = useMemo(() => {
    const cant = parseMoneyInput(draft.cantidad);
    const venta = parseMoneyInput(draft.venta);
    if (!Number.isFinite(cant) || cant <= 0 || !Number.isFinite(venta) || venta < 0) return null;
    return Math.round(Math.round(cant * 100) * pesosToCentavos(venta) / 100);
  }, [draft.cantidad, draft.venta]);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setCatalogError('');
    Promise.all([clienteService.getAll(), productoService.getAll(true), proveedorService.getAll()])
      .then(([cs, ps, provs]) => {
        if (!active) return;
        setClientes(cs);
        setProductos(ps);
        setProveedores(provs);
        // Proveedor por defecto: "Distribuidora Notari" si existe (CU2 FA1 paso 7)
        const notari = provs.find(p => p.nombre.toLowerCase().includes('notari'));
        defaultProvId.current = notari?.id ?? '';
        if (notari) {
          setDraft(curr => curr.proveedor_id ? curr : { ...curr, proveedor_id: notari.id });
        }
      })
      .catch(error => { if (active) setCatalogError(error.message || 'No se pudieron cargar los datos.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload, revision]));

  useEffect(() => {
    if (!createdId || saving) return;
    if (inicial) navigation.goBack();
    else navigation.replace('PedidoDetail', { id: createdId });
  }, [createdId, saving, navigation, inicial]);

  const changeDraft = (key: keyof LineaPedidoForm, value: string) => {
    setLineError('');
    setDraft(current => ({ ...current, [key]: value }));
  };

  const selectProducto = (id: string) => {
    const producto = productos.find(item => item.id === id);
    if (!producto) return;
    setLineError('');
    setDraft(current => ({
      ...current,
      producto_id: id,
      costo: centavosToPesos(producto.precio_costo_centavos).toFixed(2),
      venta: centavosToPesos(producto.precio_venta_centavos).toFixed(2),
    }));
  };

  const addLine = async () => {
    try {
      const data = lineaDesdeFormulario(draft);
      const producto = productos.find(item => item.id === data.producto_id);
      const proveedor = proveedores.find(item => item.id === data.proveedor_id);
      if (!producto || !proveedor) throw new Error('Seleccioná un producto activo y un proveedor de la lista.');
      if (data.precio_unit_venta_centavos < data.precio_unit_costo_centavos) {
        const ok = await confirmAction(
          'Advertencia de pérdida',
          'El precio de venta es menor al costo. ¿Deseas confirmar esta línea de todas formas?',
          'Confirmar'
        );
        if (!ok) return;
      }
      const original = lineas.find(linea => linea.key === editKey);
      const linea = {
        key: original?.key ?? nextKey.current++,
        data: { ...data, id: original?.data.id },
        producto: producto.nombre,
        proveedor: proveedor.nombre,
        unidad: producto.unidad,
      };
      const nuevas = original ? lineas.map(item => item.key === editKey ? linea : item) : [...lineas, linea];
      totalesPedido(nuevas.map(item => item.data));
      setLineas(nuevas);
      setEditKey(null);
      setDraft(emptyLine(draft.proveedor_id || defaultProvId.current));
      setLineError('');
      setSaveError('');
    } catch (error: any) { setLineError(error.message); }
  };

  useEffect(() => {
    if (!scrollTrigger) return;
    let cancelled = false;
    const scrollToForm = () => {
      if (cancelled) return;
      if (Platform.OS === 'web') {
        const el = formSectionRef.current as unknown as {
          scrollIntoView?: (options: { behavior?: 'smooth' | 'auto'; block?: 'start' | 'nearest' }) => void;
        } | null;
        if (typeof el?.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      }
      const scroll = scrollRef.current;
      if (!scroll) return;
      const go = (y: number) => {
        if (!cancelled) {
          scroll.scrollTo({ x: 0, y: Math.max(0, y - 12), animated: true });
        }
      };
      const inner = scroll.getInnerViewRef?.();
      if (formSectionRef.current && inner && typeof formSectionRef.current.measureLayout === 'function') {
        formSectionRef.current.measureLayout(
          inner,
          (_x, y) => go(y),
          () => go(formSectionY.current)
        );
      } else {
        go(formSectionY.current);
      }
    };
    const timer = setTimeout(scrollToForm, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scrollTrigger]);

  const editLine = (linea: LineaVista) => {
    Keyboard.dismiss();
    setEditKey(linea.key);
    setLineError('');
    setDraft({
      producto_id: linea.data.producto_id,
      proveedor_id: linea.data.proveedor_id,
      cantidad: String(linea.data.cantidad),
      costo: centavosToPesos(linea.data.precio_unit_costo_centavos).toFixed(2),
      venta: centavosToPesos(linea.data.precio_unit_venta_centavos).toFixed(2),
    });
    setScrollTrigger(n => n + 1);
  };

  const save = async () => {
    if (busy.current) return;
    if (draft.producto_id) { setSaveError('Hay un producto sin agregar. Agregalo al pedido o descartá esa línea.'); return; }
    busy.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const input = {
        pedido: { cliente_id: clienteId, fecha: fechaPedidoISO(fecha) },
        lineas: lineas.map(linea => linea.data),
      };
      const pedido = inicial ? await pedidoService.update(inicial.id, input) : await pedidoService.create(input);
      markSaved();
      setCreatedId(pedido.id);
    } catch (error: any) {
      setSaveError(error.message || 'No se pudo guardar el pedido. Tus datos siguen en el formulario.');
    } finally { busy.current = false; setSaving(false); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
      <ScrollView ref={scrollRef} style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{inicial ? 'Editar pedido' : 'Nuevo pedido'}</Text>
        {loading && <ActivityIndicator color={colors.primary} />}
        {!!catalogError && (
          <View>
            <FieldError message={catalogError} />
            <TouchableOpacity onPress={() => setReload(value => value + 1)}><Text style={styles.link}>Reintentar carga</Text></TouchableOpacity>
          </View>
        )}
        {!inicial && !loading && !catalogError && (!clientes.length || !productos.some(p => p.activo) || !proveedores.length) && (
          <Card>
            <Text style={styles.body}>Para crear un pedido necesitás al menos un cliente, un producto activo y un proveedor.</Text>
            {!clientes.length && <TouchableOpacity onPress={() => navigation.navigate('NewClient')}><Text style={styles.link}>Crear cliente</Text></TouchableOpacity>}
            {!productos.some(p => p.activo) && <TouchableOpacity onPress={() => navigation.navigate('NewProducto')}><Text style={styles.link}>Crear producto</Text></TouchableOpacity>}
            {!proveedores.length && <TouchableOpacity onPress={() => navigation.navigate('NewProveedor')}><Text style={styles.link}>Crear proveedor</Text></TouchableOpacity>}
          </Card>
        )}
        <SearchSelect
          label="Cliente"
          value={clienteId}
          disabled={saving || loading}
          onChange={setClienteId}
          options={clientes.map(cliente => ({ id: cliente.id, label: `${cliente.nombre}${cliente.cuil ? ` · ${cliente.cuil}` : ''}` }))}
        />
        <Text style={styles.label}>Fecha (AAAA-MM-DD)</Text>
        <DateInput accessibilityLabel="Fecha del pedido" style={styles.input} value={fecha} onChangeText={setFecha} editable={!saving} placeholder="2026-11-27" />

        <View ref={formSectionRef} collapsable={false} onLayout={e => { formSectionY.current = e.nativeEvent.layout.y; }}>
          <Text style={styles.section}>{editKey === null ? 'Agregar producto' : 'Editar línea'}</Text>
          <Card style={editKey !== null ? styles.editingCard : undefined}>
          <SearchSelect
            label="Producto"
            value={draft.producto_id}
            disabled={saving || loading}
            onChange={selectProducto}
            options={productos
              .filter(p => p.activo || (editKey !== null && p.id === draft.producto_id))
              .map(producto => ({
                id: producto.id,
                label: `${producto.nombre} · ${producto.unidad} · Costo: ${formatCentavos(producto.precio_costo_centavos)}`,
              }))}
          />
          <SearchSelect
            label="Proveedor de esta línea"
            value={draft.proveedor_id}
            disabled={saving || loading}
            onChange={id => changeDraft('proveedor_id', id)}
            options={proveedores.map(proveedor => ({ id: proveedor.id, label: proveedor.nombre }))}
          />
          <Text style={styles.label}>Cantidad{productoSeleccionado ? ` (${productoSeleccionado.unidad})` : ''}</Text>
          <TextInput accessibilityLabel="Cantidad" style={styles.input} keyboardType="decimal-pad" editable={!saving} value={draft.cantidad} onChangeText={value => changeDraft('cantidad', value)} />
          <Text style={styles.label}>Precio unitario de costo ($)</Text>
          <TextInput accessibilityLabel="Precio unitario de costo" style={styles.input} keyboardType="decimal-pad" editable={!saving} value={draft.costo} onChangeText={value => changeDraft('costo', value)} />
          <Text style={styles.label}>Precio unitario de venta ($)</Text>
          <TextInput accessibilityLabel="Precio unitario de venta" style={styles.input} keyboardType="decimal-pad" editable={!saving} value={draft.venta} onChangeText={value => changeDraft('venta', value)} />
          {subtotalDraft !== null && (
            <Text style={styles.itemTitle}>Subtotal de la línea: {formatCentavos(subtotalDraft)}</Text>
          )}
          {perdida && <FieldError message="Pérdida: el precio de venta es menor al costo." />}
          <FieldError message={lineError} />
          <TouchableOpacity accessibilityRole="button" disabled={saving || loading} onPress={() => void addLine()} style={styles.secondary}>
            <Text style={styles.link}>{editKey === null ? 'Agregar al pedido' : 'Aplicar cambios de línea'}</Text>
          </TouchableOpacity>
          {!!draft.producto_id && (
            <TouchableOpacity disabled={saving} onPress={() => { setEditKey(null); setDraft(emptyLine(defaultProvId.current)); setLineError(''); setSaveError(''); }}>
              <Text style={styles.link}>Descartar esta línea</Text>
            </TouchableOpacity>
          )}
          </Card>
        </View>

        <Text style={styles.section}>Productos del pedido ({lineas.length})</Text>
        {!lineas.length && <Text style={styles.body}>Todavía no agregaste productos.</Text>}
        {lineas.map(linea => {
          const calc = totalesPedido([linea.data]);
          return (
            <Card key={linea.key} style={{ marginBottom: 10 }}>
              <Text style={styles.itemTitle}>{linea.producto}</Text>
              <Text style={styles.body}>{linea.data.cantidad} {linea.unidad} · {linea.proveedor}</Text>
              <Text style={styles.body}>Costo unitario: {formatCentavos(linea.data.precio_unit_costo_centavos)} · Venta unitaria: {formatCentavos(linea.data.precio_unit_venta_centavos)}</Text>
              <Text style={styles.itemTitle}>Subtotal: {formatCentavos(calc.venta)}</Text>
              <Text style={[styles.body, { color: calc.ganancia < 0 ? colors.danger : colors.primaryDark, fontWeight: '600' }]}>
                Ganancia de la línea: {formatCentavos(calc.ganancia)}
              </Text>
              <View style={styles.lineActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={saving || !!draft.producto_id}
                  style={(saving || !!draft.producto_id) ? { opacity: 0.4 } : undefined}
                  onPress={() => editLine(linea)}
                >
                  <Text style={styles.link}>Editar línea</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Quitar ${linea.producto}`}
                  disabled={saving || editKey === linea.key}
                  onPress={() => setLineas(current => current.filter(item => item.key !== linea.key))}
                >
                  <Text style={styles.remove}>Quitar</Text>
                </TouchableOpacity>
              </View>
            </Card>
          );
        })}

        <Card>
          <Text style={styles.body}>Costo total: {formatCentavos(totales.costo)}</Text>
          <Text style={styles.title}>Total: {formatCentavos(totales.venta)}</Text>
          <Text style={[styles.itemTitle, { color: totales.ganancia < 0 ? colors.danger : colors.primary }]}>
            Ganancia: {formatCentavos(totales.ganancia)}
          </Text>
        </Card>

        <FieldError message={saveError} />
        {!clienteId && <Text style={styles.body}>Debe seleccionar un cliente para guardar.</Text>}
        {!!draft.producto_id && <Text style={styles.body}>Agregá o descartá el producto en preparación antes de guardar.</Text>}
        <View style={styles.footer}>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={saving}
            onPress={() => navigation.goBack()}
            style={[styles.cancelButton, { opacity: saving ? 0.5 : 1 }]}
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={saving || loading || !!catalogError || !clienteId || !lineas.length || !!draft.producto_id}
            onPress={() => void save()}
            style={[styles.primary, { opacity: saving || loading || !!catalogError || !clienteId || !lineas.length || !!draft.producto_id ? 0.5 : 1 }]}
          >
            <Text style={styles.primaryText}>{saving ? 'Guardando…' : inicial ? 'Guardar cambios' : 'Guardar pedido'}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 48, maxWidth: 850, width: '100%', alignSelf: 'center' },
  title: { fontSize: 23, fontWeight: '700', color: colors.text, marginVertical: 8 },
  section: { fontSize: 20, fontWeight: '700', color: colors.text, marginTop: 24, marginBottom: 12 },
  label: { fontWeight: '600', color: colors.text, marginTop: 14, marginBottom: 6 },
  input: { backgroundColor: colors.white, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 12 },
  body: { color: colors.subtext, lineHeight: 22, marginVertical: 4 },
  itemTitle: { color: colors.text, fontWeight: '700', marginVertical: 4 },
  lineActions: { flexDirection: 'row', gap: 20 },
  link: { color: colors.primary, fontWeight: '700', paddingVertical: 10 },
  remove: { color: colors.danger, fontWeight: '700', paddingVertical: 10 },
  secondary: { marginTop: 16, alignItems: 'center', borderColor: colors.primary, borderWidth: 1, borderRadius: 10 },
  editingCard: { borderColor: colors.primary, borderWidth: 1.5 },
  footer: { flexDirection: 'row', gap: 10, marginTop: 24 },
  cancelButton: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 16, alignItems: 'center' },
  cancelText: { color: colors.text, fontWeight: '700', fontSize: 16 },
  primary: { flex: 1, backgroundColor: colors.primary, borderRadius: 12, padding: 16, alignItems: 'center' },
  primaryText: { color: colors.white, fontWeight: '700', fontSize: 16 },
});
