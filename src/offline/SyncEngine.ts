import { LocalStore } from './LocalStore';
import { Change, RemoteGateway, entities } from './types';
import { esErrorDeConexion, mensajeErrorSincronizacion } from '../utils/syncError';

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
    this.running = this.run().catch(error => {
      const raw = error instanceof Error ? error.message : '';
      const message = raw
        ? (esErrorDeConexion(raw) ? mensajeErrorSincronizacion(raw) : raw)
        : 'No se pudo sincronizar.';
      this.publish({ error: message });
    })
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
      // Los catálogos se envían antes que pedidos y pagos.
      const financiero = (c: Change) => c.entity === 'pedidos' || c.entity === 'pagos_clientes' || c.entity === 'pagos_proveedores';
      const ordered = queue.sort((a, b) => Number(financiero(a)) - Number(financiero(b)));
      const bloqueadas = new Set<string>();
      for (const change of ordered) {
        if (!this.state.online) return;
        const cuentas: string[] =
          change.entity === 'pagos_clientes'
            ? [String(change.payload.cliente_id)]
            : change.entity === 'pagos_proveedores'
              ? [String(change.payload.proveedor_id)]
              : change.entity === 'pedidos'
                ? ((change.payload.cuentas as string[]) ?? [
                    String(change.payload.cliente_id),
                    ...(change.payload.lineas as { proveedor_id: string }[]).map(l => l.proveedor_id),
                  ])
                : [change.recordId];

        if (cuentas.some(id => bloqueadas.has(id)) || change.status === 'failed' || change.retryAt > this.clock()) {
          cuentas.forEach(id => bloqueadas.add(id));
          continue;
        }
        if (change.entity === 'pedidos') {
          const refs = new Set([
            change.payload.cliente_id,
            ...(change.payload.lineas as { producto_id: string; proveedor_id: string }[]).flatMap(line => [line.producto_id, line.proveedor_id]),
          ]);
          if ((await this.store.queue()).some(other => !financiero(other) && refs.has(other.recordId))) {
            cuentas.forEach(id => bloqueadas.add(id));
            continue;
          }
        }
        if (change.entity === 'pagos_clientes') {
          const refs = new Set([change.payload.cliente_id, ...((change.payload.pedidos as string[]) ?? [])]);
          if ((await this.store.queue()).some(other => other.operationId !== change.operationId && refs.has(other.recordId))) {
            cuentas.forEach(id => bloqueadas.add(id));
            continue;
          }
        }
        if (change.entity === 'pagos_proveedores') {
          const provId = String(change.payload.proveedor_id);
          if ((await this.store.queue()).some(other => other.entity === 'proveedores' && other.recordId === provId)) {
            cuentas.forEach(id => bloqueadas.add(id));
            continue;
          }
        }
        try {
          await this.remote.apply(change);
          await this.store.acknowledge(change);
        } catch (error: unknown) {
          cuentas.forEach(id => bloqueadas.add(id));
          const failure = error as { message?: string; retryable?: boolean };
          const permanent = failure.retryable === false;
          const raw = failure.message || '';
          const message = raw
            ? (esErrorDeConexion(raw) ? mensajeErrorSincronizacion(raw) : raw)
            : 'No se pudo enviar el cambio.';
          await this.store.fail(change, message, permanent, this.clock() + Math.min(60000, 1000 * 2 ** Math.min(change.attempts, 6)));
          this.publish({ error: message });
          if (!permanent) { serverAvailable = false; break; }
        }
      }
      if (!serverAvailable || !this.state.online) return;
      const barrier = await this.store.barrier();
      const snapshots = await Promise.all(entities.map(async entity => ({ entity, rows: await this.remote.list(entity) })));
      await this.store.mergeAll(snapshots, barrier);
      const stamp = new Date(this.clock()).toISOString();
      await this.store.setMeta('last_sync', stamp);
      this.publish({ lastSyncedAt: stamp });
    } while (this.rerun && this.state.online);
  }
}
