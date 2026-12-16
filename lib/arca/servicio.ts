import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { configuracion, ticketsArca } from '../db/schema';
import { CLAVE_CONFIG_CERTIFICADO, clavePrivadaPem, type CertificadoGuardado } from './certificado';
import { configDesdeEntorno, type AlmacenTickets, type ConfigArca } from './config';
import { Wsfe } from './wsfe';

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

export async function certificadoGuardado(db: Db): Promise<CertificadoGuardado | null> {
  const [fila] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_CONFIG_CERTIFICADO));
  return (fila?.valor as CertificadoGuardado | undefined) ?? null;
}

/**
 * Configuración de ARCA de la app, o null si todavía no hay certificado.
 * Primero usa el certificado generado desde la app (Configuración); si no hay, las variables de entorno.
 */
export async function configArca(db: Db): Promise<ConfigArca | null> {
  const guardado = await certificadoGuardado(db);
  // Con certificado guardado y sin APP_SECRET no se vuelve a las variables de entorno: podrían ser de otro ambiente.
  if (guardado?.certificadoPem && !process.env.APP_SECRET) {
    console.error('Hay un certificado de ARCA guardado pero falta APP_SECRET: no se puede usar');
    return null;
  }
  if (guardado?.certificadoPem && process.env.APP_SECRET) {
    return {
      ambiente: guardado.ambiente,
      cuitRepresentante: guardado.cuit,
      certificadoPem: guardado.certificadoPem,
      clavePrivadaPem: clavePrivadaPem(guardado, process.env.APP_SECRET),
      tickets: almacenEnBase(db),
    };
  }
  try {
    return configDesdeEntorno(process.env, almacenEnBase(db));
  } catch {
    return null;
  }
}

export async function wsfeDeLaApp(db: Db): Promise<Wsfe | null> {
  const c = await configArca(db);
  return c ? new Wsfe(c) : null;
}
