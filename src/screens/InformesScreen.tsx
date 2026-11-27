import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { Card } from '../components/Card';
import { FieldError } from '../components/FieldError';
import { SearchBar } from '../components/SearchBar';
import { useSyncState } from '../hooks/useSyncState';
import { cargarInformes } from '../services/informeService';
import { colors } from '../theme/colors';
import { fechaInforme, gananciaPorPeriodo } from '../utils/informes';
import { formatCentavos } from '../utils/money';

type Props = NativeStackScreenProps<RootStackParamList, 'Informes'>;
const secciones = ['Ganancia', 'Pedidos impagos', 'Deuda por proveedor', 'Compras'] as const;

export default function InformesScreen({ navigation }: Props) {
  const { revision } = useSyncState();
  const [seccion, setSeccion] = useState<typeof secciones[number]>('Ganancia');
  const [hasta, setHasta] = useState(() => fechaInforme(new Date()));
  const [desde, setDesde] = useState(() => hasta.slice(0, 8) + '01');
  const [filtroCompra, setFiltroCompra] = useState('');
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
    if (!q) return informes.compras;
    return informes.compras.filter(
      c =>
        c.producto.toLocaleLowerCase('es-AR').includes(q) ||
        c.proveedor.toLocaleLowerCase('es-AR').includes(q) ||
        fechaInforme(c.fecha).includes(q)
    );
  }, [informes, filtroCompra]);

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
          <View style={styles.dates}>
            <View style={styles.date}>
              <Text style={styles.label}>Desde</Text>
              <TextInput
                accessibilityLabel="Desde"
                placeholder="AAAA-MM-DD"
                value={desde}
                onChangeText={setDesde}
                style={styles.input}
                maxLength={10}
              />
            </View>
            <View style={styles.date}>
              <Text style={styles.label}>Hasta</Text>
              <TextInput
                accessibilityLabel="Hasta"
                placeholder="AAAA-MM-DD"
                value={hasta}
                onChangeText={setHasta}
                style={styles.input}
                maxLength={10}
              />
            </View>
          </View>
          <Ganancia pedidos={informes.vigentes} desde={desde} hasta={hasta} />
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
                  {fechaInforme(pedido.fecha).split('-').reverse().join('/')} · {pedido.estado}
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
          <SearchBar value={filtroCompra} onChangeText={setFiltroCompra} placeholder="Buscar por producto o proveedor..." />
          <Text style={styles.total}>
            Costo total: {formatCentavos(comprasFiltradas.reduce((sum, c) => sum + c.subtotalCostoCentavos, 0))}
          </Text>
          {comprasFiltradas.map(c => (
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
                  Fecha: {fechaInforme(c.fecha).split('-').reverse().join('/')} · Proveedor: {c.proveedor}
                </Text>
              </Card>
            </TouchableOpacity>
          ))}
          {!comprasFiltradas.length && <Text style={styles.meta}>No se encontraron compras registradas.</Text>}
        </>
      )}
    </ScrollView>
  );
}

function Ganancia({ pedidos, desde, hasta }: { pedidos: Awaited<ReturnType<typeof cargarInformes>>['vigentes']; desde: string; hasta: string }) {
  try {
    const totales = gananciaPorPeriodo(pedidos, desde, hasta);
    if (!totales.pedidos) return <Text style={styles.meta}>No hay pedidos vigentes en este período.</Text>;
    return (
      <Card>
        <Text style={styles.total}>Ganancia bruta: {formatCentavos(totales.venta - totales.costo)}</Text>
        <Text style={styles.meta}>Venta {formatCentavos(totales.venta)} · Costo {formatCentavos(totales.costo)}</Text>
        <Text style={styles.meta}>Pedidos del período: {totales.pedidos}</Text>
      </Card>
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
  dates: { flexDirection: 'row', gap: 12 },
  date: { flex: 1, gap: 6 },
  label: { color: colors.text, fontWeight: '700' },
  input: { backgroundColor: colors.white, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 12 },
  total: { color: colors.primaryDark, fontSize: 20, fontWeight: '700', marginBottom: 4 },
  meta: { color: colors.subtext, marginTop: 4, lineHeight: 20 },
});
