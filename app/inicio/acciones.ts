'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from 'drizzle-orm';
import { obtenerDb } from '../../lib/db/index';
import { usuarios } from '../../lib/db/schema';
import { DURACION_SESION_MS, hashearClave, iniciarSesion } from '../../lib/auth';
import { COOKIE_SESION } from '../../lib/web/sesion';
import { registrar } from '../../lib/auditoria';

/** Crea el primer usuario (contador). Solo funciona mientras no exista ningún usuario. */
export async function crearPrimerUsuarioAccion(_previo: string | null, form: FormData): Promise<string | null> {
  const nombre = String(form.get('nombre') ?? '').trim();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const clave = String(form.get('clave') ?? '');
  if (!nombre || !email) return 'Completá nombre y email';
  if (clave.length < 10) return 'La contraseña tiene que tener al menos 10 caracteres';
  const db = await obtenerDb();
  const hash = await hashearClave(clave);
  // Inserta solo si la tabla está vacía, en una sola sentencia (evita que dos personas lo hagan a la vez).
  const creados = await db.execute(sql`
    insert into ${usuarios} (email, nombre, rol, hash_clave)
    select ${email}, ${nombre}, 'contador', ${hash}
    where not exists (select 1 from ${usuarios})
    returning id`);
  const filas = (creados as unknown as { rows?: unknown[] }).rows ?? (creados as unknown as unknown[]);
  if (!filas.length) return 'Ya hay usuarios creados: ingresá desde la pantalla de login';
  await registrar(db, { accion: 'usuario.primer_contador', entidad: 'usuario', detalle: { email } });
  const token = await iniciarSesion(db, email, clave);
  (await cookies()).set(COOKIE_SESION, token!, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_SESION_MS / 1000,
  });
  redirect('/configuracion');
}
