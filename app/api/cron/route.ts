import { timingSafeEqual } from 'node:crypto';
import { obtenerDb } from '../../../lib/db/index';
import { procesarCola } from '../../../lib/facturacion/emision';
import { wsfeDeLaApp } from '../../../lib/arca/servicio';
import { avisosDelDia } from '../../../lib/categorias/alertas';
import { enviadorDeMail } from '../../../lib/mail';
import { resumenDeLaSemana } from '../../../lib/categorias/resumen';
import { enviarFacturasPendientes } from '../../../lib/facturacion/envio';
import { sincronizarPendientes } from '../../../lib/facturacion/sincronizacion';
import { configMp, mantenimientoMp } from '../../../lib/mercadopago/conexion';
import { importarPendientes } from '../../../lib/mercadopago/movimientos';
import { cierreDiario } from '../../../lib/mercadopago/cierre';

/**
 * Tareas periódicas. Lo llama el cron de Supabase (pg_cron + pg_net) cada pocos minutos con
 * el encabezado Authorization: Bearer <CRON_SECRET>. Hace el cierre diario de cobros, procesa la cola de emisión, manda las facturas
 * que esperan envío, una vez por día los avisos de tope y una vez por semana el resumen de la cartera.
 */
export async function POST(req: Request) {
  const secreto = process.env.CRON_SECRET;
  const recibido = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (!secreto || recibido.length !== secreto.length || !timingSafeEqual(Buffer.from(recibido), Buffer.from(secreto))) {
    return Response.json({ error: 'No autorizado' }, { status: 401 });
  }
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  const enviar = enviadorDeMail();
  // El cierre va antes de la cola: lo que crea se emite en esta misma pasada.
  const cierre = wsfe ? await cierreDiario(db, enviar) : null;
  // Después la cola, para que los avisos cuenten lo que se acaba de emitir.
  const cola = wsfe ? await procesarCola(db, wsfe) : null;
  // Antes de los avisos, para que cuenten también lo facturado por fuera.
  const historial = wsfe ? await sincronizarPendientes(db, wsfe) : null;
  const facturas = enviar ? await enviarFacturasPendientes(db, enviar) : null;
  const avisos = enviar ? await avisosDelDia(db, enviar) : null;
  const resumen = enviar ? await resumenDeLaSemana(db, enviar) : null;
  const mp = configMp();
  const mercadoPago = mp ? await mantenimientoMp(db, mp, enviar) : null;
  // Después del mantenimiento, para usar los permisos recién renovados.
  const movimientos = mp ? await importarPendientes(db, mp) : null;
  if (!wsfe) return Response.json({ error: 'ARCA sin configurar', cierre, facturas, avisos, resumen, mercadoPago, movimientos }, { status: 503 });
  return Response.json({ cierre, cola, historial, facturas, avisos, resumen, mercadoPago, movimientos });
}
