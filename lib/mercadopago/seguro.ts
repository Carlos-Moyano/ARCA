/** Seguro general de la emisión real desde los cobros de Mercado Pago. Ver docs/mercadopago.md. */
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { configuracion } from '../db/schema';
import { registrar } from '../auditoria';

/** Mientras no se habilite, ningún cliente emite facturas ni notas de crédito reales desde sus cobros, aunque esté en "activo". */
export const CLAVE_EMISION_REAL = 'cierre.emision_real';

export async function emisionRealHabilitada(db: Db): Promise<boolean> {
  const [fila] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_EMISION_REAL));
  return fila?.valor === true;
}

export async function habilitarEmisionReal(db: Db, habilitada: boolean, usuarioId: number | null) {
  await db
    .insert(configuracion)
    .values({ clave: CLAVE_EMISION_REAL, valor: habilitada })
    .onConflictDoUpdate({ target: configuracion.clave, set: { valor: habilitada, actualizado: new Date() } });
  await registrar(db, { usuarioId, accion: 'cierre.emision_real', entidad: 'configuracion', detalle: { habilitada } });
}
