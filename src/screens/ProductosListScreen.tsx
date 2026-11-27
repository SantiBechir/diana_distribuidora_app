import { useSyncState } from '../hooks/useSyncState';
import { FieldError } from '../components/FieldError';
import React, { useMemo, useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { productoService } from '../services';
import { Producto } from '../types/database.types';
import { colors } from '../theme/colors';
import { SearchBar } from '../components/SearchBar';
import { Card } from '../components/Card';
import { formatCentavos } from '../utils/money';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'ProductosList'>;

export default function ProductosListScreen({ navigation }: Props) {
  const [products, setProducts] = useState<Producto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [q, setQ] = useState('');
  const { revision } = useSyncState();
  const [loadError, setLoadError] = useState('');

  const fetchProducts = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError('');
      const data = await productoService.getAll(false);
      setProducts(data);
    } catch (error: any) {
      setLoadError(error?.message || 'No se pudieron leer los datos locales.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchProducts();
    }, [fetchProducts, revision])
  );

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return products;
    return products.filter(p => p.nombre.toLowerCase().includes(s));
  }, [q, products]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchProducts();
    setRefreshing(false);
  };

  const renderItem = ({ item }: { item: Producto }) => (
    <TouchableOpacity
      onPress={() => navigation.navigate('ProductoDetail', { producto: item })}
      activeOpacity={0.8}
      style={{ marginBottom: 12 }}
    >
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.name}>{item.nombre}</Text>
          <View style={[styles.badge, { backgroundColor: colors.primaryLight }]}>
            <Text style={styles.badgeText}>{item.unidad}</Text>
          </View>
        </View>

        {item.descripcion ? (
          <Text style={styles.desc} numberOfLines={1}>{item.descripcion}</Text>
        ) : null}

        <View style={[styles.rowBetween, { marginTop: 8 }]}>
          <Text style={styles.sub}>
            Costo: {formatCentavos(item.precio_costo_centavos)}
          </Text>
          <Text style={styles.price}>
            {formatCentavos(item.precio_venta_centavos)}
          </Text>
        </View>
      </Card>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Productos</Text>
      <SearchBar value={q} onChangeText={setQ} placeholder="Buscar producto..." />
      <FieldError message={loadError} />
      <FlatList
        contentContainerStyle={{ paddingVertical: 12 }}
        data={loading ? [] : filtered}
        keyExtractor={(it) => it.id}
        renderItem={renderItem}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            {loading ? 'Cargando productos...' : 'No se encontraron productos.'}
          </Text>
        }
        showsVerticalScrollIndicator={false}
      />

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Agregar nuevo producto"
        style={styles.fab}
        onPress={() => navigation.navigate('NewProducto')}
        activeOpacity={0.8}
      >
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginBottom: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 17, fontWeight: '600', color: colors.text, flex: 1 },
  desc: { fontSize: 13, color: colors.subtext, marginTop: 3 },
  sub: { color: colors.subtext, fontSize: 13 },
  price: { fontSize: 17, fontWeight: '700', color: colors.primaryDark },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: colors.primaryDark, fontWeight: '600', fontSize: 12 },
  empty: { textAlign: 'center', marginTop: 40, color: colors.subtext },
  fab: {
    position: 'absolute', bottom: 24, right: 24, width: 60, height: 60, borderRadius: 30,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  fabText: { fontSize: 32, color: colors.white, fontWeight: '300', marginTop: -2 },
});
