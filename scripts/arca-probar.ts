/**
 * Prueba de concepto contra ARCA.
 *
 *   npm run arca:probar                      → estado, ticket, puntos de venta, último número
 *   npm run arca:probar -- --cuit 20xxxxxxxxx → lo mismo para un CUIT representado (cliente que delegó)
 *   npm run arca:probar -- --emitir --pto 1   → además emite una Factura C de $100 a consumidor final
 *
 * En homologación los comprobantes no tienen validez fiscal.
 */
import 'dotenv/config';
import { configDesdeEntorno } from '../lib/arca/config.js';
import { obtenerTicket } from '../lib/arca/wsaa.js';
import { CONDICION_IVA, TIPO_CBTE, TIPO_DOC, Wsfe } from '../lib/arca/wsfe.js';
import { ErrorArca } from '../lib/arca/xml.js';

const args = process.argv.slice(2);
const opcion = (nombre: string) => {
  const i = args.indexOf(`--${nombre}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const config = configDesdeEntorno();
  const cuit = opcion('cuit') ?? config.cuitRepresentante;
  const emitir = args.includes('--emitir');
  const ptoVtaElegido = opcion('pto') ? Number(opcion('pto')) : undefined;
  const wsfe = new Wsfe(config);

  console.log(`Ambiente: ${config.ambiente} · Representante: ${config.cuitRepresentante} · Representado: ${cuit}\n`);

  paso('1. Estado de los servidores (FEDummy)');
  console.log(await wsfe.estado());

  paso('2. Ticket de acceso (WSAA)');
  const ticket = await obtenerTicket(config, 'wsfe');
  console.log(`OK, vence ${ticket.expiracion}`);

  paso('3. Puntos de venta para web services');
  const ptos = await wsfe.puntosDeVenta(cuit);
  console.log(ptos.length ? ptos : '(ninguno: en producción hay que crear uno tipo "RECE para aplicativo y web services")');

  paso('4. Condiciones de IVA del receptor (clase C)');
  console.log(await wsfe.condicionesIvaReceptor(cuit));

  const ptoVta = ptoVtaElegido ?? ptos.find((p) => !p.bloqueado && !p.fechaBaja)?.numero ?? 1;
  paso(`5. Último Factura C autorizado en el punto de venta ${ptoVta}`);
  const ultimo = await wsfe.ultimoAutorizado(cuit, ptoVta, TIPO_CBTE.facturaC);
  console.log(ultimo);

  if (!emitir) {
    console.log('\nListo. Para emitir una factura de prueba agregá --emitir.');
    return;
  }
  if (config.ambiente === 'produccion' && !args.includes('--confirmo-produccion')) {
    throw new Error('En producción la factura es real: agregá --confirmo-produccion si de verdad querés emitirla.');
  }

  paso('6. Emitir Factura C de $100 a consumidor final');
  const numero = ultimo + 1;
  const res = await wsfe.solicitarCAE(cuit, ptoVta, TIPO_CBTE.facturaC, [
    {
      concepto: 1,
      docTipo: TIPO_DOC.consumidorFinal,
      docNro: '0',
      numero,
      fecha: new Date(),
      importeTotal: 100,
      condicionIvaReceptor: CONDICION_IVA.consumidorFinal,
    },
  ]);
  console.dir(res, { depth: 5 });

  paso('7. Consultar el comprobante recién emitido');
  console.log(await wsfe.consultar(cuit, ptoVta, TIPO_CBTE.facturaC, numero));
}

function paso(titulo: string) {
  console.log(`\n— ${titulo}`);
}

main().catch((e) => {
  console.error('\nERROR:', e instanceof ErrorArca ? e.errores : e.message ?? e);
  process.exit(1);
});
