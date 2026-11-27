import { Cliente } from '../types/database.types';

export function clientesVisibles(clientes: Cliente[], query: string) {
  if (query.trim()) return clientes.filter(cliente => matchesCliente(cliente, query));
  return [...clientes].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id)).slice(0, 10);
}

/** Compara CUIL con o sin guiones/espacios, sin interpretar nombres como números. */
export function matchesCliente(cliente: Pick<Cliente, 'nombre' | 'cuil'>, query: string): boolean {
  const text = query.trim().toLocaleLowerCase('es-AR');
  if (!text) return true;
  if (cliente.nombre.toLocaleLowerCase('es-AR').includes(text)) return true;
  if (!/^[\d\s-]+$/.test(text)) return false;
  const digits = text.replace(/[\s-]/g, '');
  return digits.length > 0 && Boolean(cliente.cuil?.replace(/[\s-]/g, '').includes(digits));
}
