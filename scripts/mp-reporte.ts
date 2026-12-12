/**
 * Prueba los reportes de cuenta de Mercado Pago, que incluyen movimientos
 * que no aparecen como "pagos" (por ejemplo, algunas transferencias).
 *
 *   npm run mp:reporte -- crear  [--tipo settlement_report|release_report] [--dias 30]
 *   npm run mp:reporte -- listar [--tipo ...]
 *   npm run mp:reporte -- bajar <archivo> [--tipo ...]
 *
 * La generación es asíncrona: crear, esperar unos minutos, listar y bajar.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { MercadoPago, type TipoReporte } from '../lib/mercadopago/client.js';

const args = process.argv.slice(2);
const opcion = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const accion = args[0];
const tipo = (opcion('tipo') ?? 'settlement_report') as TipoReporte;

async function main() {
  const mp = new MercadoPago(process.env.MP_ACCESS_TOKEN ?? 'inyectado-por-el-proxy');
  if (accion === 'crear') {
    const dias = Number(opcion('dias') ?? 30);
    const hasta = new Date();
    const desde = new Date(hasta.getTime() - dias * 86_400_000);
    console.dir(await mp.crearReporte(tipo, desde, hasta), { depth: 5 });
  } else if (accion === 'listar') {
    console.dir(await mp.listarReportes(tipo), { depth: 5 });
  } else if (accion === 'bajar' && args[1]) {
    const csv = await mp.descargarReporte(tipo, args[1]);
    mkdirSync('.secrets/mp', { recursive: true, mode: 0o700 });
    const destino = `.secrets/mp/${args[1]}`;
    writeFileSync(destino, csv, { mode: 0o600 });
    console.log(`Guardado en ${destino}. Primeras líneas (encabezado):`);
    console.log(csv.split('\n').slice(0, 1).join('\n'));
  } else {
    console.error('Uso: npm run mp:reporte -- crear|listar|bajar <archivo> [--tipo settlement_report|release_report]');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('ERROR:', e.message ?? e, e.cuerpo ?? '');
  process.exit(1);
});
