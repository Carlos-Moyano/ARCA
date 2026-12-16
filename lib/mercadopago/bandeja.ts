/**
 * Bandeja del cliente: los cobros que entraron y todavía no confirmó nadie. Confirmar o corregir fija la
 * clasificación (origen = manual) y las reglas dejan de tocarla. Ver docs/mercadopago.md.
 */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index';
import { movimientos, type Movimiento } from '../db/schema';
import { registrar } from '../auditoria';
import { mismoDocumento, MOTIVOS_DE_REMITENTE, normalizarNombre, reglasDe, type Reglas } from './reglas';

/** Cuántas veces hay que descartar al mismo remitente para sugerir una regla. */
export const VECES_PARA_SUGERIR = 2;

export type Decision = { estado: 'venta' } | { estado: 'no_venta'; motivo: string };

const sinConfirmar = (clienteId: number) =>
  and(eq(movimientos.clienteId, clienteId), eq(movimientos.origen, 'regla'), eq(movimientos.estadoMp, 'approved'));

/** Lo que espera una confirmación, lo más viejo primero para que no venza el plazo de fechado. */
export function bandejaDe(db: Db, clienteId: number) {
  return db.select().from(movimientos).where(sinConfirmar(clienteId)).orderBy(asc(movimientos.fecha)).limit(200);
}

export async function contarSinConfirmar(db: Db, clienteId: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(movimientos).where(sinConfirmar(clienteId));
  return Number(r?.n ?? 0);
}

export async function confirmar(db: Db, clienteId: number, movimientoId: number, decision: Decision, usuarioId: number | null) {
  if (decision.estado === 'no_venta' && !(decision.motivo in MOTIVOS_DE_REMITENTE)) throw new Error('Elegí el motivo de la lista');
  const [antes] = await db
    .select()
    .from(movimientos)
    .where(and(eq(movimientos.id, movimientoId), eq(movimientos.clienteId, clienteId)));
  if (!antes) throw new Error('Ese cobro no existe');
  if (antes.estadoMp !== 'approved') throw new Error('Ese cobro se devolvió o se anuló');
  await db
    .update(movimientos)
    .set({ estado: decision.estado, motivo: decision.estado === 'no_venta' ? decision.motivo : null, origen: 'manual', actualizado: new Date() })
    .where(eq(movimientos.id, movimientoId));
  await registrar(db, {
    usuarioId,
    accion: 'movimiento.clasificado',
    entidad: 'movimiento',
    entidadId: movimientoId,
    detalle: { antes: { estado: antes.estado, motivo: antes.motivo, origen: antes.origen }, despues: decision },
  });
}

/** Da por buenas las propuestas que no quedaron a confirmar. Devuelve cuántas. */
export async function confirmarPropuestas(db: Db, clienteId: number, usuarioId: number | null): Promise<number> {
  const filas = await db
    .select({ id: movimientos.id })
    .from(movimientos)
    .where(and(sinConfirmar(clienteId), ne(movimientos.estado, 'pendiente')));
  if (filas.length === 0) return 0;
  await db
    .update(movimientos)
    .set({ origen: 'manual', actualizado: new Date() })
    .where(inArray(movimientos.id, filas.map((f) => f.id)));
  await registrar(db, {
    usuarioId,
    accion: 'movimiento.propuestas_confirmadas',
    entidad: 'cliente',
    entidadId: clienteId,
    detalle: { movimientos: filas.map((f) => f.id) },
  });
  return filas.length;
}

export type SugerenciaDeRegla = { documento: string | null; nombre: string | null; motivo: string; veces: number };

const yaCubierto = (r: { documento: string | null; nombre: string | null }, reglas: Reglas) =>
  reglas.remitentes.some((x) =>
    r.documento ? Boolean(x.documento && mismoDocumento(x.documento, r.documento)) : Boolean(!x.documento && x.nombre && r.nombre && normalizarNombre(x.nombre) === normalizarNombre(r.nombre)),
  );

/**
 * Remitentes que una persona descartó varias veces y que todavía no tienen regla. Solo los que Mercado Pago
 * identifica (en las transferencias bancarias no dice quién mandó). El contador decide si la agrega.
 */
export async function sugerenciasDeReglas(db: Db, clienteId: number): Promise<SugerenciaDeRegla[]> {
  const reglas = await reglasDe(db, clienteId);
  const filas = await db
    .select()
    .from(movimientos)
    .where(and(eq(movimientos.clienteId, clienteId), eq(movimientos.origen, 'manual'), eq(movimientos.estado, 'no_venta')))
    .orderBy(desc(movimientos.fecha));
  const grupos = new Map<string, { documento: string | null; nombre: string | null; motivos: string[] }>();
  for (const m of filas as Movimiento[]) {
    if (m.tipo === 'cvu' || (!m.pagadorDoc && !m.pagadorNombre)) continue;
    const documento = m.pagadorDoc?.replace(/\D/g, '') || null;
    const clave = documento ? `d:${documento.length === 11 ? documento.slice(2, 10).replace(/^0+/, '') : documento.replace(/^0+/, '')}` : `n:${normalizarNombre(m.pagadorNombre!)}`;
    const g = grupos.get(clave) ?? { documento, nombre: m.pagadorNombre, motivos: [] };
    g.motivos.push(m.motivo ?? 'otro');
    grupos.set(clave, g);
  }
  const resultado: SugerenciaDeRegla[] = [];
  for (const g of grupos.values()) {
    if (g.motivos.length < VECES_PARA_SUGERIR || yaCubierto(g, reglas)) continue;
    const cuenta = new Map<string, number>();
    for (const x of g.motivos) cuenta.set(x, (cuenta.get(x) ?? 0) + 1);
    const motivo = [...cuenta.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    resultado.push({ documento: g.documento, nombre: g.nombre, motivo, veces: g.motivos.length });
  }
  return resultado.sort((a, b) => b.veces - a.veces);
}
