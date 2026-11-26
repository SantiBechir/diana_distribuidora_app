import { supabase } from '../lib/supabase';
import { Json } from '../types/database.types';
import { Change, Entity, RemoteGateway, Row } from './types';

export class SyncRemoteError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

function remoteError(error: { message: string; code?: string }, status: number) {
  if (error.code === 'PGRST202') return new SyncRemoteError('Falta actualizar la sincronización en el servidor. Aplicá la migración de fase 3.', false);
  return new SyncRemoteError(error.message, status === 0 || status === 408 || status === 429 || status >= 500 ||
    (!error.code && status < 400));
}

async function timed<T>(request: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try { return await request(controller.signal); } finally { clearTimeout(timer); }
}

export class SupabaseSyncGateway implements RemoteGateway {
  async apply(change: Change) {
    const { error, status } = await timed(signal => supabase.rpc('apply_demo_change', {
      p_operation_id: change.operationId, p_entity: change.entity, p_record_id: change.recordId,
      p_action: change.action, p_payload: change.payload as Json,
    }).abortSignal(signal));
    if (error) throw remoteError(error, status);
  }

  async list(entity: Entity): Promise<Row[]> {
    const rows: Row[] = [];
    const pageSize = 500;
    for (let from = 0; ; from += pageSize) {
      const { data, error, status } = await timed(signal => supabase.from(entity).select('*').order('id').range(from, from + pageSize - 1)
        .abortSignal(signal));
      if (error) throw remoteError(error, status);
      rows.push(...data as Row[]);
      if (data.length < pageSize) return rows;
    }
  }
}
