import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import { startOfflineRuntime } from './src/offline/runtime';
import { OfflineBanner } from './src/components/OfflineBanner';
import { colors } from './src/theme/colors';

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    setError('');
    startOfflineRuntime().then(cleanup => {
      if (!active) { cleanup(); return; }
      stop = cleanup;
      setReady(true);
    }).catch(err => { if (active) setError(err.message || 'No se pudo abrir la base local.'); });
    return () => { active = false; stop?.(); };
  }, [attempt]);

  return <SafeAreaProvider>
    {ready ? <View style={{ flex: 1 }}><OfflineBanner /><RootNavigator /></View> : <View style={styles.loading}>
      {error ? <><Text accessibilityRole="alert" style={styles.error}>{error}</Text>
        <TouchableOpacity onPress={() => setAttempt(value => value + 1)}><Text style={styles.retry}>Reintentar apertura</Text></TouchableOpacity></>
        : <><ActivityIndicator color={colors.primary} /><Text style={styles.text}>Abriendo los datos del dispositivo…</Text></>}
    </View>}
  </SafeAreaProvider>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg },
  text: { marginTop: 16, color: colors.subtext },
  error: { color: colors.danger, textAlign: 'center' },
  retry: { color: colors.primary, padding: 16, fontWeight: '700' },
});
