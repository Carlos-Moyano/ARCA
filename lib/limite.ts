/**
 * Límite de intentos fallidos de inicio de sesión, por email. Después de MAX_FALLOS fallos dentro de la ventana, esa cuenta
 * no acepta más intentos hasta que pasa el bloqueo, aunque la clave que se pruebe sea la correcta.
 *
 * Es por email y no por dirección IP: detrás del proxy del hosting no hay una IP de cliente en la que se pueda confiar, y
 * agrupar por la del proxy dejaría afuera a todos por culpa de uno. A cambio, quien insista puede dejar a una cuenta sin
 * entrar en tandas de BLOQUEO_MS; el contador lo ve en la auditoría (login.bloqueado).
 */
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from './db/index';
import { intentosLogin } from './db/schema';

export const MAX_FALLOS = 10;
export const VENTANA_MS = 15 * 60_000;
export const BLOQUEO_MS = 15 * 60_000;

export class DemasiadosIntentos extends Error {
  constructor(public readonly hasta: Date) {
    super('Demasiados intentos');
  }
}

const claveDe = (email: string) => `email:${email.trim().toLowerCase().slice(0, 254)}`;

/** Lanza DemasiadosIntentos si esa cuenta está bloqueada. */
export async function verificarLimite(db: Db, email: string, ahora = new Date()) {
  const [fila] = await db
    .select({ hasta: intentosLogin.bloqueadoHasta })
    .from(intentosLogin)
    .where(and(eq(intentosLogin.clave, claveDe(email)), gt(intentosLogin.bloqueadoHasta, ahora)));
  if (fila?.hasta) throw new DemasiadosIntentos(fila.hasta);
}

/** Anota un fallo (en una sola sentencia, así que varios intentos a la vez no se cuentan de menos). Devuelve si quedó bloqueada. */
export async function anotarFallo(db: Db, email: string, ahora = new Date()): Promise<boolean> {
  const inicio = new Date(ahora.getTime() - VENTANA_MS).toISOString();
  const hasta = new Date(ahora.getTime() + BLOQUEO_MS).toISOString();
  const vencida = sql`${intentosLogin.desde} < ${inicio}::timestamptz`;
  const fallos = sql`(case when ${vencida} then 1 else ${intentosLogin.fallos} + 1 end)`;
  const [fila] = await db
    .insert(intentosLogin)
    .values({ clave: claveDe(email), fallos: 1, desde: ahora })
    .onConflictDoUpdate({
      target: intentosLogin.clave,
      set: {
        fallos,
        desde: sql`(case when ${vencida} then ${ahora.toISOString()}::timestamptz else ${intentosLogin.desde} end)`,
        bloqueadoHasta: sql`(case when ${fallos} >= ${MAX_FALLOS} then ${hasta}::timestamptz else ${intentosLogin.bloqueadoHasta} end)`,
      },
    })
    .returning({ hasta: intentosLogin.bloqueadoHasta });
  return Boolean(fila?.hasta && fila.hasta > ahora);
}

export async function limpiarFallos(db: Db, email: string) {
  await db.delete(intentosLogin).where(eq(intentosLogin.clave, claveDe(email)));
}

/** Borra lo que ya no cuenta: ventanas vencidas y bloqueos que terminaron. Lo llama el cron. */
export async function limpiarIntentosViejos(db: Db, ahora = new Date()) {
  const corte = new Date(ahora.getTime() - VENTANA_MS);
  await db
    .delete(intentosLogin)
    .where(and(lt(intentosLogin.desde, corte), or(isNull(intentosLogin.bloqueadoHasta), lt(intentosLogin.bloqueadoHasta, ahora))));
}
