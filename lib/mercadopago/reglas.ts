/**
 * Reglas con las que se propone si un cobro es venta. Cada cliente puede ajustarlas; sin ajustes rigen las
 * iniciales. Es solo una propuesta: después se corrige a mano. Ver docs/mercadopago.md.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { movimientos, reglasCobros, remitentesExcluidos, type EstadoMovimiento, type Movimiento, type TipoCobro } from '../db/schema';
import { documentoCorresponde } from './conexion';

export const TIPOS_DE_VENTA_INICIALES: TipoCobro[] = ['qr', 'point', 'link'];

/** Por qué algo que entró a la cuenta no es una venta: lo que se elige al marcarlo y al excluir a un remitente. */
export const MOTIVOS_DE_REMITENTE: Record<string, string> = {
  cuenta_propia: 'Cuenta propia',
  prestamo: 'Préstamo',
  reintegro: 'Reintegro',
  familiar: 'Familiar o amigo',
  otro: 'Otro',
};

/** Texto de cada motivo con el que algo queda como no venta, sea por una regla o por una persona. */
export const MOTIVOS: Record<string, string> = {
  remitente_excluido: 'Remitente excluido',
  monto_minimo: 'Bajo el monto mínimo',
  ...MOTIVOS_DE_REMITENTE,
};

export type Reglas = {
  montoMinimo: number | null;
  tiposVenta: TipoCobro[];
  remitentes: { documento: string | null; nombre: string | null }[];
};

export const REGLAS_INICIALES: Reglas = { montoMinimo: null, tiposVenta: TIPOS_DE_VENTA_INICIALES, remitentes: [] };

export type DatosDelCobro = { tipo: TipoCobro; bruto: number; documento?: string | null; nombre?: string | null };

const soloDigitos = (s: string) => s.replace(/\D/g, '');

/** Minúsculas, sin tildes ni espacios de más: "  JUAN  Pérez" y "juan perez" son el mismo nombre. */
export function normalizarNombre(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Un mismo documento: iguales, o un CUIT contra el DNI que lleva adentro. */
export function mismoDocumento(a: string, b: string): boolean {
  const x = soloDigitos(a);
  const y = soloDigitos(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const dni = (cuit: string) => Number(cuit.slice(2, 10));
  if (x.length === 11 && y.length <= 8) return dni(x) === Number(y);
  if (y.length === 11 && x.length <= 8) return dni(y) === Number(x);
  return false;
}

/** En orden: cuenta propia, remitente excluido, monto mínimo, tipo de cobro. Lo que no encaja queda a confirmar. */
export function clasificar(cobro: DatosDelCobro, reglas: Reglas, cuit: string): { estado: EstadoMovimiento; motivo: string | null } {
  if (documentoCorresponde(cobro.documento ?? undefined, cuit)) return { estado: 'no_venta', motivo: 'cuenta_propia' };
  const nombre = cobro.nombre ? normalizarNombre(cobro.nombre) : '';
  for (const r of reglas.remitentes) {
    const porDocumento = Boolean(r.documento && cobro.documento && mismoDocumento(r.documento, cobro.documento));
    const porNombre = Boolean(!r.documento && r.nombre && nombre && normalizarNombre(r.nombre) === nombre);
    if (porDocumento || porNombre) return { estado: 'no_venta', motivo: 'remitente_excluido' };
  }
  if (reglas.montoMinimo !== null && cobro.bruto < reglas.montoMinimo) return { estado: 'no_venta', motivo: 'monto_minimo' };
  if (reglas.tiposVenta.includes(cobro.tipo)) return { estado: 'venta', motivo: null };
  return { estado: 'pendiente', motivo: null };
}

export async function reglasDe(db: Db, clienteId: number): Promise<Reglas> {
  const [fila] = await db.select().from(reglasCobros).where(eq(reglasCobros.clienteId, clienteId));
  const remitentes = await db.select().from(remitentesExcluidos).where(eq(remitentesExcluidos.clienteId, clienteId));
  return {
    montoMinimo: fila?.montoMinimo != null ? Number(fila.montoMinimo) : null,
    tiposVenta: fila?.tiposVenta ?? TIPOS_DE_VENTA_INICIALES,
    remitentes: remitentes.map((r) => ({ documento: r.documento, nombre: r.nombre })),
  };
}

export async function guardarAjustes(db: Db, clienteId: number, ajustes: { montoMinimo: number | null; tiposVenta: TipoCobro[] }) {
  const valores = {
    montoMinimo: ajustes.montoMinimo === null ? null : ajustes.montoMinimo.toFixed(2),
    tiposVenta: ajustes.tiposVenta,
    actualizado: new Date(),
  };
  await db
    .insert(reglasCobros)
    .values({ clienteId, ...valores })
    .onConflictDoUpdate({ target: reglasCobros.clienteId, set: valores });
}

export async function agregarRemitente(
  db: Db,
  clienteId: number,
  r: { documento?: string; nombre?: string; motivo: string },
) {
  const documento = r.documento ? soloDigitos(r.documento) : '';
  const nombre = r.nombre?.trim().replace(/\s+/g, ' ') ?? '';
  if (!documento && !nombre) throw new Error('Indicá el documento o el nombre del remitente');
  if (documento && ![7, 8, 11].includes(documento.length)) throw new Error('El documento debe ser un DNI (7 u 8 números) o un CUIT (11)');
  if (!(r.motivo in MOTIVOS_DE_REMITENTE)) throw new Error('Elegí un motivo de la lista');
  const [creado] = await db
    .insert(remitentesExcluidos)
    .values({ clienteId, documento: documento || null, nombre: nombre || null, motivo: r.motivo })
    .returning();
  return creado!;
}

export async function quitarRemitente(db: Db, clienteId: number, id: number) {
  await db.delete(remitentesExcluidos).where(and(eq(remitentesExcluidos.id, id), eq(remitentesExcluidos.clienteId, clienteId)));
}

export const remitentesDe = (db: Db, clienteId: number) =>
  db.select().from(remitentesExcluidos).where(eq(remitentesExcluidos.clienteId, clienteId)).orderBy(remitentesExcluidos.id);

/** Rehace la propuesta de lo que no se corrigió a mano. Devuelve cuántos cobros cambiaron. */
export async function reaplicar(db: Db, clienteId: number, cuit: string): Promise<number> {
  const reglas = await reglasDe(db, clienteId);
  const filas = await db
    .select()
    .from(movimientos)
    .where(and(eq(movimientos.clienteId, clienteId), eq(movimientos.origen, 'regla')));
  let cambiados = 0;
  for (const m of filas as Movimiento[]) {
    const c = clasificar({ tipo: m.tipo, bruto: Number(m.bruto), documento: m.pagadorDoc, nombre: m.pagadorNombre }, reglas, cuit);
    if (c.estado === m.estado && c.motivo === m.motivo) continue;
    await db.update(movimientos).set({ ...c, actualizado: new Date() }).where(eq(movimientos.id, m.id));
    cambiados++;
  }
  return cambiados;
}
