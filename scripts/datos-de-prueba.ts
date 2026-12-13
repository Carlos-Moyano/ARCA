/**
 * Carga datos inventados en la base local de desarrollo (.data/) para ver las pantallas.
 *   npx tsx scripts/datos-de-prueba.ts
 * Entrar con prueba@example.test / solo-para-desarrollo-local
 */
import { obtenerDb } from '../lib/db/index';
import { comprobantes, usuarios } from '../lib/db/schema';
import { hashearClave } from '../lib/auth';
import { crearCliente } from '../lib/clientes';
import { sumarMeses } from '../lib/categorias/ficha';
import { fechaArca } from '../lib/arca/wsfe';

async function main() {
  if (process.env.DATABASE_URL) throw new Error('Solo para la base local: sacá DATABASE_URL.');
  const db = await obtenerDb();
  await db.insert(usuarios).values({
    email: 'prueba@example.test',
    nombre: 'Usuario de prueba',
    rol: 'contador',
    hashClave: await hashearClave('solo-para-desarrollo-local'),
  });
  const c = await crearCliente(db, { cuit: '20398616708', nombre: 'Cliente de prueba', categoria: 'C', puntoVenta: 1 }, null);
  const actual = fechaArca(new Date()).slice(0, 6);
  // Once meses completos de ventas que van creciendo.
  await db.insert(comprobantes).values(
    Array.from({ length: 11 }, (_, i) => ({
      clienteId: c.id,
      tipo: 11,
      puntoVenta: 1,
      numero: i + 1,
      fecha: `${sumarMeses(actual, i - 11)}10`,
      concepto: 2,
      docTipo: 99,
      docNro: '0',
      condicionIvaReceptor: 5,
      importe: String(1_400_000 + i * 120_000),
      estado: 'emitido' as const,
      origen: 'importado' as const,
    })),
  );
  console.log(`Listo: cliente de prueba ${c.id}.`);
  process.exit(0);
}

main().catch((e) => {
  console.error('ERROR:', e.message ?? e);
  process.exit(1);
});
