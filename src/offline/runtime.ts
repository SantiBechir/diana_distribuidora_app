import * as Crypto from 'expo-crypto';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { LocalStore } from './LocalStore';
import { SyncEngine } from './SyncEngine';
import { SupabaseSyncGateway } from './SupabaseSyncGateway';
import { openLocalDatabase } from './database';

export const localStore = new LocalStore(openLocalDatabase, () => Crypto.randomUUID());
export const syncEngine = new SyncEngine(localStore, new SupabaseSyncGateway());

/** Abre SQLite local y sincroniza al iniciar, al volver a primer plano o al recuperar conexión (RF7). */
export async function startOfflineRuntime() {
  await syncEngine.initialize();
  let active = true;
  const update = (state: Network.NetworkState) => {
    if (active) syncEngine.setOnline(state.isInternetReachable ?? state.isConnected ?? false);
  };
  const check = () => {
    void Network.getNetworkStateAsync().then(update).catch(() => { if (active) syncEngine.setOnline(false); });
  };
  const network = Network.addNetworkStateListener(update);
  const app = AppState.addEventListener('change', state => {
    if (state === 'active') { check(); void syncEngine.sync(); }
  });
  check();
  return () => { active = false; network.remove(); app.remove(); };
}
