import { useSyncState } from '../hooks/useSyncState';
import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { pedidoService } from '../services';
import { PedidoCompleto } from '../types/database.types';
import { formatCentavos } from '../utils/money';
import { fechaLocal } from '../utils/pedido';
import { colors } from '../theme/colors';
import { Card } from '../components/Card';
import { QuickAccessCard } from '../components/QuickAccessCard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

export default function HomeScreen({ navigation }: Props) {
  const { revision } = useSyncState();
  const [pedidos, setPedidos] = useState<PedidoCompleto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const fetchPedidos = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await pedidoService.getAll();
      setPedidos(data.slice(0, 10));
    } catch (error: any) {
      setError(error?.message || 'No se pudieron cargar los pedidos.');
    } finally {
      setLoading(false);
    }
  }, [revision]);

  useFocusEffect(
    useCallback(() => {
      fetchPedidos();
    }, [fetchPedidos])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchPedidos();
    setRefreshing(false);
  };

  return (
    <View style={styles.container}>
      <FlatList
        ListHeaderComponent={
          <>
            <Text style={styles.sectionTitle}>Accesos rápidos</Text>
            <View style={styles.grid}>
              <QuickAccessCard
                title="Clientes"
                icon="👥"
                color={colors.primary}
                onPress={() => navigation.navigate('ClientsList')}
              />
              <QuickAccessCard
                title="Productos"
                icon="📦"
                color={colors.info}
                onPress={() => navigation.navigate('ProductosList')}
              />
            </View>
            <View style={styles.grid}>
              <QuickAccessCard
                title="Proveedores"
                icon="🚚"
                color={colors.warning}
                onPress={() => navigation.navigate('ProveedoresList')}
              />
              <QuickAccessCard
                title="Pagos"
                icon="💰"
                color="#8B5CF6"
                onPress={() => navigation.navigate('Pagos')}
              />
            </View>

            <View style={styles.grid}>
              <QuickAccessCard title="Pedidos" icon="📋" color={colors.primary} onPress={() => navigation.navigate('PedidosList')} />
              <QuickAccessCard title="Informes" icon="📊" color={colors.info} onPress={() => navigation.navigate('Informes')} />
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 24 }]}>Últimos pedidos</Text>
            {!!error && <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>{error}</Text>}
          </>
        }
        data={loading ? [] : pedidos}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => {
          const estadoColor =
            item.estado === 'Pagado'
              ? colors.primary
              : item.estado === 'Impago'
                ? colors.danger
                : item.estado === 'Pagado Parcialmente'
                  ? colors.warning
                  : colors.subtext;

          return (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Ver pedido de ${item.cliente.nombre}`}
              onPress={() => navigation.navigate('PedidoDetail', { id: item.id })}
            >
              <Card style={{ marginBottom: 10 }}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.clienteName}>{item.cliente?.nombre ?? 'Sin cliente'}</Text>
                    <Text style={styles.date}>
                      {item.numero_pedido ? `#${item.numero_pedido} · ` : ''}
                      {fechaLocal(new Date(item.fecha))}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.total}>{formatCentavos(item.total_centavos)}</Text>
                    <View style={[styles.badge, { backgroundColor: estadoColor + '20' }]}>
                      <Text style={[styles.badgeText, { color: estadoColor }]}>{item.estado}</Text>
                    </View>
                  </View>
                </View>
              </Card>
            </TouchableOpacity>
          );
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            {loading ? 'Cargando pedidos...' : 'No hay pedidos registrados.'}
          </Text>
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 80 }}
      />

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Nuevo pedido"
        style={styles.fab}
        onPress={() => navigation.navigate('NewPedido')}
        activeOpacity={0.9}
      >
        <Text style={styles.fabText}>＋</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  sectionTitle: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 12 },
  grid: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  clienteName: { fontSize: 16, fontWeight: '600', color: colors.text },
  date: { fontSize: 14, color: colors.subtext, marginTop: 2 },
  total: { fontSize: 16, fontWeight: '700', color: colors.text },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 4 },
  badgeText: { fontSize: 12, fontWeight: '600' },
  empty: { textAlign: 'center', marginTop: 20, color: colors.subtext },
  fab: {
    position: 'absolute', right: 16, bottom: 24, backgroundColor: colors.primary,
    width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center',
    elevation: 6, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
  },
  fabText: { color: colors.white, fontSize: 28, lineHeight: 28, fontWeight: '600' },
});
