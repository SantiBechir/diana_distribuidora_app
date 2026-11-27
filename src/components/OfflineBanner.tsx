import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSyncState } from '../hooks/useSyncState';
import { syncEngine } from '../offline/runtime';
import { colors } from '../theme/colors';

/** Aviso discreto que solo se muestra cuando no hay conexión o falló la sincronización (CU1 FE2 / CU2 FE6 / RF7). */
export function OfflineBanner() {
  const state = useSyncState();
  const offline = state.online === false;
  const failed = !offline && Boolean(state.error);

  if (!offline && !failed) return null;

  return (
    <SafeAreaView edges={['top']} style={offline ? styles.offlineSafe : styles.errorSafe}>
      <View style={styles.bar}>
        <Text accessibilityRole="alert" style={offline ? styles.offlineText : styles.errorText}>
          {offline
            ? 'Sin conexión. Los datos se guardan localmente y se sincronizarán al restablecer la conexión.'
            : `Error de sincronización: ${state.error}`}
        </Text>
        {failed && (
          <TouchableOpacity accessibilityRole="button" onPress={() => void syncEngine.retry().catch(() => undefined)}>
            <Text style={styles.retry}>Reintentar</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  offlineSafe: { backgroundColor: '#FEF3C7' },
  errorSafe: { backgroundColor: '#FEE2E2' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8, gap: 12 },
  offlineText: { color: '#92400E', flex: 1, fontSize: 12, fontWeight: '600' },
  errorText: { color: colors.danger, flex: 1, fontSize: 12, fontWeight: '600' },
  retry: { color: colors.danger, fontWeight: '700', fontSize: 12 },
});
