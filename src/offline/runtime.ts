import * as Crypto from 'expo-crypto';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { LocalStore } from './LocalStore';
import { SyncEngine } from './SyncEngine';
import { SupabaseSyncGateway } from './SupabaseSyncGateway';
import { openLocalDatabase } from './database';
import { Entity } from './types';

export const localStore = new LocalStore(openLocalDatabase, () => Crypto.randomUUID());
export const syncEngine = new SyncEngine(localStore, new SupabaseSyncGateway());

/** No espera a internet para abrir las pantallas: primero inicializa SQLite. */
export async function startOfflineRuntime() {
  await syncEngine.initialize();
  let active = true;
  const update = (state: Network.NetworkState) => {
    if (active) syncEngine.setOnline(state.isInternetReachable ?? state.isConnected ?? false);
  };
  const check = () => { void Network.getNetworkStateAsync().then(update).catch(() => { if (active) syncEngine.setOnline(false); }); };
  const network = Network.addNetworkStateListener(update);
  const app = AppState.addEventListener('change', state => { if (state === 'active') { check(); void syncEngine.sync(); } });
  const timer = setInterval(() => { if (AppState.currentState === 'active') { check(); void syncEngine.sync(); } }, 15000);
  check();
  return () => { active = false; network.remove(); app.remove(); clearInterval(timer); };
}

/** Puente para las fases posteriores: no enviar un pedido antes que sus referencias. */
export async function requireSyncedRecords(records: { entity: Entity; id: string }[]) {
  if (!syncEngine.getSnapshot().online) throw new Error('Los pedidos todavía requieren conexión. Clientes, productos y proveedores sí se guardan sin internet.');
  await syncEngine.sync();
  const queue = await localStore.queue();
  if (queue.some(change => records.some(record => change.entity === record.entity && change.recordId === record.id))) {
    throw new Error('El cliente, producto o proveedor tiene cambios pendientes. Sincronizalos antes de guardar el pedido.');
  }
}
