/**
 * Agrupa los movimientos de una cuenta por tipo, sin guardarlos. Sirve para comprobar qué deja ver
 * el permiso de cada cliente antes de importar nada.
 */
import { resumirPago } from './client';

export interface GrupoDeMovimientos {
  direccion: string;
  estado: string;
  tipoOperacion: string;
  medio: string;
  canal: string;
  cantidad: number;
  total: number;
}

export function agruparMovimientos(pagos: any[], miId: number): GrupoDeMovimientos[] {
  const grupos = new Map<string, GrupoDeMovimientos>();
  for (const r of pagos.map((p) => resumirPago(p, miId))) {
    const g = {
      direccion: r.direccion,
      estado: String(r.estado ?? '-'),
      tipoOperacion: String(r.tipoOperacion ?? '-'),
      medio: [r.tipoPago, r.medioPago].filter(Boolean).join(' · ') || '-',
      canal: [r.canal, r.subcanal].filter(Boolean).join(' · ') || '-',
    };
    const clave = Object.values(g).join('|');
    const actual = grupos.get(clave) ?? { ...g, cantidad: 0, total: 0 };
    actual.cantidad++;
    actual.total += Number(r.bruto ?? 0);
    grupos.set(clave, actual);
  }
  return [...grupos.values()].sort((a, b) => a.direccion.localeCompare(b.direccion) || b.cantidad - a.cantidad);
}
