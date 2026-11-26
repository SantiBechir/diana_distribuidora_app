import { useSyncExternalStore } from 'react';
import { syncEngine } from '../offline/runtime';

export function useSyncState() {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getSnapshot, syncEngine.getSnapshot);
}
