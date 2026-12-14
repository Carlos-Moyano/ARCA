import { obtenerDb } from '../../../../lib/db/index';
import { conectar, configMp, leerEstado } from '../../../../lib/mercadopago/conexion';
import { ErrorHttp } from '../../../../lib/http';

/**
 * Vuelta de Mercado Pago después de autorizar. Es pública: quien autoriza es el cliente, y el
 * parámetro state (firmado por la app) dice a qué cliente corresponde.
 */
export async function GET(req: Request) {
  const config = configMp();
  if (!config) return new Response('Mercado Pago sin configurar', { status: 503 });
  const volver = (error?: string) =>
    Response.redirect(`${config.urlApp}/mp/listo${error ? `?error=${encodeURIComponent(error)}` : ''}`, 303);

  const params = new URL(req.url).searchParams;
  const clienteId = leerEstado(params.get('state') ?? '', config.secreto);
  if (clienteId === null) return volver('El enlace venció. Pedí uno nuevo al estudio.');
  const codigo = params.get('code');
  if (!codigo) return volver('No se autorizó la conexión.');
  try {
    await conectar(await obtenerDb(), config, { clienteId, codigo });
  } catch (e) {
    console.error(`No se pudo conectar Mercado Pago del cliente ${clienteId}: ${(e as Error).message}`);
    return volver(e instanceof ErrorHttp ? 'Mercado Pago rechazó la conexión. Probá de nuevo desde el enlace.' : (e as Error).message);
  }
  return volver();
}
