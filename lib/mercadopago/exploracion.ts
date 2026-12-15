/**
 * Agrupa los movimientos de una cuenta por tipo, sin guardarlos. Sirve para comprobar qué deja ver
 * el permiso de cada cliente antes de importar nada.
 */
import { enmascarar, resumirPago } from './client';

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

/**
 * Todos los datos que manda Mercado Pago de un cobro, uno por línea, para buscar dónde viene cada
 * cosa. Los números largos y los mails van tapados, para poder compartir la pantalla.
 */
export function datosDelPago(pago: unknown, ruta = ''): { campo: string; valor: string }[] {
  if (pago === null || pago === undefined || pago === '') return [];
  if (typeof pago === 'object') {
    return Object.entries(pago).flatMap(([clave, v]) => datosDelPago(v, ruta ? `${ruta}.${clave}` : clave));
  }
  const texto = String(pago);
  const valor = texto.includes('@') ? enmascarar(texto)! : texto.replace(/\d{7,}/g, (n) => enmascarar(n)!);
  return [{ campo: ruta, valor }];
}
