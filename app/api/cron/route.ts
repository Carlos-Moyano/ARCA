import { timingSafeEqual } from 'node:crypto';
import { obtenerDb } from '../../../lib/db/index';
import { procesarCola } from '../../../lib/facturacion/emision';
import { wsfeDeLaApp } from '../../../lib/arca/servicio';

/**
 * Tareas periódicas. Lo llama el cron de Supabase (pg_cron + pg_net) cada pocos minutos con
 * el encabezado Authorization: Bearer <CRON_SECRET>. Hoy: procesar la cola de emisión.
 */
export async function POST(req: Request) {
  const secreto = process.env.CRON_SECRET;
  const recibido = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (!secreto || recibido.length !== secreto.length || !timingSafeEqual(Buffer.from(recibido), Buffer.from(secreto))) {
    return Response.json({ error: 'No autorizado' }, { status: 401 });
  }
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  if (!wsfe) return Response.json({ error: 'ARCA sin configurar' }, { status: 503 });
  const cola = await procesarCola(db, wsfe);
  return Response.json({ cola });
}
