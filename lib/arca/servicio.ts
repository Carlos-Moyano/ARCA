import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { ticketsArca } from '../db/schema.js';
import { configDesdeEntorno, type AlmacenTickets, type ConfigArca } from './config.js';
import { Wsfe } from './wsfe.js';

/** Guarda los tickets del WSAA en la base (el disco del hosting se borra en cada reinicio). */
export function almacenEnBase(db: Db): AlmacenTickets {
  return {
    async leer(c) {
      const [t] = await db
        .select()
        .from(ticketsArca)
        .where(and(eq(ticketsArca.ambiente, c.ambiente), eq(ticketsArca.servicio, c.servicio), eq(ticketsArca.cuit, c.cuit)));
      return t ? { token: t.token, sign: t.sign, expiracion: t.expiracion.toISOString() } : undefined;
    },
    async guardar(c, t) {
      const valores = { ...c, token: t.token, sign: t.sign, expiracion: new Date(t.expiracion) };
      await db
        .insert(ticketsArca)
        .values(valores)
        .onConflictDoUpdate({ target: [ticketsArca.ambiente, ticketsArca.servicio, ticketsArca.cuit], set: valores });
    },
  };
}

/** Configuración de ARCA de la app, o null si todavía no se cargó el certificado. */
export function configArca(db: Db): ConfigArca | null {
  try {
    return configDesdeEntorno(process.env, almacenEnBase(db));
  } catch {
    return null;
  }
}

export function wsfeDeLaApp(db: Db): Wsfe | null {
  const c = configArca(db);
  return c ? new Wsfe(c) : null;
}
