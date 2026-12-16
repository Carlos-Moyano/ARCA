import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obtenerDb } from '../db/index';
import { usuarioDeSesion } from '../auth';
import type { Usuario } from '../db/schema';

export const COOKIE_SESION = 'sesion';

export async function usuarioActual(): Promise<Usuario | null> {
  const db = await obtenerDb();
  const token = (await cookies()).get(COOKIE_SESION)?.value;
  return usuarioDeSesion(db, token);
}

/** Exige sesión iniciada. Con roles, exige además uno de ellos. */
export async function exigirUsuario(roles?: Usuario['rol'][]): Promise<Usuario> {
  const u = await usuarioActual();
  if (!u) redirect('/login');
  // Una contraseña que le generó otra persona se cambia antes de usar la app.
  if (u.cambiarClave) redirect('/cuenta');
  if (roles && !roles.includes(u.rol)) redirect(u.rol === 'cliente' && u.clienteId ? `/clientes/${u.clienteId}` : '/');
  return u;
}

/** El estudio ve todos los clientes; un usuario cliente, solo el suyo. */
export async function exigirAccesoCliente(clienteId: number): Promise<Usuario> {
  const u = await exigirUsuario();
  if (u.rol === 'cliente' && u.clienteId !== clienteId) redirect(u.clienteId ? `/clientes/${u.clienteId}` : '/login');
  return u;
}

export const esEstudio = (u: Usuario) => u.rol === 'contador' || u.rol === 'colaborador';
