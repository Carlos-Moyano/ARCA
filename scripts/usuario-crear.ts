/**
 * Crea el primer usuario (contador). Muestra la contraseña generada una sola vez.
 *   npm run usuario:crear -- --email vos@ejemplo.com --nombre "Carlos" [--rol contador]
 */
import 'dotenv/config';
import { obtenerDb } from '../lib/db/index';
import { usuarios, ROLES, type Rol } from '../lib/db/schema';
import { generarClave, hashearClave } from '../lib/auth';

const args = process.argv.slice(2);
const opcion = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const email = opcion('email')?.trim().toLowerCase();
  const nombre = opcion('nombre')?.trim();
  const rol = (opcion('rol') ?? 'contador') as Rol;
  if (!email || !nombre || !ROLES.includes(rol) || rol === 'cliente') {
    console.error('Uso: npm run usuario:crear -- --email <email> --nombre "<nombre>" [--rol contador|colaborador]');
    process.exit(1);
  }
  const db = await obtenerDb();
  const clave = generarClave();
  await db.insert(usuarios).values({ email, nombre, rol, hashClave: await hashearClave(clave) });
  console.log(`Usuario ${email} creado (${rol}). Contraseña: ${clave}`);
  process.exit(0);
}

main().catch((e) => {
  console.error('ERROR:', e.message ?? e);
  process.exit(1);
});
