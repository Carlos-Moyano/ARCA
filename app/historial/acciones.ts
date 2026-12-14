'use server';

import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../lib/db/index';
import { exigirUsuario } from '../../lib/web/sesion';
import { importarArchivos, type ResultadoArchivo } from '../../lib/facturacion/archivos-arca';

const MAXIMO = 5_000_000;

export async function subirHistorialAccion(
  clienteId: number | null,
  _previo: ResultadoArchivo[] | null,
  form: FormData,
): Promise<ResultadoArchivo[]> {
  const u = await exigirUsuario(['contador', 'colaborador']);
  const elegidos = form.getAll('archivos').filter((a): a is File => a instanceof File && a.size > 0);
  if (!elegidos.length) return [{ archivo: '', ok: false, mensaje: 'Elegí los archivos de Mis Comprobantes' }];
  if (elegidos.reduce((s, a) => s + a.size, 0) > MAXIMO) {
    return [{ archivo: '', ok: false, mensaje: 'Son demasiado grandes (máximo 5 MB en total): subilos de a pocos' }];
  }
  const archivos = await Promise.all(elegidos.map(async (a) => ({ nombre: a.name, contenido: Buffer.from(await a.arrayBuffer()) })));
  const resultados = await importarArchivos(await obtenerDb(), archivos, { usuarioId: u.id, clienteId: clienteId ?? undefined });
  revalidatePath('/');
  if (clienteId !== null) revalidatePath(`/clientes/${clienteId}`);
  return resultados;
}
