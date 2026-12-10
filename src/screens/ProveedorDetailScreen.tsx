import { useSyncState } from '../hooks/useSyncState';
import { FieldError } from '../components/FieldError';
import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { Card } from '../components/Card';
import { Proveedor, PagoProveedor } from '../types/database.types';
import { proveedorService } from '../services';
import { pagoService } from '../services/pagoService';
import { formatCentavos } from '../utils/money';
import { fechaLocal } from '../utils/pedido';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'ProveedorDetail'>;

export default function ProveedorDetailScreen({ route, navigation }: Props) {
  const { revision } = useSyncState();
  const [relatedError, setRelatedError] = useState('');
  const initialProveedor = route.params.proveedor;
  const [proveedor, setProveedor] = useState<Proveedor>(initialProveedor);
  const [pagos, setPagos] = useState<PagoProveedor[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let active = true;
    setRelatedError('');
    setLoading(true);
    const load = async () => {
      try {
        const updated = await proveedorService.getById(initialProveedor.id);
        if (active && updated) { setProveedor(updated); navigation.setOptions({ title: updated.nombre }); }
      } catch (error: any) { if (active) setRelatedError(error.message); }
      try {
        const rows = (await pagoService.cuentas()).pagosDeProveedor(initialProveedor.id).map(m => ({
          id: m.id,
          proveedor_id: m.proveedor_id,
          monto_centavos: m.monto_centavos,
          monto: m.monto_centavos / 100,
          fecha: m.fecha,
          created_at: m.created_at,
        }));
        if (active) setPagos(rows);
      } catch (error: any) { if (active) setRelatedError(error.message || 'No se pudieron cargar los pagos.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [initialProveedor.id, navigation, revision]));

  return (
    <View style={styles.container}>
      <Card style={{ marginBottom: 12 }}>
        <Text style={styles.heading}>Información del Proveedor</Text>
        <Text style={styles.label}>
          Dirección: <Text style={styles.value}>{proveedor.direccion ?? 'No informada'}</Text>
        </Text>

        <View
          style={[
            styles.pill,
            {
              backgroundColor: proveedor.saldo_centavos > 0 ? '#FEE2E2' : '#DCFCE7',
              alignSelf: 'flex-start',
              marginTop: 12,
            },
          ]}
        >
          <Text
            style={[
              styles.pillText,
              { color: proveedor.saldo_centavos > 0 ? colors.danger : colors.primaryDark },
            ]}
          >
            {proveedor.saldo_centavos > 0 ? `Deuda: ${formatCentavos(proveedor.saldo_centavos)}` : 'Al día'}
          </Text>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('EditProveedor', { proveedor })}
            style={[styles.button, { backgroundColor: colors.primary }]}
            activeOpacity={0.8}
          >
            <Text style={styles.buttonText}>Modificar</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('CuentaPagos', { tipo: 'proveedor', titular: proveedor.id, nombre: proveedor.nombre })}
            style={[styles.button, styles.secondaryButton]}
            activeOpacity={0.8}
          >
            <Text style={styles.secondaryButtonText}>Ver cuenta y pagos</Text>
          </TouchableOpacity>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>Pagos registrados</Text>
      <FieldError message={relatedError} />
      <FlatList
        data={loading ? [] : pagos}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => (
          <Card style={{ marginBottom: 8 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.itemTitle}>
                {fechaLocal(new Date(item.fecha))}
              </Text>
              <Text style={styles.itemAmount}>
                {formatCentavos(item.monto_centavos)}
              </Text>
            </View>
          </Card>
        )}
        ListEmptyComponent={
          <Text style={{ textAlign: 'center', color: colors.subtext, marginTop: 12 }}>
            {loading ? 'Cargando pagos...' : 'Este proveedor no tiene pagos registrados.'}
          </Text>
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  heading: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 10 },
  label: { color: colors.subtext, marginBottom: 5, fontSize: 14 },
  value: { color: colors.text, fontWeight: '600' },
  pill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  pillText: { fontWeight: '600', fontSize: 13 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  button: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 15 },
  secondaryButton: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primary },
  secondaryButtonText: { color: colors.primaryDark, fontWeight: '700', fontSize: 15 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 10, marginTop: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  itemAmount: { fontSize: 16, fontWeight: '700', color: colors.primaryDark },
});
