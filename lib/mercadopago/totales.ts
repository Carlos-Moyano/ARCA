import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { movimientos, type EstadoMovimiento, type Movimiento } from '../db/schema';
import { fechaArca } from '../arca/wsfe';

export function movimientosDe(db: Db, clienteId: number) {
  return db.select().from(movimientos).where(eq(movimientos.clienteId, clienteId)).orderBy(desc(movimientos.fecha));
}

/** Lo que se descontó por impuestos: en lo recibido por CVU, la retención de Ingresos Brutos. */
export function retencionDe(m: Pick<Movimiento, 'bruto' | 'neto' | 'comisiones'>): number {
  return Math.max(0, Math.round((Number(m.bruto) - Number(m.neto) - Number(m.comisiones)) * 100) / 100);
}

export type TotalesDelMes = { mes: string } & Record<EstadoMovimiento, number>;

/** Por mes y clasificación, sin lo devuelto. */
export function totalesPorMes(lista: Movimiento[]): TotalesDelMes[] {
  const meses = new Map<string, TotalesDelMes>();
  for (const m of lista) {
    if (m.estadoMp !== 'approved') continue;
    const mes = fechaArca(m.fecha).slice(0, 6);
    const t = meses.get(mes) ?? { mes, venta: 0, pendiente: 0, no_venta: 0 };
    t[m.estado] += Number(m.bruto) - Number(m.devuelto);
    meses.set(mes, t);
  }
  return [...meses.values()].sort((a, b) => b.mes.localeCompare(a.mes));
}
