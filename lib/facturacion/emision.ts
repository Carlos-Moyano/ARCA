import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { clientes, comprobantes, type Comprobante } from '../db/schema.js';
import type { Wsfe } from '../arca/wsfe.js';
import { ErrorArca } from '../arca/xml.js';
import { registrar } from '../auditoria.js';

/** Lo que la cola necesita del web service (permite usar uno simulado en los tests). */
export type ServicioFacturacion = Pick<Wsfe, 'ultimoAutorizado' | 'solicitarCAE' | 'consultar'>;

export const MAX_INTENTOS = 5;
/** Un comprobante en "emitiendo" más viejo que esto se considera interrumpido. */
const EMITIENDO_VENCIDO_MS = 2 * 60_000;

export interface ResumenProceso {
  emitidos: number;
  rechazados: number;
  conError: number;
  recuperados: number;
}

/**
 * Procesa la cola de comprobantes pendientes, de a uno y en orden de creación.
 *
 * Garantías de numeración:
 * - El número se reserva (estado "emitiendo" + número) ANTES de pedir el CAE.
 * - Si el pedido se corta (timeout, caída), el comprobante queda en "emitiendo" con su número.
 *   En la siguiente pasada se consulta a ARCA: si ese número existe y coincide, se toma el CAE;
 *   si no existe, se libera y se vuelve a intentar con un número nuevo.
 * - Así nunca se pide CAE dos veces para la misma venta ni se duplican números.
 */
export async function procesarCola(db: Db, wsfe: ServicioFacturacion, limite = 50): Promise<ResumenProceso> {
  const resumen: ResumenProceso = { emitidos: 0, rechazados: 0, conError: 0, recuperados: 0 };
  const vencido = new Date(Date.now() - EMITIENDO_VENCIDO_MS);

  const candidatos = await db
    .select({ comprobante: comprobantes, cuit: clientes.cuit })
    .from(comprobantes)
    .innerJoin(clientes, eq(clientes.id, comprobantes.clienteId))
    .where(
      or(
        eq(comprobantes.estado, 'pendiente'),
        and(eq(comprobantes.estado, 'error'), lt(comprobantes.intentos, MAX_INTENTOS)),
        and(eq(comprobantes.estado, 'emitiendo'), lt(comprobantes.ultimoIntento, vencido)),
      ),
    )
    .orderBy(asc(comprobantes.id))
    .limit(limite);

  for (const { comprobante, cuit } of candidatos) {
    if (comprobante.estado === 'emitiendo') {
      const r = await recuperar(db, wsfe, comprobante, cuit);
      if (r === 'recuperado') resumen.recuperados++;
      if (r === 'sin_respuesta') resumen.conError++;
      if (r !== 'liberado') continue;
    }
    const r = await emitirUno(db, wsfe, comprobante.id, cuit);
    resumen[r]++;
  }
  return resumen;
}

/**
 * Revisa en ARCA un comprobante cuyo pedido quedó interrumpido.
 * - recuperado: ya estaba emitido y tomamos su CAE.
 * - liberado: no estaba emitido; vuelve a "pendiente" para emitirse de nuevo.
 * - sin_respuesta: ARCA no contesta; no se toca hasta poder verificar.
 */
async function recuperar(
  db: Db,
  wsfe: ServicioFacturacion,
  c: Comprobante,
  cuit: string,
): Promise<'recuperado' | 'liberado' | 'sin_respuesta'> {
  if (c.numero === null) {
    await db.update(comprobantes).set({ estado: 'pendiente' }).where(eq(comprobantes.id, c.id));
    return 'liberado';
  }
  let enArca;
  try {
    enArca = await wsfe.consultar(cuit, c.puntoVenta, c.tipo, c.numero);
  } catch {
    await db.update(comprobantes).set({ ultimoIntento: new Date() }).where(eq(comprobantes.id, c.id));
    return 'sin_respuesta';
  }
  if (enArca && enArca.resultado === 'A' && coincide(c, enArca)) {
    await db
      .update(comprobantes)
      .set({ estado: 'emitido', cae: enArca.cae, caeVencimiento: enArca.vencimientoCae, errores: null, emitido: new Date() })
      .where(eq(comprobantes.id, c.id));
    await registrar(db, { accion: 'comprobante.recuperado', entidad: 'comprobante', entidadId: c.id, detalle: { numero: c.numero } });
    return 'recuperado';
  }
  if (enArca) {
    // El número existe pero es otro comprobante (lo emitió otro sistema): liberamos el nuestro.
    await registrar(db, {
      accion: 'comprobante.numero_ocupado',
      entidad: 'comprobante',
      entidadId: c.id,
      detalle: { numero: c.numero, enArca },
    });
  }
  await db.update(comprobantes).set({ estado: 'pendiente', numero: null }).where(eq(comprobantes.id, c.id));
  return 'liberado';
}

function coincide(c: Comprobante, enArca: { importeTotal: number; docTipo: number; docNro: string; fecha: string }) {
  return (
    Math.abs(Number(c.importe) - enArca.importeTotal) < 0.005 &&
    c.docTipo === enArca.docTipo &&
    String(Number(c.docNro)) === String(Number(enArca.docNro)) &&
    c.fecha === enArca.fecha
  );
}

async function emitirUno(
  db: Db,
  wsfe: ServicioFacturacion,
  id: number,
  cuit: string,
): Promise<'emitidos' | 'rechazados' | 'conError'> {
  // Tomar el comprobante solo si sigue en un estado emitible (evita carreras entre dos procesos).
  const [c] = await db
    .update(comprobantes)
    .set({ estado: 'emitiendo', ultimoIntento: new Date(), intentos: sql`${comprobantes.intentos} + 1` })
    .where(and(eq(comprobantes.id, id), inArray(comprobantes.estado, ['pendiente', 'error']), isNull(comprobantes.numero)))
    .returning();
  if (!c) return 'conError';

  let numero: number;
  try {
    numero = (await wsfe.ultimoAutorizado(cuit, c.puntoVenta, c.tipo)) + 1;
  } catch (e) {
    await marcarError(db, c.id, e, { liberarNumero: true });
    return 'conError';
  }
  await db.update(comprobantes).set({ numero }).where(eq(comprobantes.id, c.id));

  const asociado = c.asociadoId
    ? (await db.select().from(comprobantes).where(eq(comprobantes.id, c.asociadoId)))[0]
    : undefined;

  try {
    const res = await wsfe.solicitarCAE(cuit, c.puntoVenta, c.tipo, [
      {
        concepto: c.concepto as 1 | 2 | 3,
        docTipo: c.docTipo,
        docNro: c.docNro,
        numero,
        fecha: c.fecha,
        importeTotal: Number(c.importe),
        condicionIvaReceptor: c.condicionIvaReceptor,
        servicioDesde: c.servicioDesde ?? undefined,
        servicioHasta: c.servicioHasta ?? undefined,
        vencimientoPago: c.vencimientoPago ?? undefined,
        asociado:
          asociado && asociado.numero !== null
            ? { tipo: asociado.tipo, ptoVta: asociado.puntoVenta, numero: asociado.numero, cuit, fecha: asociado.fecha }
            : undefined,
      },
    ]);
    const det = res.detalles[0];
    if (det?.resultado === 'A' && det.cae) {
      await db
        .update(comprobantes)
        .set({ estado: 'emitido', cae: det.cae, caeVencimiento: det.vencimientoCae, errores: det.observaciones.length ? det.observaciones : null, emitido: new Date() })
        .where(eq(comprobantes.id, c.id));
      await registrar(db, { accion: 'comprobante.emitido', entidad: 'comprobante', entidadId: c.id, detalle: { numero, cae: det.cae } });
      return 'emitidos';
    }
    // Rechazo definitivo de ARCA: el número no se consumió.
    await db
      .update(comprobantes)
      .set({ estado: 'rechazado', numero: null, errores: [...res.errores, ...(det?.observaciones ?? [])] })
      .where(eq(comprobantes.id, c.id));
    await registrar(db, { accion: 'comprobante.rechazado', entidad: 'comprobante', entidadId: c.id, detalle: res });
    return 'rechazados';
  } catch (e) {
    if (e instanceof ErrorArca) {
      // ARCA respondió con un error (no un corte): el número no se consumió.
      await marcarError(db, c.id, e, { liberarNumero: true });
    } else {
      // Corte de red o timeout: no sabemos si se emitió. Queda en "emitiendo" con su número
      // para que la próxima pasada lo verifique con FECompConsultar.
      await db
        .update(comprobantes)
        .set({ errores: [{ codigo: 'red', mensaje: String((e as Error).message ?? e) }] })
        .where(eq(comprobantes.id, c.id));
    }
    return 'conError';
  }
}

async function marcarError(db: Db, id: number, e: unknown, { liberarNumero }: { liberarNumero: boolean }) {
  const errores =
    e instanceof ErrorArca && e.errores.length ? e.errores : [{ codigo: 'error', mensaje: String((e as Error)?.message ?? e) }];
  await db
    .update(comprobantes)
    .set({ estado: 'error', errores, ...(liberarNumero ? { numero: null } : {}) })
    .where(eq(comprobantes.id, id));
}
