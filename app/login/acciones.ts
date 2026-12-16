'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerDb } from '../../lib/db/index';
import { cerrarSesion, DURACION_SESION_MS, iniciarSesion } from '../../lib/auth';
import { DemasiadosIntentos } from '../../lib/limite';
import { COOKIE_SESION } from '../../lib/web/sesion';

export interface EstadoLogin {
  error: string | null;
  email: string;
}

export async function iniciarSesionAccion(_previo: EstadoLogin, form: FormData): Promise<EstadoLogin> {
  const db = await obtenerDb();
  const email = String(form.get('email') ?? '');
  let token: string | null;
  try {
    token = await iniciarSesion(db, email, String(form.get('clave') ?? ''));
  } catch (e) {
    if (e instanceof DemasiadosIntentos) {
      return { error: 'Demasiados intentos fallidos. Esperá unos minutos antes de volver a probar.', email };
    }
    throw e;
  }
  if (!token) return { error: 'Email o contraseña incorrectos', email: String(form.get('email') ?? '') };
  (await cookies()).set(COOKIE_SESION, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_SESION_MS / 1000,
  });
  redirect('/');
}

export async function cerrarSesionAccion() {
  const jar = await cookies();
  await cerrarSesion(await obtenerDb(), jar.get(COOKIE_SESION)?.value);
  jar.delete(COOKIE_SESION);
  redirect('/login');
}
