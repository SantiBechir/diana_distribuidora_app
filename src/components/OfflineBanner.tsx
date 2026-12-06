import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSyncState } from '../hooks/useSyncState';
import { syncEngine } from '../offline/runtime';
import { formatearErrorSincronizacion } from '../utils/syncError';
import { colors } from '../theme/colors';

/** Aviso discreto cuando no hay conexión o falló la sincronización (CU1 FE2 / CU2 FE6 / RF7). */
export function OfflineBanner() {
  const state = useSyncState();
  const offline = state.online === false;
  const failed = !offline && Boolean(state.error);

  if (!offline && !failed) return null;

  const info = failed ? formatearErrorSincronizacion(state.error) : null;
  const esAvisoConexion = offline || Boolean(info?.esConexion);
  const pendientes = state.queue.length;
  const sufijoPendientes =
    pendientes > 0
      ? ` (${pendientes} ${pendientes === 1 ? 'cambio pendiente' : 'cambios pendientes'})`
      : '';

  const titulo = offline ? 'Modo sin conexión' : info!.titulo;
  const detalle = offline
    ? `Los cambios se guardan localmente y se sincronizarán al reconectar.${sufijoPendientes}`
    : `${info!.detalle}${sufijoPendientes}`;

  return (
    <SafeAreaView edges={['top']} style={esAvisoConexion ? styles.warnSafe : styles.errorSafe}>
      <View style={styles.bar}>
        <View style={[styles.dot, esAvisoConexion ? styles.warnDot : styles.errorDot]} />
        <View style={styles.textWrap} accessible accessibilityRole="alert">
          <Text style={esAvisoConexion ? styles.warnTitle : styles.errorTitle}>{titulo}</Text>
          <Text style={esAvisoConexion ? styles.warnDetail : styles.errorDetail}>{detalle}</Text>
        </View>
        {failed && (
          <TouchableOpacity
            accessibilityRole="button"
            disabled={state.syncing}
            onPress={() => void syncEngine.retry().catch(() => undefined)}
            style={[
              styles.retryBtn,
              esAvisoConexion ? styles.warnRetryBtn : styles.errorRetryBtn,
              state.syncing && { opacity: 0.6 },
            ]}
          >
            <Text style={esAvisoConexion ? styles.warnRetryText : styles.errorRetryText}>
              {state.syncing ? 'Reintentando…' : 'Reintentar'}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  warnSafe: {
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#FDE68A',
  },
  errorSafe: {
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
    width: '100%',
    maxWidth: 850,
    alignSelf: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  warnDot: { backgroundColor: '#D97706' },
  errorDot: { backgroundColor: colors.danger },
  textWrap: { flex: 1, gap: 2 },
  warnTitle: { color: '#78350F', fontSize: 13, fontWeight: '700' },
  warnDetail: { color: '#92400E', fontSize: 12, lineHeight: 16 },
  errorTitle: { color: '#9F1239', fontSize: 13, fontWeight: '700' },
  errorDetail: { color: colors.danger, fontSize: 12, lineHeight: 16 },
  retryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  warnRetryBtn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#D97706',
  },
  errorRetryBtn: {
    backgroundColor: colors.white,
    borderColor: colors.danger,
  },
  warnRetryText: { color: '#92400E', fontWeight: '700', fontSize: 12 },
  errorRetryText: { color: colors.danger, fontWeight: '700', fontSize: 12 },
});
