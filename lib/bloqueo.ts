/**
 * Bloqueo con vencimiento en la base: evita que dos procesos (dos corridas del cron, o el cron y un clic) hagan a la vez
 * algo que no admite superposición, como el cierre diario o la cola de emisión en ARCA. No depende de bloqueos de sesión
 * de Postgres, que no andan con los pooles de conexiones.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import type { Db } from './db/index';
import { bloqueos } from './db/schema';

export type ConBloqueo<T> = { ocupado: true } | { ocupado: false; valor: T };

/**
 * Corre `fn` si nadie más tiene el bloqueo `clave`; si lo tiene otro, no la corre y devuelve `{ ocupado: true }`.
 * El bloqueo vence a los `venceMs` aunque el proceso se caiga sin soltarlo.
 */
export async function conBloqueo<T>(db: Db, clave: string, venceMs: number, fn: () => Promise<T>): Promise<ConBloqueo<T>> {
  const dueno = randomUUID();
  const ahora = new Date();
  // Se toma si no existe o si el anterior ya venció: una sola sentencia, así que no hay carrera.
  const [tomado] = await db
    .insert(bloqueos)
    .values({ clave, dueno, hasta: new Date(ahora.getTime() + venceMs) })
    .onConflictDoUpdate({
      target: bloqueos.clave,
      set: { dueno, hasta: new Date(ahora.getTime() + venceMs) },
      setWhere: lt(bloqueos.hasta, ahora),
    })
    .returning({ dueno: bloqueos.dueno });
  if (!tomado) return { ocupado: true };
  try {
    return { ocupado: false, valor: await fn() };
  } finally {
    await db.delete(bloqueos).where(and(eq(bloqueos.clave, clave), eq(bloqueos.dueno, dueno)));
  }
}
