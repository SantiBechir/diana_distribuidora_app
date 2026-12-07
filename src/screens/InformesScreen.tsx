import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import type { EstadoPedido, PedidoCompleto } from '../types/database.types';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { DateInput } from '../components/DateInput';
import { SearchBar } from '../components/SearchBar';
import { SearchSelect } from '../components/SearchSelect';
import { useSyncState } from '../hooks/useSyncState';
import { cargarInformes } from '../services/informeService';
import { colors } from '../theme/colors';
import {
  fechaInforme,
  filtrarPedidosGanancia,
  FiltroEstadoGanancia,
  gananciaPorPeriodo,
} from '../utils/informes';
import { formatCentavos } from '../utils/money';

type Props = NativeStackScreenProps<RootStackParamList, 'Informes'>;
const secciones = ['Ganancia', 'Pedidos impagos', 'Deuda por proveedor', 'Compras'] as const;

const estadoGananciaChips: { id: FiltroEstadoGanancia; label: string; color: string }[] = [
  { id: 'Pagado', label: 'Pagados', color: colors.primary },
  { id: 'Todos', label: 'Todos vigentes', color: colors.text },
  { id: 'Pagado Parcialmente', label: 'Parciales', color: colors.warning },
  { id: 'Impago', label: 'Impagos', color: colors.danger },
];

const descripcionFiltroEstado: Record<FiltroEstadoGanancia, string> = {
  Pagado: 'Solo se tienen en cuenta pedidos pagados.',
  Todos: 'Incluye todos los pedidos vigentes (pagados, parciales e impagos).',
  'Pagado Parcialmente': 'Solo se tienen en cuenta pedidos pagados parcialmente.',
  Impago: 'Solo se tienen en cuenta pedidos impagos.',
};

const vacioPorEstado: Record<FiltroEstadoGanancia, string> = {
  Pagado: 'No hay pedidos pagados para los filtros seleccionados.',
  Todos: 'No hay pedidos vigentes para los filtros seleccionados.',
  'Pagado Parcialmente': 'No hay pedidos pagados parcialmente para los filtros seleccionados.',
  Impago: 'No hay pedidos impagos para los filtros seleccionados.',
};

function colorEstado(estado: EstadoPedido) {
  if (estado === 'Pagado') return colors.primary;
  if (estado === 'Impago') return colors.danger;
  if (estado === 'Pagado Parcialmente') return colors.warning;
  return colors.subtext;
}

export default function InformesScreen({ navigation }: Props) {
  const { revision } = useSyncState();
  const [seccion, setSeccion] = useState<typeof secciones[number]>('Ganancia');
  const [hoyDefault] = useState(() => fechaInforme(new Date()));
  const inicioMesDefault = hoyDefault.slice(0, 8) + '01';
  const [hasta, setHasta] = useState(hoyDefault);
  const [desde, setDesde] = useState(inicioMesDefault);
  const [estadoGanancia, setEstadoGanancia] = useState<FiltroEstadoGanancia>('Pagado');
  const [clienteGanancia, setClienteGanancia] = useState('');
  const [filtroCompra, setFiltroCompra] = useState('');
  const [desdeCompra, setDesdeCompra] = useState(inicioMesDefault);
  const [hastaCompra, setHastaCompra] = useState(hoyDefault);
  const [limiteCompras, setLimiteCompras] = useState(20);
  const [informes, setInformes] = useState<Awaited<ReturnType<typeof cargarInformes>>>();
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    let activo = true;
    cargarInformes().then(datos => {
      if (activo) { setInformes(datos); setError(''); }
    }).catch((err: unknown) => {
      if (activo) setError(err instanceof Error ? err.message : 'No se pudieron cargar los informes.');
    });
    return () => { activo = false; };
  }, [revision]));

  const comprasFiltradas = useMemo(() => {
    if (!informes) return [];
    const q = filtroCompra.trim().toLocaleLowerCase('es-AR');
    return informes.compras.filter(c => {
      const f = fechaInforme(c.fecha);
      if (desdeCompra && f < desdeCompra) return false;
      if (hastaCompra && f > hastaCompra) return false;
      if (!q) return true;
      return (
        c.producto.toLocaleLowerCase('es-AR').includes(q) ||
        c.proveedor.toLocaleLowerCase('es-AR').includes(q) ||
        f.includes(q)
      );
    });
  }, [informes, filtroCompra, desdeCompra, hastaCompra]);

  const hayFiltrosPersonalizados =
    estadoGanancia !== 'Pagado' ||
    clienteGanancia !== '' ||
    desde !== inicioMesDefault ||
    hasta !== hoyDefault;

  const restablecerFiltrosGanancia = () => {
    setEstadoGanancia('Pagado');
    setClienteGanancia('');
    setDesde(inicioMesDefault);
    setHasta(hoyDefault);
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.tabs}>
        {secciones.map(nombre => (
          <TouchableOpacity
            key={nombre}
            accessibilityRole="tab"
            accessibilityState={{ selected: seccion === nombre }}
            onPress={() => setSeccion(nombre)}
            style={[styles.tab, seccion === nombre && styles.activa]}
          >
            <Text style={styles.label}>{nombre}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <FieldError message={error} />
      {!informes && !error && <ActivityIndicator color={colors.primary} />}

      {informes && seccion === 'Ganancia' && (
        <>
          <Text style={styles.filterLabel}>Estado de pedidos</Text>
          <View style={styles.chips}>
            {estadoGananciaChips.map(chip => {
              const active = estadoGanancia === chip.id;
              return (
                <TouchableOpacity
                  key={chip.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setEstadoGanancia(chip.id)}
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
            value={clienteGanancia}
            onChange={setClienteGanancia}
            options={[
              { id: '', label: 'Todos los clientes' },
              ...informes.clientes.map(c => ({ id: c.id, label: c.nombre })),
            ]}
          />

          <View style={styles.dates}>
            <View style={styles.date}>
              <Text style={styles.label}>Desde</Text>
              <DateInput
                accessibilityLabel="Desde"
                placeholder="AAAA-MM-DD"
                value={desde}
                onChangeText={setDesde}
                style={styles.input}
                allowClear
              />
            </View>
            <View style={styles.date}>
              <Text style={styles.label}>Hasta</Text>
              <DateInput
                accessibilityLabel="Hasta"
                placeholder="AAAA-MM-DD"
                value={hasta}
                onChangeText={setHasta}
                style={styles.input}
                allowClear
              />
            </View>
          </View>

          {hayFiltrosPersonalizados && (
            <TouchableOpacity accessibilityRole="button" onPress={restablecerFiltrosGanancia}>
              <Text style={styles.resetLink}>Restablecer filtros</Text>
            </TouchableOpacity>
          )}

          <Ganancia
            pedidos={informes.vigentes}
            desde={desde}
            hasta={hasta}
            estado={estadoGanancia}
            clienteId={clienteGanancia}
            onOpenPedido={id => navigation.navigate('PedidoDetail', { id })}
          />
        </>
      )}

      {informes && seccion === 'Pedidos impagos' && (
        <>
          <Text style={styles.meta}>Incluye pedidos con pagos parciales.</Text>
          <Text style={styles.total}>
            Pendiente total: {formatCentavos(informes.impagos.reduce((suma, fila) => suma + fila.pendiente, 0))}
          </Text>
          {informes.impagos.map(({ pedido, pendiente }) => (
            <TouchableOpacity
              accessibilityRole="button"
              key={pedido.id}
              onPress={() => navigation.navigate('PedidoDetail', { id: pedido.id })}
            >
              <Card>
                <Text style={styles.label}>{pedido.cliente.nombre} · {formatCentavos(pendiente)} pendientes</Text>
                <Text style={styles.meta}>
                  {pedido.numero_pedido ? `#${pedido.numero_pedido} · ` : ''}
                  {fechaInforme(pedido.fecha)} · {pedido.estado}
                </Text>
              </Card>
            </TouchableOpacity>
          ))}
          {!informes.impagos.length && <Text style={styles.meta}>No hay pedidos con importes pendientes.</Text>}
        </>
      )}

      {informes && seccion === 'Deuda por proveedor' && (
        <>
          <Text style={styles.total}>
            Deuda total: {formatCentavos(informes.proveedores.reduce((suma, fila) => suma + fila.deuda, 0))}
          </Text>
          {informes.proveedores.map(({ id, nombre, costo, pagado, deuda }) => (
            <TouchableOpacity
              key={id}
              accessibilityRole="button"
              onPress={() => navigation.navigate('CuentaPagos', { tipo: 'proveedor', titular: id, nombre })}
            >
              <Card>
                <Text style={styles.label}>{nombre} · {formatCentavos(deuda)}</Text>
                <Text style={styles.meta}>Mercadería {formatCentavos(costo)} · Pagado {formatCentavos(pagado)}</Text>
              </Card>
            </TouchableOpacity>
          ))}
          {!informes.proveedores.length && <Text style={styles.meta}>No hay deuda con proveedores.</Text>}
        </>
      )}

      {informes && seccion === 'Compras' && (
        <>
          <Text style={styles.meta}>Listado de productos comprados con precio de costo, fecha y proveedor.</Text>
          <SearchBar
            value={filtroCompra}
            onChangeText={v => { setFiltroCompra(v); setLimiteCompras(20); }}
            placeholder="Buscar por producto o proveedor..."
          />
          <View style={styles.dates}>
            <View style={styles.date}>
              <Text style={styles.label}>Desde</Text>
              <DateInput
                accessibilityLabel="Desde compras"
                placeholder="AAAA-MM-DD"
                value={desdeCompra}
                onChangeText={v => { setDesdeCompra(v); setLimiteCompras(20); }}
                style={styles.input}
                allowClear
              />
            </View>
            <View style={styles.date}>
              <Text style={styles.label}>Hasta</Text>
              <DateInput
                accessibilityLabel="Hasta compras"
                placeholder="AAAA-MM-DD"
                value={hastaCompra}
                onChangeText={v => { setHastaCompra(v); setLimiteCompras(20); }}
                style={styles.input}
                allowClear
              />
            </View>
          </View>
          <Text style={styles.total}>
            Costo total ({comprasFiltradas.length}): {formatCentavos(comprasFiltradas.reduce((sum, c) => sum + c.subtotalCostoCentavos, 0))}
          </Text>
          {comprasFiltradas.slice(0, limiteCompras).map(c => (
            <TouchableOpacity
              key={c.id}
              accessibilityRole="button"
              onPress={() => navigation.navigate('PedidoDetail', { id: c.pedidoId })}
            >
              <Card>
                <Text style={styles.label}>
                  {c.producto} · {c.cantidad} {c.unidad}
                </Text>
                <Text style={styles.meta}>
                  Costo unitario: {formatCentavos(c.precioUnitCostoCentavos)} · Subtotal: {formatCentavos(c.subtotalCostoCentavos)}
                </Text>
                <Text style={styles.meta}>
                  Fecha: {fechaInforme(c.fecha)} · Proveedor: {c.proveedor}
                </Text>
              </Card>
            </TouchableOpacity>
          ))}
          {comprasFiltradas.length > limiteCompras && (
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.verMasBtn}
              onPress={() => setLimiteCompras(l => l + 20)}
            >
              <Text style={styles.verMasText}>
                Ver más ({comprasFiltradas.length - limiteCompras} restantes)
              </Text>
            </TouchableOpacity>
          )}
          {!comprasFiltradas.length && <Text style={styles.meta}>No se encontraron compras registradas.</Text>}
        </>
      )}
    </ScrollView>
  );
}

function Ganancia({
  pedidos,
  desde,
  hasta,
  estado,
  clienteId,
  onOpenPedido,
}: {
  pedidos: PedidoCompleto[];
  desde: string;
  hasta: string;
  estado: FiltroEstadoGanancia;
  clienteId: string;
  onOpenPedido: (id: string) => void;
}) {
  try {
    const filtros = { estado, clienteId: clienteId || undefined };
    const filtrados = filtrarPedidosGanancia(pedidos, desde, hasta, filtros);
    const totales = gananciaPorPeriodo(pedidos, desde, hasta, filtros);
    const gananciaNeta = totales.venta - totales.costo;

    if (!totales.pedidos) {
      return (
        <View style={styles.emptyBlock}>
          <Text style={styles.meta}>{descripcionFiltroEstado[estado]}</Text>
          <Text style={styles.meta}>{vacioPorEstado[estado]}</Text>
        </View>
      );
    }

    return (
      <>
        <Card>
          <Text style={[styles.total, { color: gananciaNeta < 0 ? colors.danger : colors.primaryDark }]}>
            Ganancia bruta: {formatCentavos(gananciaNeta)}
          </Text>
          <Text style={styles.meta}>Venta {formatCentavos(totales.venta)} · Costo {formatCentavos(totales.costo)}</Text>
          <Text style={styles.meta}>Pedidos incluidos: {totales.pedidos}</Text>
          <Text style={styles.hint}>{descripcionFiltroEstado[estado]}</Text>
        </Card>

        {filtrados.map(pedido => {
          const gananciaPedido = pedido.total_centavos - pedido.total_costo_centavos;
          const badgeColor = colorEstado(pedido.estado);
          return (
            <TouchableOpacity
              key={pedido.id}
              accessibilityRole="button"
              onPress={() => onOpenPedido(pedido.id)}
            >
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={[styles.label, { flex: 1 }]} numberOfLines={1}>
                    {pedido.cliente.nombre}
                  </Text>
                  <View style={[styles.badge, { backgroundColor: badgeColor + '20' }]}>
                    <Text style={[styles.badgeText, { color: badgeColor }]}>{pedido.estado}</Text>
                  </View>
                </View>
                <Text style={styles.meta}>
                  {pedido.numero_pedido ? `#${pedido.numero_pedido} · ` : ''}
                  {fechaInforme(pedido.fecha)}
                </Text>
                <Text style={[styles.meta, { color: gananciaPedido < 0 ? colors.danger : colors.primaryDark, fontWeight: '600' }]}>
                  Ganancia: {formatCentavos(gananciaPedido)} · Venta {formatCentavos(pedido.total_centavos)} · Costo {formatCentavos(pedido.total_costo_centavos)}
                </Text>
              </Card>
            </TouchableOpacity>
          );
        })}
      </>
    );
  } catch (err) {
    return <FieldError message={err instanceof Error ? err.message : 'Fechas inválidas.'} />;
  }
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40, width: '100%', maxWidth: 850, alignSelf: 'center', gap: 12 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tab: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  activa: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  filterLabel: { color: colors.text, fontWeight: '600', marginBottom: -4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  chipText: { fontSize: 13, fontWeight: '600' },
  dates: { flexDirection: 'row', gap: 12 },
  date: { flex: 1, gap: 6 },
  label: { color: colors.text, fontWeight: '700' },
  input: { backgroundColor: colors.white, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 12 },
  resetLink: { color: colors.primary, fontWeight: '700', paddingVertical: 4 },
  total: { color: colors.primaryDark, fontSize: 20, fontWeight: '700', marginBottom: 4 },
  meta: { color: colors.subtext, marginTop: 4, lineHeight: 20 },
  hint: { color: colors.subtext, fontSize: 12, marginTop: 6 },
  emptyBlock: { gap: 2 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  verMasBtn: {
    marginTop: 4,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    alignItems: 'center',
  },
  verMasText: { fontSize: 14, fontWeight: '600', color: colors.primary },
});
