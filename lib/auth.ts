import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { and, eq, gt, lt, ne } from 'drizzle-orm';
import type { Db } from './db/index';
import { sesiones, usuarios, type Usuario } from './db/schema';
import { registrar } from './auditoria';
import { anotarFallo, limpiarFallos, verificarLimite } from './limite';

const scrypt = promisify(scryptCb) as (clave: string, sal: Buffer, largo: number) => Promise<Buffer>;

export const DURACION_SESION_MS = 30 * 24 * 60 * 60 * 1000;

/** Hash de contraseña con scrypt y sal aleatoria. Formato: scrypt$<sal>$<hash> en base64. */
export async function hashearClave(clave: string): Promise<string> {
  const sal = randomBytes(16);
  const hash = await scrypt(clave, sal, 64);
  return `scrypt$${sal.toString('base64')}$${hash.toString('base64')}`;
}

export async function verificarClave(clave: string, guardado: string): Promise<boolean> {
  const [alg, salB64, hashB64] = guardado.split('$');
  if (alg !== 'scrypt' || !salB64 || !hashB64) return false;
  const esperado = Buffer.from(hashB64, 'base64');
  const calculado = await scrypt(clave, Buffer.from(salB64, 'base64'), esperado.length);
  return timingSafeEqual(esperado, calculado);
}

export function generarClave(): string {
  return randomBytes(9).toString('base64url');
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const LARGO_MINIMO_CLAVE = 10;

/**
 * Valida email y contraseña y crea una sesión. Devuelve el token para la cookie, o null si no coinciden.
 * Lanza DemasiadosIntentos si la cuenta está bloqueada por fallos repetidos (ver lib/limite.ts).
 */
export async function iniciarSesion(db: Db, email: string, clave: string, ahora = new Date()): Promise<string | null> {
  await verificarLimite(db, email, ahora);
  const [u] = await db.select().from(usuarios).where(eq(usuarios.email, email.trim().toLowerCase()));
  // Se verifica aunque no exista el usuario, para no revelar qué emails están registrados por el tiempo de respuesta.
  const ok = await verificarClave(clave, u?.hashClave ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
  if (!u || !u.activo || !ok) {
    // Se cuenta igual si el email no existe: así tampoco se distingue por el bloqueo.
    if (await anotarFallo(db, email, ahora)) {
      await registrar(db, { accion: 'login.bloqueado', entidad: 'usuario', entidadId: u?.id ?? null, detalle: { email: email.trim().toLowerCase().slice(0, 254) } });
    }
    return null;
  }
  await limpiarFallos(db, email);
  const token = randomBytes(32).toString('base64url');
  await db.insert(sesiones).values({ id: hashToken(token), usuarioId: u.id, expira: new Date(ahora.getTime() + DURACION_SESION_MS) });
  await registrar(db, { usuarioId: u.id, accion: 'login.ok', entidad: 'usuario', entidadId: u.id });
  return token;
}

export async function usuarioDeSesion(db: Db, token: string | undefined): Promise<Usuario | null> {
  if (!token) return null;
  const [fila] = await db
    .select({ u: usuarios })
    .from(sesiones)
    .innerJoin(usuarios, eq(usuarios.id, sesiones.usuarioId))
    .where(and(eq(sesiones.id, hashToken(token)), gt(sesiones.expira, new Date()), eq(usuarios.activo, true)));
  return fila?.u ?? null;
}

export async function cerrarSesion(db: Db, token: string | undefined) {
  if (token) await db.delete(sesiones).where(eq(sesiones.id, hashToken(token)));
}

/** Borra las sesiones vencidas (nadie más las usa). Lo llama el cron. */
export async function limpiarSesionesVencidas(db: Db, ahora = new Date()) {
  await db.delete(sesiones).where(lt(sesiones.expira, ahora));
}

export function validarClaveNueva(clave: string) {
  if (clave.length < LARGO_MINIMO_CLAVE) throw new Error(`La contraseña tiene que tener al menos ${LARGO_MINIMO_CLAVE} caracteres`);
  if (clave.length > 200) throw new Error('La contraseña es demasiado larga');
}

/**
 * El propio usuario cambia su contraseña: pide la actual y cierra todas sus otras sesiones (la que está usando sigue).
 */
export async function cambiarClave(db: Db, usuarioId: number, actual: string, nueva: string, tokenActual: string | undefined) {
  validarClaveNueva(nueva);
  const [u] = await db.select().from(usuarios).where(eq(usuarios.id, usuarioId));
  if (!u || !(await verificarClave(actual, u.hashClave))) throw new Error('La contraseña actual no es correcta');
  if (actual === nueva) throw new Error('La contraseña nueva tiene que ser distinta de la actual');
  await db.update(usuarios).set({ hashClave: await hashearClave(nueva), cambiarClave: false }).where(eq(usuarios.id, usuarioId));
  await db
    .delete(sesiones)
    .where(and(eq(sesiones.usuarioId, usuarioId), tokenActual ? ne(sesiones.id, hashToken(tokenActual)) : undefined));
  await registrar(db, { usuarioId, accion: 'usuario.clave_cambiada', entidad: 'usuario', entidadId: usuarioId });
}

/**
 * El contador le da a un usuario una contraseña nueva: se genera acá, se le muestra una sola vez al contador, cierra todas
 * las sesiones de ese usuario y le exige cambiarla al entrar.
 */
export async function restablecerClave(db: Db, usuarioId: number, porUsuarioId: number): Promise<string> {
  const [u] = await db.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.id, usuarioId));
  if (!u) throw new Error('Usuario inexistente');
  const clave = generarClave();
  await db.update(usuarios).set({ hashClave: await hashearClave(clave), cambiarClave: true }).where(eq(usuarios.id, usuarioId));
  await db.delete(sesiones).where(eq(sesiones.usuarioId, usuarioId));
  await limpiarFallos(db, (await db.select({ e: usuarios.email }).from(usuarios).where(eq(usuarios.id, usuarioId)))[0]!.e);
  await registrar(db, { usuarioId: porUsuarioId, accion: 'usuario.clave_restablecida', entidad: 'usuario', entidadId: usuarioId });
  return clave;
}

/**
 * Da de baja (o de alta) a un usuario y, al dar de baja, cierra sus sesiones. No se puede dar de baja al último contador
 * activo ni a uno mismo: nadie podría volver a entrar a configurar.
 */
export async function cambiarActivo(db: Db, usuarioId: number, activo: boolean, porUsuarioId: number) {
  const [u] = await db.select().from(usuarios).where(eq(usuarios.id, usuarioId));
  if (!u) throw new Error('Usuario inexistente');
  if (!activo) {
    if (u.id === porUsuarioId) throw new Error('No podés dar de baja tu propio usuario');
    if (u.rol === 'contador') {
      const otros = await db.select({ id: usuarios.id }).from(usuarios).where(and(eq(usuarios.rol, 'contador'), eq(usuarios.activo, true), ne(usuarios.id, u.id)));
      if (!otros.length) throw new Error('Tiene que quedar al menos un contador activo');
    }
  }
  await db.update(usuarios).set({ activo }).where(eq(usuarios.id, usuarioId));
  if (!activo) await db.delete(sesiones).where(eq(sesiones.usuarioId, usuarioId));
  await registrar(db, { usuarioId: porUsuarioId, accion: activo ? 'usuario.alta' : 'usuario.baja', entidad: 'usuario', entidadId: usuarioId });
}
