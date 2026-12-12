/**
 * Explora los movimientos de una cuenta de Mercado Pago para entender
 * qué tipos de cobro devuelve la API y cómo distinguir ventas de lo que no lo es.
 *
 *   npm run mp:explorar -- [--dias 60]
 *
 * Usa MP_ACCESS_TOKEN (en esta sesión lo inyecta el proxy; afuera, del archivo .env).
 * Guarda la respuesta completa en .secrets/mp/ (excluida de git) para analizarla.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { MercadoPago, resumirPago } from '../lib/mercadopago/client.js';

const args = process.argv.slice(2);
const i = args.indexOf('--dias');
const dias = i >= 0 ? Number(args[i + 1]) : 60;

async function main() {
  const mp = new MercadoPago(process.env.MP_ACCESS_TOKEN ?? 'inyectado-por-el-proxy');
  const yo = await mp.yo();
  console.log(`Cuenta: ${yo.id} (${yo.site_id})\n`);

  const hasta = new Date();
  const desde = new Date(hasta.getTime() - dias * 86_400_000);
  const pagos = await mp.buscarPagos(desde, hasta);
  console.log(`Pagos encontrados en los últimos ${dias} días: ${pagos.length}\n`);

  mkdirSync('.secrets/mp', { recursive: true, mode: 0o700 });
  const archivo = `.secrets/mp/pagos-${hasta.toISOString().slice(0, 10)}.json`;
  writeFileSync(archivo, JSON.stringify(pagos, null, 2), { mode: 0o600 });
  console.log(`Respuesta completa guardada en ${archivo}\n`);

  const resumen = pagos.map((p) => resumirPago(p, yo.id));

  // Agrupar por combinación de campos que podrían servir para clasificar
  const grupos = new Map<string, { cantidad: number; total: number; ejemplo: ReturnType<typeof resumirPago> }>();
  for (const r of resumen) {
    const clave = [r.direccion, r.estado, r.tipoOperacion, r.tipoPago, r.medioPago, r.canal ?? '-', r.subcanal ?? '-'].join(' | ');
    const g = grupos.get(clave) ?? { cantidad: 0, total: 0, ejemplo: r };
    g.cantidad++;
    g.total += Number(r.bruto ?? 0);
    grupos.set(clave, g);
  }

  console.log('dirección | estado | tipo de operación | tipo de pago | medio | canal | subcanal  →  cantidad · total bruto');
  console.log('-'.repeat(110));
  for (const [clave, g] of [...grupos].sort((a, b) => b[1].cantidad - a[1].cantidad)) {
    console.log(`${clave}  →  ${g.cantidad} · $${g.total.toFixed(2)}`);
  }

  console.log('\nUn ejemplo de cada grupo:');
  for (const [clave, g] of grupos) {
    console.log(`\n[${clave}]`);
    console.dir(g.ejemplo, { depth: 3 });
  }
}

main().catch((e) => {
  console.error('ERROR:', e.message ?? e, e.cuerpo ?? '');
  process.exit(1);
});
