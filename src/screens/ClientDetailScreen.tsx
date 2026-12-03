import { useSyncState } from '../hooks/useSyncState';
import { FieldError } from '../components/FieldError';
import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { Card } from '../components/Card';
import { Cliente, PedidoCompleto } from '../types/database.types';
import { clienteService } from '../services';
import { pedidoRepository } from '../repositories';
import { formatCentavos } from '../utils/money';
import { fechaLocal } from '../utils/pedido';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'ClientDetail'>;

export default function ClientDetailScreen({ route, navigation }: Props) {
  const { revision } = useSyncState();
  const [relatedError, setRelatedError] = useState('');
  const initialCliente = route.params.cliente;
  const [cliente, setCliente] = useState<Cliente>(initialCliente);
  const [pedidos, setPedidos] = useState<PedidoCompleto[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let active = true;
    setRelatedError('');
    setLoading(true);
    const load = async () => {
      try {
        const updated = await clienteService.getById(initialCliente.id);
        if (active && updated) { setCliente(updated); navigation.setOptions({ title: updated.nombre }); }
      } catch (error: any) { if (active) setRelatedError(error.message); }
      try {
        const rows = await pedidoRepository.getByCliente(initialCliente.id);
        if (active) setPedidos(rows);
      } catch (error: any) { if (active) setRelatedError(error.message || 'No se pudieron cargar los pedidos.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [initialCliente.id, navigation, revision]));

  const totalAdeudado = Math.max(0, cliente.saldo_centavos);

  return (
    <View style={styles.container}>
      <Card style={{ marginBottom: 12 }}>
        <Text style={styles.heading}>Información del Cliente</Text>
        <Text style={styles.label}>CUIL: <Text style={styles.value}>{cliente.cuil ?? 'No informado'}</Text></Text>
        <Text style={styles.label}>Email: <Text style={styles.value}>{cliente.mail ?? 'No informado'}</Text></Text>
        <Text style={styles.label}>Teléfono: <Text style={styles.value}>{cliente.telefono ?? 'No informado'}</Text></Text>
        <Text style={styles.label}>Dirección: <Text style={styles.value}>{cliente.direccion ?? 'No informada'}</Text></Text>

        {cliente.notas ? (
          <View style={styles.notasContainer}>
            <Text style={styles.label}>Notas:</Text>
            <Text style={styles.notasText}>{cliente.notas}</Text>
          </View>
        ) : null}

        <View style={styles.row}>
          <View style={[styles.pill, { backgroundColor: colors.primaryLight }]}>
            <Text style={[styles.pillText, { color: colors.primaryDark }]}>{cliente.tipo}</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: totalAdeudado > 0 ? '#FEE2E2' : '#DCFCE7' }]}>
            <Text style={[styles.pillText, { color: totalAdeudado > 0 ? colors.danger : colors.primaryDark }]}>
              {totalAdeudado > 0 ? `Deuda: ${formatCentavos(totalAdeudado)}` : 'Al día'}
            </Text>
          </View>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('EditClient', { cliente })}
            style={[styles.button, { backgroundColor: colors.primary }]}
            activeOpacity={0.8}
          >
            <Text style={styles.buttonText}>Modificar</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('PedidosList', { clienteId: cliente.id })}
            style={[styles.button, styles.secondaryButton]}
            activeOpacity={0.8}
          >
            <Text style={styles.secondaryButtonText}>Ver Pedidos</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('CuentaPagos', { tipo: 'cobro', titular: cliente.id, nombre: cliente.nombre, cuil: cliente.cuil })}
            style={[styles.button, styles.secondaryButton]}
            activeOpacity={0.8}
          >
            <Text style={styles.secondaryButtonText}>Ver Estado de Cuenta</Text>
          </TouchableOpacity>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>Pedidos recientes</Text>
      <FieldError message={relatedError} />
      <FlatList
        data={loading ? [] : pedidos}
        keyExtractor={(p) => p.id}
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
              onPress={() => navigation.navigate('PedidoDetail', { id: item.id })}
              activeOpacity={0.8}
            >
              <Card style={{ marginBottom: 8 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.itemTitle}>
                    {item.numero_pedido ? `#${item.numero_pedido} · ` : ''}
                    {fechaLocal(new Date(item.fecha))}
                  </Text>
                  <View style={[styles.pill, { backgroundColor: estadoColor + '20' }]}>
                    <Text style={[styles.pillText, { color: estadoColor }]}>{item.estado}</Text>
                  </View>
                </View>
                <Text style={styles.itemAmount}>
                  {formatCentavos(item.total_centavos)}
                </Text>
              </Card>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={{ textAlign: 'center', color: colors.subtext, marginTop: 12 }}>
            {loading ? 'Cargando pedidos...' : 'Este cliente no tiene pedidos registrados.'}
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
  notasContainer: { backgroundColor: '#F3F4F6', padding: 10, borderRadius: 8, marginTop: 6, marginBottom: 6 },
  notasText: { color: colors.text, fontStyle: 'italic', fontSize: 14 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  pill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  pillText: { fontWeight: '600', fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  button: { flexGrow: 1, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 14 },
  secondaryButton: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primary },
  secondaryButtonText: { color: colors.primaryDark, fontWeight: '700', fontSize: 14 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 10, marginTop: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  itemAmount: { marginTop: 6, fontSize: 16, fontWeight: '700', color: colors.primaryDark },
});
