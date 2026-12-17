import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { Db } from './db/index';
import { clientes, comprobantes } from './db/schema';
import { validarCuit } from './cuit';
import { registrar } from './auditoria';
import { TIPO_CBTE } from './arca/wsfe';
import type { ServicioFacturacion } from './facturacion/emision';
import type { FilaMisComprobantes } from './facturacion/mis-comprobantes';

/** Ej.: "14/12 a las 03:42", hora de Argentina. */
function diaYHora(fecha: Date): string {
  const zona = 'America/Argentina/Cordoba';
  const dia = new Intl.DateTimeFormat('es-AR', { timeZone: zona, day: '2-digit', month: '2-digit' }).format(fecha);
  const hora = new Intl.DateTimeFormat('es-AR', { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(fecha);
  return `${dia} a las ${hora}`;
}

const opcional = z.string().trim().max(300).optional().transform((v) => v || null);
const cantidadOpcional = z
  .union([z.literal(''), z.coerce.number().min(0, 'No puede ser negativo').max(1e11)])
  .optional()
  .transform((v) => (v === '' || v === undefined ? null : v));

export const esquemaCliente = z.object({
  cuit: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine(validarCuit, 'CUIT inválido'),
  nombre: z.string().trim().min(2, 'Falta el nombre').max(200),
  domicilio: opcional,
  categoria: z.string().trim().toUpperCase().max(2).optional().transform((v) => v || null),
  actividad: opcional,
  superficieM2: cantidadOpcional.transform((v) => (v === null ? null : Math.round(v))),
  energiaKwh: cantidadOpcional.transform((v) => (v === null ? null : Math.round(v))),
  alquileresAnuales: cantidadOpcional.transform((v) => (v === null ? null : v.toFixed(2))),
  ingresosBrutos: opcional,
  inicioActividades: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/-/g, '') : null))
    .refine((v) => v === null || /^\d{8}$/.test(v), 'Fecha inválida'),
  // El campo de mes del navegador manda AAAA-MM.
  altaMonotributo: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/-/g, '') : null))
    .refine((v) => v === null || /^\d{4}(0[1-9]|1[0-2])$/.test(v), 'Mes de alta inválido'),
  concepto: z.coerce.number().int().min(1).max(3).default(2),
  soloDesdeApp: z
    .string()
    .optional()
    .transform((v) => v === 'on'),
  puntoVenta: z
    .union([z.literal(''), z.coerce.number().int().min(1).max(99998)])
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  email: z.union([z.literal(''), z.string().email('Email inválido')]).optional().transform((v) => v || null),
  notas: opcional,
});

export type DatosCliente = z.input<typeof esquemaCliente>;

export async function crearCliente(db: Db, datos: DatosCliente, usuarioId: number | null) {
  const v = esquemaCliente.parse(datos);
  const [existente] = await db.select({ id: clientes.id }).from(clientes).where(eq(clientes.cuit, v.cuit));
  if (existente) throw new Error('Ya hay un cliente con ese CUIT');
  const [nuevo] = await db.insert(clientes).values(v).returning();
  await registrar(db, { usuarioId, accion: 'cliente.creado', entidad: 'cliente', entidadId: nuevo!.id, detalle: v });
  return nuevo!;
}

export async function actualizarCliente(db: Db, id: number, datos: DatosCliente, usuarioId: number | null) {
  const v = esquemaCliente.parse(datos);
  const [antes] = await db.select({ cuit: clientes.cuit, puntoVenta: clientes.puntoVenta }).from(clientes).where(eq(clientes.id, id));
  if (!antes) throw new Error('Cliente inexistente');
  // La delegación se verificó para ese CUIT y ese punto de venta: si cambia alguno, hay que verificarla de nuevo.
  const cambiaLaDelegacion = antes.cuit !== v.cuit || antes.puntoVenta !== v.puntoVenta;
  if (antes.cuit !== v.cuit) {
    const [otro] = await db.select({ id: clientes.id }).from(clientes).where(eq(clientes.cuit, v.cuit));
    if (otro) throw new Error('Ya hay un cliente con ese CUIT');
  }
  const [act] = await db
    .update(clientes)
    .set({ ...v, ...(cambiaLaDelegacion ? { delegacionEstado: 'pendiente' as const, delegacionDetalle: null, delegacionVerificada: null } : {}) })
    .where(eq(clientes.id, id))
    .returning();
  await registrar(db, { usuarioId, accion: 'cliente.actualizado', entidad: 'cliente', entidadId: id, detalle: v });
  return act;
}

/**
 * Verifica que el cliente delegó la facturación electrónica a nuestro CUIT y que su
 * punto de venta para web services existe. No emite nada.
 */
export async function verificarDelegacion(db: Db, wsfe: ServicioFacturacion & { puntosDeVenta(cuit: string): Promise<{ numero: number; bloqueado: boolean; fechaBaja: string | null }[]>; paseVence?(): Promise<Date | null> }, clienteId: number) {
  const [c] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!c) throw new Error('Cliente inexistente');
  let estado: 'ok' | 'error' = 'ok';
  let detalle: string;
  let puntoVenta = c.puntoVenta;
  try {
    const ptos = (await wsfe.puntosDeVenta(c.cuit)).filter((p) => !p.bloqueado && !p.fechaBaja);
    if (!puntoVenta && ptos.length === 1) puntoVenta = ptos[0]!.numero;
    if (!ptos.length && puntoVenta) {
      // Homologación no lista puntos de venta: probamos directamente el configurado.
      const ultimo = await wsfe.ultimoAutorizado(c.cuit, puntoVenta, TIPO_CBTE.facturaC);
      detalle = `Delegación OK. Punto de venta ${puntoVenta}, última Factura C: ${ultimo}.`;
    } else if (!ptos.length) {
      estado = 'error';
      detalle = 'La delegación funciona, pero no hay punto de venta para web services. El cliente tiene que crear uno "RECE para aplicativo y web services".';
    } else if (!puntoVenta) {
      estado = 'error';
      detalle = `Hay varios puntos de venta (${ptos.map((p) => p.numero).join(', ')}): elegí cuál usar.`;
    } else if (!ptos.some((p) => p.numero === puntoVenta)) {
      estado = 'error';
      detalle = `El punto de venta ${puntoVenta} no está habilitado para web services. Habilitados: ${ptos.map((p) => p.numero).join(', ')}.`;
    } else {
      const ultimo = await wsfe.ultimoAutorizado(c.cuit, puntoVenta, TIPO_CBTE.facturaC);
      detalle = `Delegación OK. Punto de venta ${puntoVenta}, última Factura C: ${ultimo}.`;
    }
  } catch (e) {
    estado = 'error';
    const msg = (e as Error).message ?? String(e);
    if (/no autorizado|notAuthorized|600|ValidacionDeToken/i.test(msg)) {
      detalle = `ARCA no muestra la delegación de "Facturación Electrónica" a nuestro CUIT (${msg}).`;
      const vence = await wsfe.paseVence?.();
      if (vence && vence.getTime() > Date.now()) {
        detalle += ` Si ya está cargada, la app recién la va a ver cuando renueve su pase de ARCA: volvé a verificar después del ${diaYHora(vence)}.`;
      }
    } else {
      detalle = `No se pudo verificar: ${msg}`;
    }
  }
  await db
    .update(clientes)
    .set({ delegacionEstado: estado, delegacionDetalle: detalle, delegacionVerificada: new Date(), puntoVenta })
    .where(eq(clientes.id, clienteId));
  await registrar(db, { accion: 'cliente.delegacion_verificada', entidad: 'cliente', entidadId: clienteId, detalle: { estado, detalle } });
  return { estado, detalle };
}

const LOTE_DE_IMPORTACION = 500;

/** Importa el historial de "Mis Comprobantes". Los que ya existen (mismo tipo, punto y número) se saltean. */
export async function importarHistorial(
  db: Db,
  clienteId: number,
  filas: FilaMisComprobantes[],
  usuarioId: number | null,
  { descargado = new Date(), completo = true }: { descargado?: Date; completo?: boolean } = {},
) {
  let importados = 0;
  // De a lotes: una consulta por fila son miles de viajes a la base (que está lejos del servidor).
  for (let i = 0; i < filas.length; i += LOTE_DE_IMPORTACION) {
    const r = await db
      .insert(comprobantes)
      .values(
        filas.slice(i, i + LOTE_DE_IMPORTACION).map((f) => ({
          clienteId,
          tipo: f.tipo,
          puntoVenta: f.puntoVenta,
          numero: f.numero,
          fecha: f.fecha,
          concepto: 2,
          docTipo: f.docTipo,
          docNro: f.docNro,
          receptorNombre: f.receptorNombre,
          condicionIvaReceptor: f.docTipo === 99 ? 5 : 0,
          importe: Math.abs(f.importe).toFixed(2),
          origen: 'importado' as const,
          estado: 'emitido' as const,
          cae: f.cae,
          creadoPor: usuarioId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: comprobantes.id });
    importados += r.length;
  }
  if (completo) {
    // Un archivo viejo subido después no hace retroceder la fecha.
    const [c] = await db.select({ previo: clientes.csvImportado }).from(clientes).where(eq(clientes.id, clienteId));
    if (!c?.previo || c.previo < descargado) {
      await db.update(clientes).set({ csvImportado: descargado }).where(eq(clientes.id, clienteId));
    }
  }
  await registrar(db, { usuarioId, accion: 'cliente.historial_importado', entidad: 'cliente', entidadId: clienteId, detalle: { filas: filas.length, importados } });
  return { importados, repetidos: filas.length - importados };
}
