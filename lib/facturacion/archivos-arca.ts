/**
 * Las descargas de Mis Comprobantes tal como salen de ARCA: un .zip con el CSV adentro, con el CUIT
 * del emisor en el nombre (comprobantes_consulta_csv_emitidos_<pedido>_<CUIT>_<AAAAMMDD-HHMM>.zip).
 */
import { inflateRawSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, type Cliente } from '../db/schema';
import { importarHistorial } from '../clientes';
import { validarCuit, formatearCuit } from '../cuit';
import { leerMisComprobantes } from './mis-comprobantes';
import { fechaLegible } from './pdf';

const MAXIMO_DESCOMPRIMIDO = 10_000_000;

/** Los CSV que trae un .zip (guardados sin comprimir o con "deflate", que es lo habitual). */
export function csvDelZip(zip: Buffer): { nombre: string; contenido: Buffer }[] {
  const invalido = new Error('El .zip está dañado o no se puede leer');
  // El índice del .zip termina el archivo, seguido a lo sumo por un comentario de 64 KB.
  let fin = zip.length - 22;
  while (fin >= 0 && zip.readUInt32LE(fin) !== 0x06054b50) fin--;
  if (fin < 0) throw invalido;
  const cantidad = zip.readUInt16LE(fin + 10);
  let p = zip.readUInt32LE(fin + 16);
  const archivos: { nombre: string; contenido: Buffer }[] = [];
  for (let i = 0; i < Math.min(cantidad, 20); i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw invalido;
    const metodo = zip.readUInt16LE(p + 10);
    const comprimido = zip.readUInt32LE(p + 20);
    const largoNombre = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const nombre = zip.toString('utf8', p + 46, p + 46 + largoNombre);
    p += 46 + largoNombre + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    if (!/\.csv$/i.test(nombre)) continue;
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const datos = zip.subarray(inicio, inicio + comprimido);
    if (metodo !== 0 && metodo !== 8) throw invalido;
    const contenido = metodo === 8 ? inflateRawSync(datos, { maxOutputLength: MAXIMO_DESCOMPRIMIDO }) : datos;
    archivos.push({ nombre, contenido });
  }
  return archivos;
}

export function cuitDelNombre(nombre: string): string | null {
  return (nombre.match(/(?<!\d)\d{11}(?!\d)/g) ?? []).find(validarCuit) ?? null;
}

/** Cuándo se bajó de ARCA (hora de Argentina), si el nombre lo dice. */
export function fechaDelNombre(nombre: string): Date | null {
  const m = nombre.match(/(?<!\d)(20\d{2})(\d{2})(\d{2})-(\d{2})(\d{2})(?!\d)/);
  if (!m) return null;
  const fecha = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

export interface ResultadoArchivo {
  archivo: string;
  ok: boolean;
  mensaje: string;
}

/**
 * Importa cada archivo en el cliente que indica su nombre. Con `clienteId` (subida desde la ficha),
 * se rechaza el archivo de otro CUIT.
 */
export async function importarArchivos(
  db: Db,
  archivos: { nombre: string; contenido: Buffer }[],
  { usuarioId, clienteId }: { usuarioId: number | null; clienteId?: number },
): Promise<ResultadoArchivo[]> {
  const [fijo] = clienteId === undefined ? [] : await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (clienteId !== undefined && !fijo) throw new Error('Cliente inexistente');

  const resultados: ResultadoArchivo[] = [];
  for (const { nombre, contenido } of archivos) {
    try {
      const mensaje = await importarUno(db, nombre, contenido, fijo, usuarioId);
      resultados.push({ archivo: nombre, ok: true, mensaje });
    } catch (e) {
      resultados.push({ archivo: nombre, ok: false, mensaje: (e as Error).message });
    }
  }
  return resultados;
}

async function importarUno(db: Db, nombre: string, contenido: Buffer, fijo: Cliente | undefined, usuarioId: number | null) {
  // Los "recibidos" son compras: cargarlos como ventas inflaría la facturación.
  if (/recibidos/i.test(nombre)) throw new Error('Es de comprobantes recibidos: hay que bajar los emitidos');
  const cuit = cuitDelNombre(nombre);
  let cliente = fijo;
  if (fijo && cuit && cuit !== fijo.cuit) {
    throw new Error(`El archivo es del CUIT ${formatearCuit(cuit)}, no de ${fijo.nombre}`);
  }
  if (!cliente) {
    if (!cuit) throw new Error('El nombre no trae el CUIT: subilo desde la ficha del cliente');
    [cliente] = await db.select().from(clientes).where(eq(clientes.cuit, cuit));
    if (!cliente) throw new Error(`No hay ningún cliente con CUIT ${formatearCuit(cuit)}`);
  }

  const csvs = /\.zip$/i.test(nombre) ? csvDelZip(contenido).map((a) => a.contenido) : [contenido];
  if (!csvs.length) throw new Error('El .zip no trae ningún CSV');
  const leidos = csvs.map((c) => leerMisComprobantes(c.toString('utf8')));
  const filas = leidos.flatMap((l) => l.filas);
  const errores = leidos.flatMap((l) => l.errores);
  // Un archivo con encabezado y sin filas es válido: no hubo nada en el período.
  if (!filas.length && errores.length) throw new Error(errores[0]!.mensaje);

  const r = await importarHistorial(db, cliente.id, filas, usuarioId, {
    descargado: fechaDelNombre(nombre) ?? undefined,
    completo: errores.length === 0,
  });
  const fechas = filas.map((f) => f.fecha).sort();
  const rango = fechas.length ? `, del ${fechaLegible(fechas[0]!)} al ${fechaLegible(fechas.at(-1)!)}` : '';
  const fallas = errores.length
    ? ` ${errores.length} líneas no se pudieron leer (primera: línea ${errores[0]!.linea}, ${errores[0]!.mensaje}).`
    : '';
  return `${cliente.nombre}: ${r.importados} comprobantes nuevos (${r.repetidos} ya estaban)${rango}.${fallas}`;
}
