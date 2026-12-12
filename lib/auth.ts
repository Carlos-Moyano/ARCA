import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { and, eq, gt } from 'drizzle-orm';
import type { Db } from './db/index.js';
import { sesiones, usuarios, type Usuario } from './db/schema.js';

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

/** Valida email y contraseña y crea una sesión. Devuelve el token para la cookie. */
export async function iniciarSesion(db: Db, email: string, clave: string): Promise<string | null> {
  const [u] = await db.select().from(usuarios).where(eq(usuarios.email, email.trim().toLowerCase()));
  // Se verifica aunque no exista el usuario, para no revelar qué emails están registrados por el tiempo de respuesta.
  const ok = await verificarClave(clave, u?.hashClave ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
  if (!u || !u.activo || !ok) return null;
  const token = randomBytes(32).toString('base64url');
  await db.insert(sesiones).values({ id: hashToken(token), usuarioId: u.id, expira: new Date(Date.now() + DURACION_SESION_MS) });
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
