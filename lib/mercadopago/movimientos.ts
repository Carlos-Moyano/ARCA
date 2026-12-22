/**
 * Importa las acreditaciones de Mercado Pago de cada cliente y les propone si son venta. No se
 * guarda lo que sale de la cuenta ni lo que se mueve entre sus reservas. Ver docs/mercadopago.md.
 */
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, conexionesMp, movimientos, type TipoCobro } from '../db/schema';
import { direccion, MercadoPago } from './client';
import { PLAZO_DE_FECHADO } from './cierre';
import { tokenDe, type ConfigMp } from './conexion';
import { clasificar, reglasDe } from './reglas';

const DIA_MS = 86_400_000;
/** La primera importación trae un mes: lo anterior ya no se puede facturar con su fecha. */
const DIAS_INICIALES = 30;
/** Para cruzar con lo facturado: Mercado Pago no deja buscar un rango de un año o más. */
const DIAS_DE_HISTORIAL = 364;

export type BuscadorDePagos = Pick<MercadoPago, 'buscarPagos'>;

export function tipoDeCobro(p: any): TipoCobro {
  const canal = p.point_of_interaction?.type;
  if (p.operation_type === 'pos_payment' || canal === 'POINT') return 'point';
  if (p.operation_type === 'money_transfer') return 'transferencia';
  if (p.operation_type === 'account_fund') return 'cvu';
  if (p.operation_type === 'regular_payment' && canal === 'INSTORE') return 'qr';
  if (p.operation_type === 'regular_payment' && canal === 'CHECKOUT') return 'link';
  return 'otro';
}

async function datosDeLaConexion(db: Db, clienteId: number) {
  const [fila] = await db
    .select({
      cuit: clientes.cuit,
      mpUserId: conexionesMp.mpUserId,
      importado: conexionesMp.importado,
      cubiertoDesde: conexionesMp.cubiertoDesde,
    })
    .from(conexionesMp)
    .innerJoin(clientes, eq(clientes.id, conexionesMp.clienteId))
    .where(eq(conexionesMp.clienteId, clienteId));
  if (!fila) throw new Error('El cliente no tiene Mercado Pago conectado');
  return fila;
}

/** Guarda lo que entró a la cuenta. Con `sinAvisoAntesDe`, lo anterior a esa fecha no genera avisos del cierre. */
async function guardarPagos(
  db: Db,
  clienteId: number,
  cuenta: { cuit: string; mpUserId: string },
  pagos: any[],
  ahora: Date,
  sinAvisoAntesDe?: Date,
) {
  const reglas = await reglasDe(db, clienteId);
  let nuevos = 0;
  for (const p of pagos) {
    if (direccion(p, Number(cuenta.mpUserId)) !== 'entrante') continue;
    const mpId = String(p.id);
    const cambiante = {
      estadoMp: String(p.status),
      // Un contracargo devuelve todo el cobro aunque Mercado Pago no lo informe como reintegro.
      devuelto: (['charged_back', 'refunded'].includes(String(p.status))
        ? Math.max(Number(p.transaction_amount_refunded ?? 0), Number(p.transaction_amount ?? 0))
        : Number(p.transaction_amount_refunded ?? 0)
      ).toFixed(2),
      comisiones: (p.fee_details ?? [])
        .filter((f: any) => f.fee_payer !== 'payer')
        .reduce((s: number, f: any) => s + Number(f.amount ?? 0), 0)
        .toFixed(2),
      neto: Number(p.transaction_details?.net_received_amount ?? p.transaction_amount).toFixed(2),
      actualizado: ahora,
    };
    if (p.status !== 'approved') {
      // Solo interesa si ya estaba guardado y ahora se devolvió o se desconoció.
      await db.update(movimientos).set(cambiante).where(and(eq(movimientos.clienteId, clienteId), eq(movimientos.mpId, mpId)));
      continue;
    }
    const tipo = tipoDeCobro(p);
    const fecha = new Date(p.date_approved ?? p.date_created);
    // Al recibir por CVU, todos los datos del "pagador" (también el documento) son los de la propia
    // cuenta, sea quien sea el que mandó la plata: no sirven para nada.
    const porCvu = tipo === 'cvu';
    const documento = !porCvu && p.payer?.identification?.number ? String(p.payer.identification.number) : undefined;
    const nombre = porCvu ? '' : [p.payer?.first_name, p.payer?.last_name].filter(Boolean).join(' ');
    const [insertado] = await db
      .insert(movimientos)
      .values({
        clienteId,
        mpId,
        fecha,
        escalado: sinAvisoAntesDe && fecha < sinAvisoAntesDe ? ahora : null,
        tipo,
        bruto: Number(p.transaction_amount).toFixed(2),
        pagadorDoc: documento ?? null,
        pagadorNombre: nombre || null,
        pagadorEmail: porCvu ? null : (p.payer?.email ?? null),
        descripcion: p.description ?? null,
        ...clasificar({ tipo, bruto: Number(p.transaction_amount), documento, nombre }, reglas, cuenta.cuit),
        ...cambiante,
      })
      // Al repetirse no se toca la clasificación: puede estar corregida a mano.
      .onConflictDoUpdate({ target: [movimientos.clienteId, movimientos.mpId], set: cambiante })
      .returning({ creado: sql<boolean>`xmax = 0` });
    if (insertado?.creado) nuevos++;
  }
  return nuevos;
}

export async function importarMovimientos(db: Db, clienteId: number, mp: BuscadorDePagos, ahora = new Date()) {
  const fila = await datosDeLaConexion(db, clienteId);
  // Después de la primera vez se pide por fecha de modificación, que incluye las devoluciones.
  const desde = new Date(fila.importado ? fila.importado.getTime() - DIA_MS : ahora.getTime() - DIAS_INICIALES * DIA_MS);
  const pagos = await mp.buscarPagos(desde, ahora, 10_000, fila.importado ? 'date_last_updated' : 'date_created');
  const nuevos = await guardarPagos(db, clienteId, fila, pagos, ahora);
  await db
    .update(conexionesMp)
    .set({ importado: ahora, ...(fila.importado ? {} : { cubiertoDesde: desde }) })
    .where(eq(conexionesMp.clienteId, clienteId));
  return { nuevos };
}

/**
 * Trae el último año de cobros, de a un mes, para compararlo con lo facturado. Se puede repetir: no duplica ni cambia lo
 * ya clasificado. Lo que ya no se podría facturar con su fecha entra sin avisos del cierre.
 */
export async function importarUltimoAnio(db: Db, clienteId: number, mp: BuscadorDePagos, ahora = new Date()) {
  const fila = await datosDeLaConexion(db, clienteId);
  const inicio = new Date(ahora.getTime() - DIAS_DE_HISTORIAL * DIA_MS);
  const sinAvisoAntesDe = new Date(ahora.getTime() - Math.max(...Object.values(PLAZO_DE_FECHADO)) * DIA_MS);
  let nuevos = 0;
  for (let desde = inicio; desde < ahora; desde = new Date(desde.getTime() + 30 * DIA_MS)) {
    const hasta = new Date(Math.min(desde.getTime() + 30 * DIA_MS, ahora.getTime()));
    const pagos = await mp.buscarPagos(desde, hasta, 10_000, 'date_created');
    nuevos += await guardarPagos(db, clienteId, fila, pagos, ahora, sinAvisoAntesDe);
  }
  // Recién acá, con todos los tramos bien: si uno falla, la cobertura queda como estaba y se vuelve a intentar.
  const cubiertoDesde = fila.cubiertoDesde && fila.cubiertoDesde < inicio ? fila.cubiertoDesde : inicio;
  // La marca de "importado hasta" no se toca: el barrido de cada hora sigue trayendo las devoluciones desde donde iba.
  await db
    .update(conexionesMp)
    .set({ cubiertoDesde, ...(fila.importado ? {} : { importado: ahora }) })
    .where(eq(conexionesMp.clienteId, clienteId));
  return { nuevos };
}

/**
 * Trae ahora los movimientos de un cliente, sin esperar a que pase la hora. Lo usa el cierre diario justo antes de facturar:
 * una devolución de hace minutos tiene que verse antes de emitir. Si el cliente no tiene la cuenta conectada no hace nada;
 * si falla la importación, lanza el error (y el cierre de ese cliente espera a la próxima pasada).
 */
export async function importarClienteAhora(
  db: Db,
  config: ConfigMp,
  clienteId: number,
  ahora = new Date(),
  crearMp: (token: string) => BuscadorDePagos = (token) => new MercadoPago(token),
) {
  const [fila] = await db
    .select({ conexion: conexionesMp })
    .from(conexionesMp)
    .where(and(eq(conexionesMp.clienteId, clienteId), eq(conexionesMp.estado, 'ok')));
  if (!fila) return null;
  return importarMovimientos(db, clienteId, crearMp(tokenDe(fila.conexion, config)), ahora);
}

/** Lo llama el cron: cada cuenta conectada se barre como mucho una vez por hora. */
export async function importarPendientes(
  db: Db,
  config: ConfigMp,
  ahora = new Date(),
  crearMp: (token: string) => BuscadorDePagos = (token) => new MercadoPago(token),
) {
  const pendientes = await db
    .select({ conexion: conexionesMp })
    .from(conexionesMp)
    .innerJoin(clientes, eq(clientes.id, conexionesMp.clienteId))
    .where(
      and(
        eq(conexionesMp.estado, 'ok'),
        eq(clientes.activo, true),
        or(isNull(conexionesMp.importado), lt(conexionesMp.importado, new Date(ahora.getTime() - 3_600_000))),
      ),
    )
    // Las nunca importadas, primero.
    .orderBy(sql`${conexionesMp.importado} asc nulls first`)
    .limit(10);

  const resultado = { cuentas: 0, nuevos: 0, fallidas: 0 };
  for (const { conexion } of pendientes) {
    try {
      const r = await importarMovimientos(db, conexion.clienteId, crearMp(tokenDe(conexion, config)), ahora);
      resultado.cuentas++;
      resultado.nuevos += r.nuevos;
    } catch (e) {
      resultado.fallidas++;
      console.error(`No se pudieron importar los movimientos del cliente ${conexion.clienteId}: ${(e as Error).message}`);
    }
  }
  return resultado;
}
