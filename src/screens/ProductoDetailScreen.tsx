import { useSyncState } from '../hooks/useSyncState';
import { FieldError } from '../components/FieldError';
import { confirmAction } from '../utils/confirmAction';
import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { Card } from '../components/Card';
import { Producto } from '../types/database.types';
import { productoService } from '../services';
import { formatCentavos } from '../utils/money';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'ProductoDetail'>;

export default function ProductoDetailScreen({ route, navigation }: Props) {
  const { revision } = useSyncState();
  const [actionError, setActionError] = useState('');
  const initialProducto = route.params.producto;
  const [producto, setProducto] = useState<Producto>(initialProducto);
  const [loadingAction, setLoadingAction] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      const load = async () => {
        try {
          const updated = await productoService.getById(initialProducto.id);
          if (isMounted && updated) {
            setProducto(updated);
            navigation.setOptions({ title: updated.nombre });
          }
        } catch (err: any) {
          if (isMounted) setActionError(err?.message || 'No se pudo cargar el producto.');
        }
      };
      void load();
      return () => { isMounted = false; };
    }, [initialProducto.id, navigation, revision])
  );

  const onDarDeBaja = async () => {
    if (!await confirmAction(
      'Dar de baja producto',
      `¿Deseas dar de baja "${producto.nombre}"? No aparecerá para nuevos pedidos.`,
      'Dar de baja'
    )) return;
    try {
      setActionError('');
      setLoadingAction(true);
      await productoService.darDeBaja(producto.id);
      navigation.goBack();
    } catch (error: any) {
      setActionError(error.message || 'No se pudo dar de baja el producto.');
    } finally {
      setLoadingAction(false);
    }
  };

  const gananciaCentavos = producto.precio_venta_centavos - producto.precio_costo_centavos;

  return (
    <ScrollView style={styles.container}>
      <FieldError message={actionError} />
      <Card>
        <View style={styles.header}>
          <Text style={styles.title}>{producto.nombre}</Text>
          <View style={[styles.badge, { backgroundColor: colors.primaryLight }]}>
            <Text style={styles.badgeText}>{producto.unidad}</Text>
          </View>
        </View>

        {producto.descripcion ? (
          <View style={styles.descBox}>
            <Text style={styles.descLabel}>Descripción:</Text>
            <Text style={styles.descText}>{producto.descripcion}</Text>
          </View>
        ) : null}

        <View style={styles.infoRow}>
          <Text style={styles.label}>Precio costo:</Text>
          <Text style={styles.value}>{formatCentavos(producto.precio_costo_centavos)}</Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={styles.label}>Precio venta:</Text>
          <Text style={[styles.value, { color: colors.primaryDark, fontSize: 18 }]}>
            {formatCentavos(producto.precio_venta_centavos)}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={styles.label}>Ganancia por unidad:</Text>
          <Text style={[styles.value, { color: gananciaCentavos >= 0 ? colors.primary : colors.danger }]}>
            {formatCentavos(gananciaCentavos)}
          </Text>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('EditProducto', { producto })}
            style={[styles.button, { backgroundColor: colors.primary }]}
            activeOpacity={0.8}
          >
            <Text style={styles.buttonText}>Modificar</Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => void onDarDeBaja()}
            disabled={loadingAction}
            style={[styles.button, { backgroundColor: colors.danger, opacity: loadingAction ? 0.6 : 1 }]}
            activeOpacity={0.8}
          >
            <Text style={styles.buttonText}>Dar de baja</Text>
          </TouchableOpacity>
        </View>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, flex: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginLeft: 8 },
  badgeText: { color: colors.primaryDark, fontWeight: '600', fontSize: 13 },
  descBox: { backgroundColor: '#F3F4F6', padding: 12, borderRadius: 8, marginBottom: 14 },
  descLabel: { fontSize: 12, fontWeight: '600', color: colors.subtext, marginBottom: 2 },
  descText: { fontSize: 14, color: colors.text },
  infoRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  label: { fontSize: 15, color: colors.subtext },
  value: { fontSize: 17, fontWeight: '600', color: colors.text },
  actions: { flexDirection: 'row', gap: 12, marginTop: 24 },
  button: { flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 15 },
});
