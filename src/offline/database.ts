import * as SQLite from 'expo-sqlite';
import { SqlConnection } from './types';

let opening: Promise<SqlConnection> | undefined;
export function openLocalDatabase(): Promise<SqlConnection> {
  if (!opening) {
    // Separar cachés de proyectos distintos; nunca guardar la clave en el nombre.
    const project = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'demo').replace(/[^a-zA-Z0-9]/g, '_');
    opening = SQLite.openDatabaseAsync(`diana_${project}.db`).then(db => ({
      exec: sql => db.execAsync(sql),
      run: (sql, ...params) => db.runAsync(sql, ...params),
      first: (sql, ...params) => db.getFirstAsync(sql, ...params),
      all: (sql, ...params) => db.getAllAsync(sql, ...params),
    } satisfies SqlConnection)).catch(error => { opening = undefined; throw error; });
  }
  return opening;
}
