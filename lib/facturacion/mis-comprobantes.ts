/**
 * Lee el CSV de "Mis Comprobantes" (emitidos) que se descarga de ARCA, para importar
 * el historial de los últimos 12 meses. El formato cambió con los años: se identifican
 * las columnas por nombre, no por posición, y se acepta ; o , como separador.
 */
export interface FilaMisComprobantes {
  fecha: string; // AAAAMMDD
  tipo: number;
  puntoVenta: number;
  numero: number;
  cae: string | null;
  docTipo: number;
  docNro: string;
  receptorNombre: string | null;
  importe: number;
}

export interface ResultadoLectura {
  filas: FilaMisComprobantes[];
  errores: { linea: number; mensaje: string }[];
}

const COLUMNAS = {
  fecha: ['fecha', 'fecha de emision'],
  tipo: ['tipo', 'tipo de comprobante'],
  puntoVenta: ['punto de venta'],
  numero: ['numero desde', 'nro desde', 'numero'],
  cae: ['cod. autorizacion', 'cod autorizacion', 'codigo de autorizacion', 'cae'],
  docTipo: ['tipo doc. receptor', 'tipo doc receptor', 'tipo de documento receptor'],
  docNro: ['nro. doc. receptor', 'nro doc receptor', 'numero de documento receptor'],
  receptorNombre: ['denominacion receptor'],
  importe: ['imp. total', 'imp total', 'importe total'],
} as const;

export function leerMisComprobantes(csv: string): ResultadoLectura {
  const lineas = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  // Algunas exportaciones traen un título antes del encabezado: buscamos la línea que tiene "fecha" y "tipo".
  const iEnc = lineas.findIndex((l) => /fecha/i.test(l) && /tipo/i.test(l));
  if (iEnc < 0) return { filas: [], errores: [{ linea: 1, mensaje: 'No encontré el encabezado del archivo' }] };
  const sep = (lineas[iEnc]!.match(/;/g)?.length ?? 0) >= (lineas[iEnc]!.match(/,/g)?.length ?? 0) ? ';' : ',';
  const encabezado = partir(lineas[iEnc]!, sep).map(normalizar);
  const indice = Object.fromEntries(
    Object.entries(COLUMNAS).map(([campo, nombres]) => [campo, encabezado.findIndex((h) => (nombres as readonly string[]).includes(h))]),
  ) as Record<keyof typeof COLUMNAS, number>;

  const faltan = (['fecha', 'tipo', 'puntoVenta', 'numero', 'importe'] as const).filter((c) => indice[c] < 0);
  if (faltan.length) {
    return { filas: [], errores: [{ linea: iEnc + 1, mensaje: `Faltan columnas: ${faltan.join(', ')}` }] };
  }

  const filas: FilaMisComprobantes[] = [];
  const errores: ResultadoLectura['errores'] = [];
  for (let i = iEnc + 1; i < lineas.length; i++) {
    const celdas = partir(lineas[i]!, sep);
    const valor = (c: keyof typeof COLUMNAS) => (indice[c] >= 0 ? (celdas[indice[c]] ?? '').trim() : '');
    try {
      const fecha = leerFecha(valor('fecha'));
      const tipo = parseInt(valor('tipo'), 10); // "11 - Factura C" → 11
      const puntoVenta = parseInt(valor('puntoVenta'), 10);
      const numero = parseInt(valor('numero'), 10);
      const importe = leerImporte(valor('importe'));
      if ([tipo, puntoVenta, numero].some((n) => !Number.isFinite(n))) throw new Error('tipo, punto de venta o número inválido');
      filas.push({
        fecha,
        tipo,
        puntoVenta,
        numero,
        cae: valor('cae') || null,
        docTipo: parseInt(valor('docTipo'), 10) || 99,
        docNro: valor('docNro').replace(/\D/g, '') || '0',
        receptorNombre: valor('receptorNombre') || null,
        // Las notas de crédito restan
        importe: [3, 8, 13, 53].includes(tipo) ? -Math.abs(importe) : importe,
      });
    } catch (e) {
      errores.push({ linea: i + 1, mensaje: (e as Error).message });
    }
  }
  return { filas, errores };
}

function partir(linea: string, sep: string): string[] {
  const celdas: string[] = [];
  let actual = '';
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i]!;
    if (ch === '"') {
      if (comillas && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else comillas = !comillas;
    } else if (ch === sep && !comillas) {
      celdas.push(actual);
      actual = '';
    } else actual += ch;
  }
  celdas.push(actual);
  return celdas;
}

function normalizar(s: string) {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

function leerFecha(s: string): string {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}${m[2]}${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}${m[2]}${m[1]}`;
  throw new Error(`fecha inválida: "${s}"`);
}

/** Acepta 1234.56, 1.234,56 y 1234,56. */
export function leerImporte(s: string): number {
  let v = s.replace(/[$\s]/g, '');
  if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`importe inválido: "${s}"`);
  return n;
}
