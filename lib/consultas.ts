import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from './db/index';
import { clientes, comprobantes } from './db/schema';
import { fechaArca } from './arca/wsfe';

const TIPOS_RESTAN = [3, 8, 13, 53]; // notas de crédito

/** Fecha AAAAMMDD de hace 12 meses (inclusive). */
export function inicioDoceMeses(hoy = new Date()): string {
  const d = new Date(hoy);
  d.setFullYear(d.getFullYear() - 1);
  d.setDate(d.getDate() + 1);
  return fechaArca(d);
}

/** Clientes con su facturación de los últimos 12 meses y comprobantes con problemas. */
export async function tableroClientes(db: Db) {
  const desde = inicioDoceMeses();
  const neto = sql<string>`coalesce(sum(case when ${inArray(comprobantes.tipo, TIPOS_RESTAN)} then -${comprobantes.importe} else ${comprobantes.importe} end) filter (where ${comprobantes.estado} = 'emitido' and ${comprobantes.fecha} >= ${desde}), 0)`;
  const problemas = sql<number>`count(*) filter (where ${comprobantes.estado} in ('error', 'rechazado', 'emitiendo'))`;
  const pendientes = sql<number>`count(*) filter (where ${comprobantes.estado} = 'pendiente')`;
  const filas = await db
    .select({
      cliente: clientes,
      facturado12m: neto,
      problemas,
      pendientes,
    })
    .from(clientes)
    .leftJoin(comprobantes, eq(comprobantes.clienteId, clientes.id))
    .where(eq(clientes.activo, true))
    .groupBy(clientes.id)
    .orderBy(clientes.nombre);
  return filas.map((f) => ({ ...f, facturado12m: Number(f.facturado12m), problemas: Number(f.problemas), pendientes: Number(f.pendientes) }));
}

export async function comprobantesDeCliente(db: Db, clienteId: number, limite = 100) {
  return db
    .select()
    .from(comprobantes)
    .where(eq(comprobantes.clienteId, clienteId))
    .orderBy(desc(comprobantes.fecha), desc(comprobantes.id))
    .limit(limite);
}

/** Facturación neta por mes (AAAAMM) de cada cliente, desde una fecha AAAAMMDD. Sin clienteId, de todos. */
export async function facturadoPorClienteYMes(db: Db, desde: string, clienteId?: number) {
  const filas = await db
    .select({ cliente: comprobantes.clienteId, fecha: comprobantes.fecha, tipo: comprobantes.tipo, importe: comprobantes.importe })
    .from(comprobantes)
    .where(
      and(
        clienteId === undefined ? undefined : eq(comprobantes.clienteId, clienteId),
        eq(comprobantes.estado, 'emitido'),
        gte(comprobantes.fecha, desde),
      ),
    );
  const porCliente = new Map<number, Map<string, number>>();
  for (const f of filas) {
    let porMes = porCliente.get(f.cliente);
    if (!porMes) porCliente.set(f.cliente, (porMes = new Map()));
    const mes = f.fecha.slice(0, 6);
    const importe = TIPOS_RESTAN.includes(f.tipo) ? -Number(f.importe) : Number(f.importe);
    porMes.set(mes, (porMes.get(mes) ?? 0) + importe);
  }
  return porCliente;
}

export async function facturadoPorMes(db: Db, clienteId: number, desde: string) {
  return (await facturadoPorClienteYMes(db, desde, clienteId)).get(clienteId) ?? new Map<string, number>();
}

export async function facturadoDoceMeses(db: Db, clienteId: number) {
  const desde = inicioDoceMeses();
  const [r] = await db
    .select({
      total: sql<string>`coalesce(sum(case when ${inArray(comprobantes.tipo, TIPOS_RESTAN)} then -${comprobantes.importe} else ${comprobantes.importe} end), 0)`,
    })
    .from(comprobantes)
    .where(and(eq(comprobantes.clienteId, clienteId), eq(comprobantes.estado, 'emitido'), gte(comprobantes.fecha, desde)));
  return Number(r?.total ?? 0);
}
