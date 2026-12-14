/**
 * Envío del comprobante en PDF al comprador. Sale apenas se emite; si falla o la emisión quedó
 * en cola, lo manda el cron.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, gt, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, comprobantes, type Cliente, type Comprobante } from '../db/schema';
import { registrar } from '../auditoria';
import type { EnviarMail, Mail } from '../mail';
import { fechaLegible, generarPdf, numeroCompleto, pesos } from './pdf';

export const MAX_INTENTOS_MAIL = 5;
/** El envío automático no alcanza a comprobantes viejos (p. ej. al configurar el mail más tarde). */
const DIAS_DE_ENVIO_AUTOMATICO = 7;

const NOMBRE: Record<number, string> = { 11: 'Factura C', 12: 'Nota de débito C', 13: 'Nota de crédito C' };

export async function mailDeComprobante(c: Comprobante, cliente: Cliente, para: string): Promise<Mail> {
  const nombre = NOMBRE[c.tipo] ?? 'Comprobante';
  const numero = numeroCompleto(c);
  return {
    para,
    asunto: `${nombre} ${numero} de ${cliente.nombre}`,
    texto: [
      'Hola:',
      `Te enviamos la ${nombre} ${numero} de ${cliente.nombre}, del ${fechaLegible(c.fecha)}, por ${pesos(Number(c.importe))}.`,
      'Va adjunta en PDF.',
    ].join('\n\n'),
    responderA: cliente.email ? [cliente.email] : undefined,
    adjuntos: [{ nombre: `${nombre.replace(/ /g, '-')}-${numero}.pdf`, contenido: await generarPdf(c, cliente) }],
  };
}

async function anotarEnvio(db: Db, id: number, para: string, usuarioId: number | null) {
  await db
    .update(comprobantes)
    .set({ receptorEmail: para, mailEnviado: new Date(), mailError: null })
    .where(eq(comprobantes.id, id));
  await registrar(db, { usuarioId, accion: 'comprobante.enviado', entidad: 'comprobante', entidadId: id, detalle: { para } });
}

export interface ResultadoEnvios {
  enviados: number;
  fallidos: number;
}

/** Manda los comprobantes emitidos que tienen mail y todavía no salieron. Con `id`, solo ese. */
export async function enviarFacturasPendientes(
  db: Db,
  enviar: EnviarMail,
  { id, ahora = new Date(), pausaMs = 600 }: { id?: number; ahora?: Date; pausaMs?: number } = {},
): Promise<ResultadoEnvios> {
  const desde = new Date(ahora.getTime() - DIAS_DE_ENVIO_AUTOMATICO * 86_400_000);
  const pendientes = await db
    .select({ c: comprobantes, cliente: clientes })
    .from(comprobantes)
    .innerJoin(clientes, eq(clientes.id, comprobantes.clienteId))
    .where(
      and(
        eq(comprobantes.estado, 'emitido'),
        ne(comprobantes.origen, 'importado'),
        isNotNull(comprobantes.receptorEmail),
        isNull(comprobantes.mailEnviado),
        lt(comprobantes.mailIntentos, MAX_INTENTOS_MAIL),
        gt(comprobantes.emitido, desde),
        id === undefined ? undefined : eq(comprobantes.id, id),
      ),
    )
    .orderBy(asc(comprobantes.id))
    .limit(20);

  const resultado = { enviados: 0, fallidos: 0 };
  for (const [i, { c, cliente }] of pendientes.entries()) {
    if (i > 0 && pausaMs) await new Promise((r) => setTimeout(r, pausaMs)); // Resend limita los pedidos por segundo
    const para = c.receptorEmail!;
    const huella = createHash('sha256').update(para).digest('hex').slice(0, 16);
    try {
      await enviar({ ...(await mailDeComprobante(c, cliente, para)), claveIdempotencia: `comprobante/${c.id}/${huella}` });
    } catch (e) {
      resultado.fallidos++;
      console.error(`No se pudo mandar el comprobante ${c.id}: ${(e as Error).message}`);
      await db
        .update(comprobantes)
        .set({ mailError: (e as Error).message, mailIntentos: sql`${comprobantes.mailIntentos} + 1` })
        .where(eq(comprobantes.id, c.id));
      continue;
    }
    await anotarEnvio(db, c.id, para, null);
    resultado.enviados++;
  }
  return resultado;
}

/** Envío o reenvío a pedido, a la dirección que se indique. */
export async function enviarComprobante(
  db: Db,
  enviar: EnviarMail,
  { id, clienteId, para, usuarioId }: { id: number; clienteId: number; para: string; usuarioId: number | null },
) {
  const [fila] = await db
    .select({ c: comprobantes, cliente: clientes })
    .from(comprobantes)
    .innerJoin(clientes, eq(clientes.id, comprobantes.clienteId))
    .where(and(eq(comprobantes.id, id), eq(comprobantes.clienteId, clienteId)));
  if (!fila || fila.c.origen === 'importado') throw new Error('Ese comprobante no se puede mandar');
  await enviar(await mailDeComprobante(fila.c, fila.cliente, para));
  await anotarEnvio(db, id, para, usuarioId);
}
