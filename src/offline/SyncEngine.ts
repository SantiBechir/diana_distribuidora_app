import { LocalStore } from './LocalStore';
import { Change, RemoteGateway, entities } from './types';

export interface SyncSnapshot {
  ready: boolean;
  online: boolean | null;
  syncing: boolean;
  revision: number;
  queue: Change[];
  lastSyncedAt: string | null;
  error: string | null;
}

export class SyncEngine {
  private state: SyncSnapshot = { ready: false, online: null, syncing: false, revision: 0, queue: [], lastSyncedAt: null, error: null };
  private listeners = new Set<() => void>();
  private running?: Promise<void>;
  private rerun = false;

  constructor(readonly store: LocalStore, private remote: RemoteGateway, private clock = () => Date.now()) {
    store.subscribe(event => {
      if (event !== 'queue') this.publish({ revision: this.state.revision + 1 });
      void this.refreshQueue().catch(error => this.publish({ error: error.message }));
      if (event === 'local') void this.sync();
    });
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SyncSnapshot>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  private async refreshQueue() { this.publish({ queue: await this.store.queue() }); }

  async initialize() {
    await this.store.initialize();
    await this.refreshQueue();
    this.publish({ ready: true, lastSyncedAt: await this.store.getMeta('last_sync') });
  }

  setOnline(online: boolean) {
    const changed = this.state.online !== online;
    this.publish({ online });
    if (online && changed) void this.sync();
  }

  async retry(operationId?: string) {
    await this.store.retry(operationId);
    await this.refreshQueue();
    await this.sync();
  }

  sync(): Promise<void> {
    if (!this.state.ready || !this.state.online) return Promise.resolve();
    if (this.running) { this.rerun = true; return this.running; }
    this.publish({ syncing: true, error: null });
    this.running = this.run().catch(error => { this.publish({ error: error.message || 'No se pudo sincronizar.' }); })
      .finally(async () => {
        try { await this.refreshQueue(); } catch (error: any) { this.publish({ error: error.message }); }
        this.running = undefined;
        this.publish({ syncing: false });
      });
    return this.running;
  }

  private async run() {
    do {
      this.rerun = false;
      const queue = await this.store.queue();
      let serverAvailable = true;
      for (const change of queue) {
        if (!this.state.online) return;
        if (change.status === 'failed' || change.retryAt > this.clock()) continue;
        try {
          await this.remote.apply(change);
          await this.store.acknowledge(change);
        } catch (error: unknown) {
          const failure = error as { message?: string; retryable?: boolean };
          const permanent = failure.retryable === false;
          const message = failure.message || 'No se pudo enviar el cambio.';
          await this.store.fail(change, message, permanent, this.clock() + Math.min(60000, 1000 * 2 ** Math.min(change.attempts, 6)));
          this.publish({ error: message });
          if (!permanent) { serverAvailable = false; break; }
        }
      }
      if (!serverAvailable || !this.state.online) return;
      // Proteger escrituras concurrentes y operaciones confirmadas mientras se descarga.
      const barrier = await this.store.barrier();
      const snapshots = await Promise.all(entities.map(async entity => ({ entity, rows: await this.remote.list(entity) })));
      for (const { entity, rows } of snapshots) await this.store.merge(entity, rows, barrier);
      const stamp = new Date(this.clock()).toISOString();
      await this.store.setMeta('last_sync', stamp);
      this.publish({ lastSyncedAt: stamp });
    } while (this.rerun && this.state.online);
  }
}
