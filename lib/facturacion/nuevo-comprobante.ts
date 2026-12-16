import { z } from 'zod';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, comprobantes, configuracion, type OrigenComprobante } from '../db/schema';
import { CONDICION_IVA, TIPO_CBTE, TIPO_DOC, fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { validarCuit } from '../cuit';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');

export const esquemaComprobante = z
  .object({
    clienteId: z.coerce.number().int().positive(),
    tipo: z.coerce.number().refine((t) => t === TIPO_CBTE.facturaC || t === TIPO_CBTE.notaCreditoC, 'Tipo inválido'),
    fecha,
    concepto: z.coerce.number().int().min(1).max(3),
    docTipo: z.coerce.number().int(),
    docNro: z.string().trim().default('0'),
    receptorNombre: z.string().trim().max(200).optional(),
    receptorDomicilio: z.string().trim().max(200).optional(),
    receptorEmail: z
      .string()
      .trim()
      .refine((m) => !m || z.email().safeParse(m).success, 'El mail del comprador no es válido')
      .optional(),
    condicionIvaReceptor: z.coerce.number().int(),
    importe: z.coerce.number().positive('El importe tiene que ser mayor a cero').max(1e12),
    descripcion: z.string().trim().max(500).optional(),
    servicioDesde: fecha.optional().or(z.literal('')),
    servicioHasta: fecha.optional().or(z.literal('')),
    vencimientoPago: fecha.optional().or(z.literal('')),
    asociadoId: z.coerce.number().int().positive().optional(),
    /** Solo para las notas de crédito por una devolución de Mercado Pago: el cobro que acreditan. */
    movimientoId: z.coerce.number().int().positive().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.docTipo === TIPO_DOC.consumidorFinal) {
      if (v.condicionIvaReceptor !== CONDICION_IVA.consumidorFinal) {
        ctx.addIssue({ code: 'custom', path: ['condicionIvaReceptor'], message: 'Sin documento, el receptor es consumidor final' });
      }
    } else if (v.docTipo === TIPO_DOC.cuit || v.docTipo === TIPO_DOC.cuil) {
      if (!validarCuit(v.docNro)) ctx.addIssue({ code: 'custom', path: ['docNro'], message: 'CUIT/CUIL inválido' });
    } else if (!/^\d{6,9}$/.test(v.docNro)) {
      ctx.addIssue({ code: 'custom', path: ['docNro'], message: 'Documento inválido' });
    }
    if (v.concepto !== 1 && (!v.servicioDesde || !v.servicioHasta || !v.vencimientoPago)) {
      ctx.addIssue({ code: 'custom', path: ['servicioDesde'], message: 'Con servicios hacen falta el período y el vencimiento de pago' });
    }
    if (v.tipo === TIPO_CBTE.notaCreditoC && !v.asociadoId) {
      ctx.addIssue({ code: 'custom', path: ['asociadoId'], message: 'La nota de crédito necesita la factura que anula' });
    }
  });

export type DatosComprobante = z.input<typeof esquemaComprobante>;

/** Clave de configuración: monto a partir del cual hay que identificar al consumidor final. */
export const CLAVE_LIMITE_CF = 'limite_consumidor_final';
/** RG 5700/2025 (desde el 29/05/2025). No tiene actualización periódica. */
export const LIMITE_CF_POR_DEFECTO = 10_000_000;

export async function limiteConsumidorFinal(db: Db): Promise<number> {
  const [fila] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_LIMITE_CF));
  const valor = fila ? Number(fila.valor) : NaN;
  return Number.isFinite(valor) && valor > 0 ? valor : LIMITE_CF_POR_DEFECTO;
}

/** Todo lo que se controla antes de encolar un comprobante, sin guardar nada. */
export async function validarComprobante(db: Db, datos: DatosComprobante) {
  const v = esquemaComprobante.parse(datos);
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, v.clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  if (!cliente.puntoVenta) throw new Error('El cliente no tiene punto de venta configurado');

  if (v.condicionIvaReceptor === CONDICION_IVA.consumidorFinal) {
    const limite = await limiteConsumidorFinal(db);
    // La norma exige solo el documento; nombre y domicilio son opcionales.
    if (v.importe >= limite && v.docTipo === TIPO_DOC.consumidorFinal) {
      throw new Error(
        `A partir de $${limite.toLocaleString('es-AR')} hay que identificar al consumidor final con CUIT, CUIL o DNI`,
      );
    }
  }

  if (v.tipo === TIPO_CBTE.notaCreditoC) await validarNotaDeCredito(db, v.clienteId, v.asociadoId!, v.importe);

  return { v, cliente: { ...cliente, puntoVenta: cliente.puntoVenta } };
}

/**
 * Una nota de crédito anula una factura C emitida del mismo cliente, y entre todas las notas no puede superar su importe.
 * Con `bloquear` (dentro de una transacción) la factura queda bloqueada hasta el final, para que dos notas a la vez no
 * pasen cada una por separado el tope.
 */
async function validarNotaDeCredito(db: Db, clienteId: number, asociadoId: number, importe: number, bloquear = false) {
  const consulta = db.select().from(comprobantes).where(eq(comprobantes.id, asociadoId));
  const [factura] = await (bloquear ? consulta.for('update') : consulta);
  if (!factura || factura.clienteId !== clienteId) throw new Error('La factura que se quiere anular no existe');
  if (factura.tipo !== TIPO_CBTE.facturaC) throw new Error('Una nota de crédito solo puede anular una factura C');
  if (factura.estado !== 'emitido' || factura.numero === null) throw new Error('Solo se puede anular una factura ya emitida');
  const [{ total }] = await db
    .select({ total: sql<string>`coalesce(sum(${comprobantes.importe}), 0)` })
    .from(comprobantes)
    .where(and(eq(comprobantes.asociadoId, asociadoId), eq(comprobantes.tipo, TIPO_CBTE.notaCreditoC), ne(comprobantes.estado, 'rechazado')));
  const disponible = Math.round((Number(factura.importe) - Number(total)) * 100) / 100;
  if (importe > disponible + 0.005) {
    throw new Error(
      disponible <= 0
        ? 'Esa factura ya está anulada por completo con otras notas de crédito'
        : `La nota de crédito supera lo que queda por anular de esa factura ($${disponible.toLocaleString('es-AR', { minimumFractionDigits: 2 })})`,
    );
  }
}

/** Valida y encola un comprobante. La emisión la hace procesarCola(). */
export async function crearComprobante(db: Db, datos: DatosComprobante, usuarioId: number | null, origen: OrigenComprobante = 'manual') {
  const { v } = await validarComprobante(db, datos);
  // La nota de crédito se vuelve a controlar con la factura bloqueada, y se guarda en la misma transacción.
  if (v.tipo === TIPO_CBTE.notaCreditoC) {
    return db.transaction(async (tx) => {
      await validarNotaDeCredito(tx as unknown as Db, v.clienteId, v.asociadoId!, v.importe, true);
      return guardarComprobante(tx as unknown as Db, datos, usuarioId, origen);
    });
  }
  return guardarComprobante(db, datos, usuarioId, origen);
}

async function guardarComprobante(db: Db, datos: DatosComprobante, usuarioId: number | null, origen: OrigenComprobante) {
  const { v, cliente } = await validarComprobante(db, datos);
  const aArca = (f?: string) => (f ? fechaArca(f.replace(/-/g, '')) : null);
  const [nuevo] = await db
    .insert(comprobantes)
    .values({
      clienteId: cliente.id,
      tipo: v.tipo,
      puntoVenta: cliente.puntoVenta,
      fecha: fechaArca(v.fecha.replace(/-/g, '')),
      concepto: v.concepto,
      docTipo: v.docTipo,
      docNro: v.docTipo === TIPO_DOC.consumidorFinal ? '0' : v.docNro.replace(/\D/g, ''),
      receptorNombre: v.receptorNombre || null,
      receptorDomicilio: v.receptorDomicilio || null,
      receptorEmail: v.receptorEmail || null,
      condicionIvaReceptor: v.condicionIvaReceptor,
      importe: v.importe.toFixed(2),
      descripcion: v.descripcion || null,
      servicioDesde: aArca(v.servicioDesde || undefined),
      servicioHasta: aArca(v.servicioHasta || undefined),
      vencimientoPago: aArca(v.vencimientoPago || undefined),
      asociadoId: v.asociadoId ?? null,
      movimientoId: v.movimientoId ?? null,
      origen,
      creadoPor: usuarioId,
    })
    .returning();
  await registrar(db, { usuarioId, accion: 'comprobante.creado', entidad: 'comprobante', entidadId: nuevo!.id, detalle: v });
  return nuevo!;
}
