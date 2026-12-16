/**
 * Devoluciones: cuando un cobro ya facturado se devuelve en Mercado Pago, la app propone la nota de crédito. La
 * emite el contador con un botón, nunca sola. Ver docs/mercadopago.md.
 */
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { comprobantes, movimientos, type Comprobante, type Movimiento } from '../db/schema';
import { TIPO_CBTE, fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { crearComprobante } from '../facturacion/nuevo-comprobante';
import { emisionRealHabilitada } from './seguro';

export interface DevolucionPendiente {
  movimiento: Movimiento;
  /** La factura emitida por ese cobro. null si solo estaba simulada. */
  factura: Comprobante | null;
  /** Lo devuelto que todavía no cubre ninguna nota de crédito. */
  importe: number;
}

const redondear = (n: number) => Math.round(n * 100) / 100;
const aIso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/**
 * Cobros devueltos (en todo o en parte) cuya factura ya salió o se habría emitido en la simulación, con lo que falta
 * acreditar. Los cobros que nunca se facturaron no figuran: no hay nada que corregir.
 */
export async function devolucionesPendientes(db: Db, clienteId: number): Promise<DevolucionPendiente[]> {
  const filas = await db
    .select({ m: movimientos, c: comprobantes })
    .from(movimientos)
    .leftJoin(comprobantes, eq(comprobantes.id, movimientos.comprobanteId))
    .where(and(eq(movimientos.clienteId, clienteId), sql`${movimientos.devuelto} > ${movimientos.devolucionAcreditada}`))
    .orderBy(movimientos.fecha);
  // Notas de crédito hechas a mano sobre esas facturas (las de una devolución ya están en devolucionAcreditada): lo que
  // cubren no se vuelve a proponer. Si una factura tiene varios cobros devueltos, se aplican del más viejo al más nuevo.
  const facturas = [...new Set(filas.flatMap(({ c }) => (c?.estado === 'emitido' ? [c.id] : [])))];
  const aparte = new Map<number, number>();
  if (facturas.length) {
    const notas = await db
      .select({ factura: comprobantes.asociadoId, total: sql<string>`sum(${comprobantes.importe})` })
      .from(comprobantes)
      .where(
        and(
          inArray(comprobantes.asociadoId, facturas),
          eq(comprobantes.tipo, TIPO_CBTE.notaCreditoC),
          isNull(comprobantes.movimientoId),
          ne(comprobantes.estado, 'rechazado'),
        ),
      )
      .groupBy(comprobantes.asociadoId);
    for (const n of notas) aparte.set(n.factura!, Number(n.total));
  }

  const lista: DevolucionPendiente[] = [];
  for (const { m, c } of filas) {
    let importe = redondear(Number(m.devuelto) - Number(m.devolucionAcreditada));
    if (importe > 0 && c && aparte.has(c.id)) {
      const cubierto = Math.min(importe, aparte.get(c.id)!);
      aparte.set(c.id, redondear(aparte.get(c.id)! - cubierto));
      importe = redondear(importe - cubierto);
    }
    if (importe <= 0) continue;
    if (c?.estado === 'emitido') lista.push({ movimiento: m, factura: c, importe });
    else if (!c && m.simuladaId) lista.push({ movimiento: m, factura: null, importe });
  }
  return lista;
}

/**
 * Emite la nota de crédito C por lo devuelto de un cobro, asociada a su factura y con la fecha de hoy. Solo con el
 * seguro general de emisión real encendido, como las facturas del cierre.
 */
export async function emitirNotaDeCredito(db: Db, clienteId: number, movimientoId: number, usuarioId: number | null, ahora = new Date()) {
  if (!(await emisionRealHabilitada(db))) {
    throw new Error('La emisión real desde los cobros no está habilitada: en Configuración se habilita para todo el estudio');
  }
  const pendiente = (await devolucionesPendientes(db, clienteId)).find((d) => d.movimiento.id === movimientoId);
  if (!pendiente) throw new Error('Ese cobro no tiene una devolución pendiente de acreditar');
  const { movimiento, factura } = pendiente;
  if (!factura) throw new Error('Esa factura era solo una simulación: no hay nada que acreditar');

  const hoy = aIso(fechaArca(ahora));
  let notaId = 0;
  await db.transaction(async (tx) => {
    // Primero se reserva lo devuelto: solo gana quien lo encuentra tal como lo leyó. Un doble clic, o dos pestañas, no
    // pueden acreditar dos veces lo mismo (la segunda espera a la primera y después no encuentra nada).
    const [reservado] = await tx
      .update(movimientos)
      .set({ devolucionAcreditada: movimiento.devuelto, actualizado: new Date() })
      .where(
        and(
          eq(movimientos.id, movimientoId),
          eq(movimientos.devolucionAcreditada, movimiento.devolucionAcreditada),
          eq(movimientos.devuelto, movimiento.devuelto),
        ),
      )
      .returning({ id: movimientos.id });
    if (!reservado) throw new Error('Esa devolución ya se está acreditando o cambió: actualizá la pantalla y revisá de nuevo');
    const nota = await crearComprobante(
      tx as unknown as Db,
      {
        clienteId,
        tipo: TIPO_CBTE.notaCreditoC,
        fecha: hoy,
        concepto: factura.concepto,
        docTipo: factura.docTipo,
        docNro: factura.docNro,
        receptorNombre: factura.receptorNombre ?? undefined,
        receptorDomicilio: factura.receptorDomicilio ?? undefined,
        // Si la factura se le mandó al comprador, la nota de crédito también.
        receptorEmail: factura.receptorEmail ?? undefined,
        condicionIvaReceptor: factura.condicionIvaReceptor,
        importe: pendiente.importe,
        descripcion: 'Devolución',
        asociadoId: factura.id,
        movimientoId,
        // El período y el vencimiento de pago no pueden ser anteriores a la fecha de la nota.
        ...(factura.concepto !== 1 ? { servicioDesde: hoy, servicioHasta: hoy, vencimientoPago: hoy } : {}),
      },
      usuarioId,
      'mercadopago',
    );
    notaId = nota.id;
  });
  await registrar(db, {
    usuarioId,
    accion: 'devolucion.nota_de_credito',
    entidad: 'movimiento',
    entidadId: movimientoId,
    detalle: { notaId, facturaId: factura.id, importe: pendiente.importe },
  });
  return { notaId, importe: pendiente.importe };
}

/**
 * Una nota de crédito por una devolución que ARCA rechazó no acredita nada: la devolución vuelve a quedar pendiente (y a
 * figurar en "Devoluciones para revisar") para emitirla de nuevo. Se hace una sola vez por nota.
 */
export async function reabrirDevolucion(db: Db, notaId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [nota] = await tx
      .update(comprobantes)
      .set({ reabierta: true })
      .where(
        and(
          eq(comprobantes.id, notaId),
          eq(comprobantes.tipo, TIPO_CBTE.notaCreditoC),
          eq(comprobantes.estado, 'rechazado'),
          eq(comprobantes.reabierta, false),
          sql`${comprobantes.movimientoId} is not null`,
        ),
      )
      .returning({ movimientoId: comprobantes.movimientoId, importe: comprobantes.importe });
    if (!nota) return false;
    await tx
      .update(movimientos)
      .set({ devolucionAcreditada: sql`greatest(0, ${movimientos.devolucionAcreditada} - ${nota.importe}::numeric)`, actualizado: new Date() })
      .where(eq(movimientos.id, nota.movimientoId!));
    return true;
  });
}
