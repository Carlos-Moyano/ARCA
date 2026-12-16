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
import { importarClienteAhora, importarPendientes } from '../../../lib/mercadopago/movimientos';
import { cierreDiario } from '../../../lib/mercadopago/cierre';
import { limpiarSesionesVencidas } from '../../../lib/auth';
import { limpiarIntentosViejos } from '../../../lib/limite';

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
  const inicio = Date.now();
  // El cron corta a los 120 s. Cada paso empieza solo si queda tiempo para él; lo que se saltea corre en la próxima vuelta
  // (cada 10 minutos), así que lo importante (cierre y cola) no queda detrás de lo que puede esperar.
  const omitidos: string[] = [];
  const conTiempo = (paso: string, hastaSegundo: number) => {
    if (Date.now() - inicio < hastaSegundo * 1000) return true;
    omitidos.push(paso);
    return false;
  };
  const db = await obtenerDb();
  // Lo que ya no sirve de los accesos: sesiones vencidas e intentos fallidos viejos.
  await limpiarSesionesVencidas(db);
  await limpiarIntentosViejos(db);
  const wsfe = await wsfeDeLaApp(db);
  const enviar = enviadorDeMail();
  // Primero lo que viene de afuera, para que el cierre decida con datos frescos: las devoluciones y los permisos de Mercado
  // Pago, y lo que el cliente facturó por otro lado (si no, el cierre no vería esas facturas y fecharía hacia atrás).
  const mp = configMp();
  const mercadoPago = mp && conTiempo('mantenimientoMp', 40) ? await mantenimientoMp(db, mp, enviar) : null;
  const movimientos = mp && conTiempo('movimientos', 50) ? await importarPendientes(db, mp) : null;
  const historial = wsfe && conTiempo('historial', 60) ? await sincronizarPendientes(db, wsfe) : null;
  // Después el cierre, que antes de cerrar a cada cliente vuelve a traer sus cobros: una devolución de hace minutos se ve.
  const cierre = wsfe && conTiempo('cierre', 80) ? await cierreDiario(db, enviar, new Date(), mp ? async (c) => void (await importarClienteAhora(db, mp, c.id)) : undefined) : null;
  // La cola después del cierre: lo que crea se emite en esta misma pasada.
  const cola = wsfe && conTiempo('cola', 95) ? await procesarCola(db, wsfe) : null;
  const facturas = enviar && conTiempo('facturas', 100) ? await enviarFacturasPendientes(db, enviar) : null;
  const avisos = enviar && conTiempo('avisos', 105) ? await avisosDelDia(db, enviar) : null;
  const resumen = enviar && conTiempo('resumen', 108) ? await resumenDeLaSemana(db, enviar) : null;
  if (!wsfe) return Response.json({ error: 'ARCA sin configurar', cierre, facturas, avisos, resumen, mercadoPago, movimientos, omitidos }, { status: 503 });
  return Response.json({ cierre, cola, historial, facturas, avisos, resumen, mercadoPago, movimientos, omitidos });
}
