import { supabase } from '../lib/supabase';
import { orderRow, hydrateOrder } from './orderRecord';
import { Json, PedidoCompleto } from '../types/database.types';
import { Change, Entity, RemoteGateway, Row } from './types';
import { esErrorDeConexion, mensajeErrorSincronizacion } from '../utils/syncError';

export class SyncRemoteError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

function remoteError(error: { message: string; code?: string }, status: number) {
  if (error.code === 'PGRST202') {
    return new SyncRemoteError('Falta aplicar la migración más reciente en Supabase.', false);
  }
  const retryable = status === 0 || status === 408 || status === 429 || status >= 500 || (!error.code && status < 400);
  const message = retryable && (status === 0 || esErrorDeConexion(error.message))
    ? mensajeErrorSincronizacion(error.message)
    : error.message;
  return new SyncRemoteError(message, retryable);
}

async function timed<T>(request: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await request(controller.signal);
  } catch (err: unknown) {
    if (err instanceof SyncRemoteError) throw err;
    const raw = err instanceof Error ? err.message : String(err ?? '');
    if (controller.signal.aborted || esErrorDeConexion(raw)) {
      throw new SyncRemoteError(mensajeErrorSincronizacion(controller.signal.aborted ? 'AbortError' : raw), true);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export class SupabaseSyncGateway implements RemoteGateway {
  async apply(change: Change) {
    if (change.entity === 'pagos_clientes') {
      const { error, status } = await timed(signal => supabase.rpc('apply_pago_cliente_change', {
        p_operation_id: change.operationId,
        p_cobro_id: change.recordId,
        p_action: change.action,
        p_payload: change.payload as Json,
      }).abortSignal(signal));
      if (error) throw remoteError(error, status);
      return;
    }
    if (change.entity === 'pagos_proveedores') {
      const { error, status } = await timed(signal => supabase.rpc('apply_pago_proveedor_change', {
        p_operation_id: change.operationId,
        p_pago_id: change.recordId,
        p_action: change.action,
        p_payload: change.payload as Json,
      }).abortSignal(signal));
      if (error) throw remoteError(error, status);
      return;
    }
    if (change.entity === 'pedidos') {
      const { error, status } = await timed(signal => supabase.rpc('apply_pedido_change', {
        p_operation_id: change.operationId,
        p_record_id: change.recordId,
        p_action: change.action,
        p_payload: change.payload as Json,
      }).abortSignal(signal));
      if (error) throw remoteError(error, status);
      return;
    }
    const { error, status } = await timed(signal => supabase.rpc('apply_demo_change', {
      p_operation_id: change.operationId,
      p_entity: change.entity,
      p_record_id: change.recordId,
      p_action: change.action,
      p_payload: change.payload as Json,
    }).abortSignal(signal));
    if (error) throw remoteError(error, status);
  }

  async list(entity: Entity): Promise<Row[]> {
    const pageSize = 500;
    if (entity === 'pagos_clientes') {
      const raw: { id: string; cobro_id: string; cliente_id: string; pedido_id: string; monto_centavos: number; fecha: string; created_at: string }[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error, status } = await timed(signal =>
          supabase.from('pagos_clientes').select('*').order('id').range(from, from + pageSize - 1).abortSignal(signal)
        );
        if (error) throw remoteError(error, status);
        raw.push(...data);
        if (data.length < pageSize) break;
      }
      const grupos = new Map<string, Row>();
      for (const item of raw) {
        const cobroId = item.cobro_id || item.id;
        const monto = Number(item.monto_centavos);
        const existing = grupos.get(cobroId);
        if (!existing) {
          grupos.set(cobroId, {
            id: cobroId,
            nombre: 'Cobro de cliente',
            cliente_id: item.cliente_id,
            fecha: item.fecha,
            monto_centavos: monto,
            pedidos: [item.pedido_id],
            reparto: { [item.pedido_id]: monto },
            created_at: item.created_at,
            updated_at: item.created_at,
          });
        } else {
          const reparto = { ...(existing.reparto as Record<string, number>), [item.pedido_id]: monto };
          const pedidos = [...(existing.pedidos as string[]), item.pedido_id];
          const created = item.created_at < existing.created_at ? item.created_at : existing.created_at;
          grupos.set(cobroId, {
            ...existing,
            monto_centavos: Number(existing.monto_centavos) + monto,
            pedidos,
            reparto,
            created_at: created,
            updated_at: created,
          });
        }
      }
      return [...grupos.values()];
    }

    if (entity === 'pagos_proveedores') {
      const rows: Row[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error, status } = await timed(signal =>
          supabase.from('pagos_proveedores').select('*').order('id').range(from, from + pageSize - 1).abortSignal(signal)
        );
        if (error) throw remoteError(error, status);
        rows.push(...data.map(item => ({
          ...item,
          nombre: 'Pago a proveedor',
          monto_centavos: Number(item.monto_centavos),
          updated_at: item.created_at,
        } as Row)));
        if (data.length < pageSize) return rows;
      }
    }

    const rows: Row[] = [];
    for (let from = 0; ; from += pageSize) {
      if (entity === 'pedidos') {
        const page = await timed(signal =>
          supabase.from('pedidos_demo').select('id, detalle').order('id').range(from, from + pageSize - 1).abortSignal(signal)
        );
        if (page.error?.code === 'PGRST205' || page.error?.code === '42P01') {
          const legacy = await timed(signal => supabase.from('pedidos').select(
            '*, cliente:clientes(*), pedido_lineas(*, producto:productos(*), proveedor:proveedores(*)), pagos_clientes(*)'
          ).order('id').range(from, from + pageSize - 1).abortSignal(signal));
          if (legacy.error) throw remoteError(legacy.error, legacy.status);
          for (const item of legacy.data) {
            const pedido = item as unknown as PedidoCompleto;
            pedido.pedido_lineas.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
            rows.push(orderRow(hydrateOrder(pedido)));
          }
          if (legacy.data.length < pageSize) return rows;
          continue;
        }
        if (page.error) throw remoteError(page.error, page.status);
        rows.push(...page.data.map(row => orderRow(hydrateOrder(row.detalle as unknown as PedidoCompleto))));
        if (page.data.length < pageSize) return rows;
        continue;
      }
      const { data, error, status } = await timed(signal =>
        supabase.from(entity).select('*').order('id').range(from, from + pageSize - 1).abortSignal(signal)
      );
      if (error) throw remoteError(error, status);
      rows.push(...(data as Row[]));
      if (data.length < pageSize) return rows;
    }
  }
}
