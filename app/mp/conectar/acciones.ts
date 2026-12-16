'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerDb } from '../../../lib/db/index';
import { COOKIE_AUTORIZACION, configMp, iniciarConexion, MINUTOS_DE_LA_AUTORIZACION, RUTA_RETORNO } from '../../../lib/mercadopago/conexion';

/** El cliente apreta "Continuar": se deja un código en su navegador y se lo manda a autorizar en Mercado Pago. */
export async function iniciarConexionAccion(enlace: string) {
  const config = configMp();
  let destino: string;
  try {
    if (!config) throw new Error('Mercado Pago sin configurar');
    const { url, nonce } = await iniciarConexion(await obtenerDb(), config, enlace);
    (await cookies()).set(COOKIE_AUTORIZACION, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: RUTA_RETORNO,
      maxAge: MINUTOS_DE_LA_AUTORIZACION * 60,
    });
    destino = url;
  } catch (e) {
    destino = `/mp/listo?error=${encodeURIComponent((e as Error).message)}`;
  }
  redirect(destino);
}
