import React, { useState } from 'react';
import { FlatList, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSyncState } from '../hooks/useSyncState';
import { syncEngine } from '../offline/runtime';
import { Entity } from '../offline/types';
import { colors } from '../theme/colors';

const names: Record<Entity, string> = { clientes: 'Cliente', productos: 'Producto', proveedores: 'Proveedor' };
const actions = { create: 'Alta', update: 'Edición', delete: 'Eliminación' };

export function RecordSyncBadge({ entity, id }: { entity: Entity; id: string }) {
  const state = useSyncState();
  const item = state.queue.find(change => change.entity === entity && change.recordId === id);
  if (!item) return null;
  return <Text style={[styles.badge, { color: item.status === 'failed' ? colors.danger : colors.primaryDark }]}>
    {item.status === 'failed' ? 'Error al sincronizar' : 'Pendiente de sincronizar'}
  </Text>;
}

export function SyncStatus() {
  const state = useSyncState();
  const [visible, setVisible] = useState(false);
  const failed = state.queue.filter(change => change.status === 'failed').length;
  const pending = state.queue.length - failed;
  const title = state.online === false ? 'Sin conexión' : state.syncing ? 'Sincronizando…'
    : state.online === null ? 'Comprobando conexión…' : state.error ? 'No se pudo sincronizar'
    : state.lastSyncedAt && !state.queue.length ? 'Sincronizado' : 'Datos en este dispositivo';
  const sync = () => { void syncEngine.retry().catch(() => undefined); };
  return <SafeAreaView edges={['top']} style={styles.safe}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver estado de sincronización" style={styles.bar} onPress={() => setVisible(true)}>
      <Text style={styles.summary}>{title}{pending ? ` · ${pending} pendiente${pending === 1 ? '' : 's'}` : ''}{failed ? ` · ${failed} con error` : ''}</Text>
      <Text style={styles.link}>Ver cambios</Text>
    </TouchableOpacity>
    <Modal visible={visible} animationType="slide" onRequestClose={() => setVisible(false)}>
      <SafeAreaView style={styles.modal}>
        <Text style={styles.title}>Sincronización</Text>
        <Text style={styles.text}>Clientes, productos y proveedores se guardan primero en este dispositivo.</Text>
        <Text style={styles.text}>{state.online === false ? 'No hay conexión. Tus cambios quedan guardados para enviarlos después.'
          : state.syncing ? 'Enviando cambios y actualizando los datos locales…' : `${pending} pendientes · ${failed} con error`}</Text>
        {!!state.error && <Text accessibilityRole="alert" style={styles.error}>{state.error}</Text>}
        {!state.lastSyncedAt && <Text style={styles.text}>Todavía no se completó la primera descarga. Si tenés datos en Supabase, conectate para traerlos.</Text>}
        {!!state.lastSyncedAt && <Text style={styles.text}>Última descarga: {new Date(state.lastSyncedAt).toLocaleString('es-AR')}</Text>}
        <TouchableOpacity accessibilityRole="button" disabled={state.syncing || !state.online} onPress={sync}
          style={[styles.button, { opacity: state.syncing || !state.online ? 0.5 : 1 }]}>
          <Text style={styles.buttonText}>{state.syncing ? 'Sincronizando…' : 'Sincronizar y reintentar'}</Text>
        </TouchableOpacity>
        <FlatList data={state.queue} keyExtractor={change => change.operationId} contentContainerStyle={{ paddingVertical: 12 }}
          ListEmptyComponent={<Text style={styles.text}>No hay cambios pendientes.</Text>}
          renderItem={({ item }) => <View style={styles.item}>
            <Text style={styles.itemTitle}>{names[item.entity]} · {item.label}</Text>
            <Text style={styles.text}>{actions[item.action]} · {item.status === 'failed' ? 'Falló' : 'Pendiente'} · Intentos: {item.attempts}</Text>
            {!!item.error && <Text style={styles.error}>{item.error}</Text>}
            {item.status === 'failed' && <Text style={styles.text}>Podés corregir el registro desde su módulo y volver a intentar.</Text>}
          </View>} />
        <TouchableOpacity accessibilityRole="button" onPress={() => setVisible(false)} style={styles.button}><Text style={styles.buttonText}>Cerrar</Text></TouchableOpacity>
      </SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { backgroundColor: '#E8F5E9' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  summary: { color: colors.primaryDark, flex: 1, fontSize: 12 },
  link: { color: colors.primaryDark, fontWeight: '700', fontSize: 12 },
  badge: { fontSize: 12, fontWeight: '600', marginTop: 6 },
  modal: { flex: 1, backgroundColor: colors.bg, padding: 20 },
  title: { color: colors.text, fontSize: 25, fontWeight: '700', marginBottom: 12 },
  text: { color: colors.subtext, marginVertical: 5, lineHeight: 21 },
  error: { color: colors.danger, lineHeight: 21, marginVertical: 5 },
  item: { backgroundColor: colors.white, padding: 12, marginBottom: 10, borderRadius: 10 },
  itemTitle: { color: colors.text, fontWeight: '700' },
  button: { padding: 14, backgroundColor: colors.primary, borderRadius: 10, alignItems: 'center', marginVertical: 8 },
  buttonText: { color: colors.white, fontWeight: '700' },
});
