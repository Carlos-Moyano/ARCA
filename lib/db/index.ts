import { mkdirSync } from 'node:fs';
import { drizzle as drizzlePg } from 'drizzle-orm/postgres-js';
import { migrate as migratePg } from 'drizzle-orm/postgres-js/migrator';
import { drizzle as drizzleLite } from 'drizzle-orm/pglite';
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator';
import { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * Con DATABASE_URL (Supabase en producción) usa PostgreSQL real.
 * Sin ella usa PGlite (PostgreSQL embebido) en .data/pglite, para desarrollo.
 * Con DATABASE_URL=memory:// usa una base en memoria (tests).
 */
export type Db = ReturnType<typeof drizzlePg<typeof schema>>;

const CARPETA_MIGRACIONES = 'drizzle';

// Se guarda en globalThis: Next carga este módulo en más de un empaquetado (páginas y acciones)
// dentro del mismo proceso, y abrir dos veces la misma base embebida la corrompe.
const global = globalThis as unknown as { __dbMonotributo?: Promise<Db> };

export function obtenerDb(): Promise<Db> {
  global.__dbMonotributo ??= crear(process.env.DATABASE_URL);
  return global.__dbMonotributo;
}

/** Crea una base nueva y la migra (los tests crean una por archivo). */
export async function crear(url: string | undefined): Promise<Db> {
  if (url && url !== 'memory://') {
    const cliente = postgres(url, { max: 5, prepare: false });
    const db = drizzlePg(cliente, { schema });
    await migratePg(db, { migrationsFolder: CARPETA_MIGRACIONES });
    return db;
  }
  let lite: PGlite;
  if (url === 'memory://') {
    lite = new PGlite();
  } else {
    mkdirSync('.data', { recursive: true });
    lite = new PGlite('.data/pglite');
  }
  const db = drizzleLite(lite, { schema });
  await migrateLite(db, { migrationsFolder: CARPETA_MIGRACIONES });
  // Las dos variantes comparten la API de consultas que usamos.
  return db as unknown as Db;
}

export { schema };
