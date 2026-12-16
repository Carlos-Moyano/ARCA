import { obtenerDb } from '../../../../lib/db/index';
import { COOKIE_AUTORIZACION, completarConexion, configMp, RUTA_RETORNO } from '../../../../lib/mercadopago/conexion';
import { ErrorHttp } from '../../../../lib/http';

const leerCookie = (cabecera: string | null, nombre: string) =>
  cabecera
    ?.split(';')
    .map((c) => c.trim().split('='))
    .find(([k]) => k === nombre)?.[1];

/**
 * Vuelta de Mercado Pago después de autorizar. Es pública, pero solo conecta si el parámetro state (firmado por la app, de
 * corta vida) coincide con el código que quedó en la cookie del navegador que inició la autorización.
 */
export async function GET(req: Request) {
  const config = configMp();
  if (!config) return new Response('Mercado Pago sin configurar', { status: 503 });
  // La cookie se usa una sola vez: se borra en cualquier caso.
  const borrarCookie = `${COOKIE_AUTORIZACION}=; Path=${RUTA_RETORNO}; Max-Age=0; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
  const volver = (error?: string) =>
    new Response(null, {
      status: 303,
      headers: { Location: `${config.urlApp}/mp/listo${error ? `?error=${encodeURIComponent(error)}` : ''}`, 'Set-Cookie': borrarCookie },
    });

  const params = new URL(req.url).searchParams;
  const codigo = params.get('code');
  if (!codigo) return volver('No se autorizó la conexión.');
  try {
    await completarConexion(await obtenerDb(), config, {
      estado: params.get('state') ?? '',
      codigo,
      nonceDelNavegador: leerCookie(req.headers.get('cookie'), COOKIE_AUTORIZACION),
    });
  } catch (e) {
    console.error(`No se pudo conectar Mercado Pago: ${(e as Error).message}`);
    return volver(e instanceof ErrorHttp ? 'Mercado Pago rechazó la conexión. Probá de nuevo desde el enlace.' : (e as Error).message);
  }
  return volver();
}
