import forge from 'node-forge';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENDPOINTS, type ConfigArca, type Servicio } from './config.js';
import { postSoap } from '../http.js';
import { cuerpoSoap, ErrorArca, parsearXml } from './xml.js';

/** Ticket de acceso (TA) que entrega el WSAA. Vale 12 horas. */
export interface TicketAcceso {
  token: string;
  sign: string;
  expiracion: string; // ISO
}

/** Arma el pedido de ticket (TRA) para un servicio. */
export function armarTRA(servicio: Servicio, ahora = new Date()): string {
  const generacion = new Date(ahora.getTime() - 10 * 60_000);
  const expiracion = new Date(ahora.getTime() + 10 * 60_000);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<loginTicketRequest version="1.0">' +
    '<header>' +
    `<uniqueId>${Math.floor(ahora.getTime() / 1000)}</uniqueId>` +
    `<generationTime>${isoSinMs(generacion)}</generationTime>` +
    `<expirationTime>${isoSinMs(expiracion)}</expirationTime>` +
    '</header>' +
    `<service>${servicio}</service>` +
    '</loginTicketRequest>'
  );
}

/** Firma el TRA como CMS (PKCS#7 SignedData con el contenido incluido) y lo devuelve en base64. */
export function firmarTRA(tra: string, certificadoPem: string, clavePrivadaPem: string): string {
  const cert = forge.pki.certificateFromPem(certificadoPem);
  const clave = forge.pki.privateKeyFromPem(clavePrivadaPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, 'utf8');
  p7.addCertificate(cert);
  p7.addSigner({
    key: clave,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      // forge acepta Date aunque el tipo declare string
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
    ],
  });
  p7.sign();
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return forge.util.encode64(der);
}

/** Pide un ticket nuevo al WSAA. */
export async function loginCms(config: ConfigArca, servicio: Servicio): Promise<TicketAcceso> {
  const cms = firmarTRA(armarTRA(servicio), config.certificadoPem, config.clavePrivadaPem);
  const sobre =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">' +
    '<soapenv:Header/><soapenv:Body>' +
    `<wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms>` +
    '</soapenv:Body></soapenv:Envelope>';
  const respuesta = await postSoap(ENDPOINTS[config.ambiente].wsaa, sobre);
  const body = cuerpoSoap(respuesta);
  const ticketXml: string | undefined = body?.loginCmsResponse?.loginCmsReturn;
  if (!ticketXml) throw new ErrorArca('WSAA no devolvió ticket', []);
  const ticket = parsearXml(ticketXml).loginTicketResponse;
  return {
    token: ticket.credentials.token,
    sign: ticket.credentials.sign,
    expiracion: new Date(ticket.header.expirationTime).toISOString(),
  };
}

/**
 * Devuelve un ticket válido, reutilizando el guardado si le quedan más de 5 minutos.
 * ARCA rechaza pedir un ticket nuevo mientras el anterior sigue vigente, por eso hay que guardarlo.
 */
export async function obtenerTicket(config: ConfigArca, servicio: Servicio): Promise<TicketAcceso> {
  mkdirSync(config.carpetaTickets, { recursive: true });
  const archivo = join(config.carpetaTickets, `${config.ambiente}-${servicio}-${config.cuitRepresentante}.json`);
  try {
    const guardado = JSON.parse(readFileSync(archivo, 'utf8')) as TicketAcceso;
    if (new Date(guardado.expiracion).getTime() - Date.now() > 5 * 60_000) return guardado;
  } catch {
    // no hay ticket guardado o está corrupto: pedimos uno nuevo
  }
  const nuevo = await loginCms(config, servicio);
  writeFileSync(archivo, JSON.stringify(nuevo), { mode: 0o600 });
  return nuevo;
}

function isoSinMs(fecha: Date): string {
  return fecha.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
