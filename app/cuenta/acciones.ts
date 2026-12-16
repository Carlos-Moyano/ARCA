'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerDb } from '../../lib/db/index';
import { cambiarClave } from '../../lib/auth';
import { COOKIE_SESION, usuarioActual } from '../../lib/web/sesion';

export interface EstadoClave {
  error?: string;
  ok?: string;
}

/** El usuario cambia su propia contraseña. Se cierran sus otras sesiones. */
export async function cambiarClaveAccion(_previo: EstadoClave, form: FormData): Promise<EstadoClave> {
  const u = await usuarioActual();
  if (!u) redirect('/login');
  const nueva = String(form.get('nueva') ?? '');
  if (nueva !== String(form.get('repetir') ?? '')) return { error: 'Las dos contraseñas nuevas no coinciden' };
  const forzado = u.cambiarClave;
  try {
    await cambiarClave(await obtenerDb(), u.id, String(form.get('actual') ?? ''), nueva, (await cookies()).get(COOKIE_SESION)?.value);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (forzado) redirect('/');
  return { ok: 'Contraseña cambiada. Se cerraron tus otras sesiones.' };
}
