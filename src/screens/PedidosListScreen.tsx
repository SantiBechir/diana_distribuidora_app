import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import type { Cliente, EstadoPedido, PedidoCompleto } from '../types/database.types';
import { clienteService, fechaPedidoISO, matchesPedido, pedidoService, proveedoresDePedido } from '../services';
import { fechaLocal } from '../utils/pedido';
import { useSyncState } from '../hooks/useSyncState';
import { SearchBar } from '../components/SearchBar';
import { DateInput } from '../components/DateInput';
import { SearchSelect } from '../components/SearchSelect';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { formatCentavos } from '../utils/money';
import { colors } from '../theme/colors';

const estadoChips: { id: EstadoPedido | ''; label: string; color: string }[] = [
  { id: '', label: 'Todos', color: colors.text },
  { id: 'Pagado', label: 'Pagados', color: colors.primary },
  { id: 'Impago', label: 'Impagos', color: colors.danger },
  { id: 'Pagado Parcialmente', label: 'Parciales', color: colors.warning },
  { id: 'Cancelado', label: 'Cancelados', color: colors.subtext },
];

type Props = NativeStackScreenProps<RootStackParamList, 'PedidosList'>;

function limiteDia(texto: string, fin: boolean) {
  if (!texto.trim()) return undefined;
  const fecha = new Date(fechaPedidoISO(texto.trim()));
  fecha.setHours(fin ? 23 : 0, fin ? 59 : 0, fin ? 59 : 0, fin ? 999 : 0);
  return fecha;
}

function colorEstado(estado: EstadoPedido) {
  if (estado === 'Pagado') return colors.primary;
  if (estado === 'Impago') return colors.danger;
  if (estado === 'Pagado Parcialmente') return colors.warning;
  return colors.subtext;
}

export default function PedidosListScreen({ navigation, route }: Props) {
  const { revision } = useSyncState();
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [pedidos, setPedidos] = useState<PedidoCompleto[]>([]);
  const [q, setQ] = useState('');
  const [clienteId, setClienteId] = useState(route.params?.clienteId ?? '');
  const [estado, setEstado] = useState<EstadoPedido | ''>('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let active = true;
    const cargar = async () => {
      setLoading(true);
      setError('');
      try {
        const inicio = limiteDia(desde, false);
        const fin = limiteDia(hasta, true);
        if (inicio && fin && inicio > fin) throw new Error('La fecha desde debe ser anterior o igual a la fecha hasta.');
        const [lista, rows] = await Promise.all([
          clienteService.getAll(),
          pedidoService.getAll({ clienteId: clienteId || undefined, estado: estado || undefined, desde: inicio, hasta: fin }),
        ]);
        if (active) { setClientes(lista); setPedidos(rows); }
      } catch (err: any) {
        if (active) { setError(err.message); setPedidos([]); }
      } finally { if (active) setLoading(false); }
    };
    void cargar();
    return () => { active = false; };
  }, [clienteId, estado, desde, hasta, revision]));

  const visibles = useMemo(() => pedidos.filter(p => matchesPedido(p, q)), [pedidos, q]);
  const valorTotal = useMemo(
    () => visibles.filter(p => p.estado !== 'Cancelado').reduce((sum, p) => sum + p.total_centavos, 0),
    [visibles]
  );

  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View>
          <View style={styles.headerRow}>
            <Text style={styles.title}>Pedidos</Text>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.newButton}
              onPress={() => navigation.navigate('NewPedido')}
            >
              <Text style={styles.newButtonText}>+ Nuevo</Text>
            </TouchableOpacity>
          </View>

          <SearchBar value={q} onChangeText={setQ} placeholder="Buscar pedidos..." />

          {/* Resumen superior (CU2 + Prototipo) */}
          <View style={styles.summaryRow}>
            <Card style={styles.summaryCard}>
              <Text style={styles.summaryNumber}>{visibles.length}</Text>
              <Text style={styles.summaryLabel}>Total</Text>
            </Card>
            <Card style={styles.summaryCard}>
              <Text style={[styles.summaryNumber, { color: colors.primary }]}>{formatCentavos(valorTotal)}</Text>
              <Text style={styles.summaryLabel}>Valor Total</Text>
            </Card>
          </View>

          {/* Filtros rápidos por estado con color (CU2 FA5) */}
          <View style={styles.chips}>
            {estadoChips.map(chip => {
              const active = estado === chip.id;
              return (
                <TouchableOpacity
                  key={chip.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setEstado(chip.id)}
                  style={[
                    styles.chip,
                    active && { borderColor: chip.color, backgroundColor: chip.color + '18' },
                  ]}
                >
                  <Text style={[styles.chipText, { color: active ? chip.color : colors.subtext }]}>
                    {chip.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <SearchSelect
            label="Cliente"
            value={clienteId}
            onChange={setClienteId}
            options={[{ id: '', label: 'Todos los clientes' }, ...clientes.map(c => ({ id: c.id, label: c.nombre }))]}
          />

          <View style={styles.dates}>
            {([
              { label: 'Desde', value: desde, set: setDesde },
              { label: 'Hasta', value: hasta, set: setHasta },
            ]).map(field => (
              <View key={field.label} style={styles.date}>
                <Text style={styles.label}>{field.label}</Text>
                <DateInput
                  accessibilityLabel={field.label}
                  placeholder="AAAA-MM-DD"
                  value={field.value}
                  onChangeText={field.set}
                  style={styles.input}
                  allowClear
                />
              </View>
            ))}
          </View>

          {!!(q || clienteId || estado || desde || hasta) && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => { setQ(''); setClienteId(''); setEstado(''); setDesde(''); setHasta(''); }}
            >
              <Text style={styles.link}>Limpiar filtros</Text>
            </TouchableOpacity>
          )}
          <FieldError message={error} />
        </View>
      }
      data={loading ? [] : visibles}
      keyExtractor={item => item.id}
      ListEmptyComponent={
        <Text style={styles.meta}>
          {loading ? 'Cargando pedidos…' : error ? '' : 'No se encontraron pedidos.'}
        </Text>
      }
      renderItem={({ item }) => {
        const badgeColor = colorEstado(item.estado);
        const proveedores = proveedoresDePedido(item);
        return (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('PedidoDetail', { id: item.id })}
            activeOpacity={0.8}
          >
            <Card style={{ marginTop: 12 }}>
              <View style={styles.cardTop}>
                <Text style={styles.heading} numberOfLines={1}>{item.cliente.nombre}</Text>
                <View style={[styles.badge, { backgroundColor: badgeColor + '20' }]}>
                  <Text style={[styles.badgeText, { color: badgeColor }]}>{item.estado}</Text>
                </View>
              </View>
              {!!proveedores && <Text style={styles.meta} numberOfLines={1}>Proveedor: {proveedores}</Text>}
              <View style={styles.cardBottom}>
                <Text style={styles.meta}>
                  {item.numero_pedido ? `#${item.numero_pedido} · ` : ''}
                  {fechaLocal(new Date(item.fecha))}
                </Text>
                <View style={styles.amountRow}>
                  <Text style={styles.amount}>{formatCentavos(item.total_centavos)}</Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </View>
            </Card>
          </TouchableOpacity>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40, width: '100%', maxWidth: 850, alignSelf: 'center' },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text },
  newButton: { backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999 },
  newButtonText: { color: colors.white, fontWeight: '700', fontSize: 15 },
  summaryRow: { flexDirection: 'row', gap: 12, marginTop: 12 },
  summaryCard: { flex: 1, alignItems: 'center', paddingVertical: 14 },
  summaryNumber: { fontSize: 22, fontWeight: '700', color: colors.text },
  summaryLabel: { fontSize: 13, color: colors.subtext, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  chipText: { fontSize: 13, fontWeight: '600' },
  dates: { flexDirection: 'row', gap: 12 },
  date: { flex: 1 },
  label: { marginTop: 12, marginBottom: 6, fontWeight: '600', color: colors.text },
  input: { backgroundColor: colors.white, borderColor: colors.border, borderWidth: 1, padding: 12, borderRadius: 10 },
  link: { color: colors.primary, paddingVertical: 12, fontWeight: '700' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 },
  heading: { color: colors.text, fontWeight: '700', fontSize: 16, flex: 1 },
  meta: { color: colors.subtext, marginTop: 4, fontSize: 13 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  amount: { color: colors.text, fontWeight: '700', fontSize: 16 },
  chevron: { color: colors.subtext, fontSize: 20, fontWeight: '700' },
});
