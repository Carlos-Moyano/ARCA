import forge from 'node-forge';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Certificado de ARCA gestionado por la app: la clave privada se genera en el servidor,
 * se guarda cifrada en la base (AES-256-GCM con APP_SECRET) y nunca sale de ahí.
 * El contador solo copia el pedido (CSR) a ARCA y pega el certificado que devuelve.
 */
export interface CertificadoGuardado {
  ambiente: 'homologacion' | 'produccion';
  cuit: string;
  alias: string;
  csrPem: string;
  claveCifrada: string;
  certificadoPem?: string;
  vence?: string; // ISO
  /** Pedido nuevo en curso mientras el certificado actual sigue activo (renovación). */
  pendiente?: CertificadoGuardado;
}

export const CLAVE_CONFIG_CERTIFICADO = 'arca_certificado';

export function generarPedido(datos: { ambiente: CertificadoGuardado['ambiente']; cuit: string; nombre: string; alias: string }, secreto: string): CertificadoGuardado {
  const claves = forge.pki.rsa.generateKeyPair(2048);
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = claves.publicKey;
  csr.setSubject([
    { name: 'countryName', value: 'AR' },
    { name: 'organizationName', value: datos.nombre },
    { name: 'commonName', value: datos.alias },
    { type: '2.5.4.5', value: `CUIT ${datos.cuit}` }, // serialNumber
  ]);
  csr.sign(claves.privateKey, forge.md.sha256.create());
  return {
    ambiente: datos.ambiente,
    cuit: datos.cuit,
    alias: datos.alias,
    csrPem: forge.pki.certificationRequestToPem(csr),
    claveCifrada: cifrar(forge.pki.privateKeyToPem(claves.privateKey), secreto),
  };
}

/** Valida que el certificado corresponda a la clave del pedido y devuelve los datos actualizados. */
export function incorporarCertificado(guardado: CertificadoGuardado, certificadoPem: string, secreto: string): CertificadoGuardado {
  let cert: forge.pki.Certificate;
  try {
    cert = forge.pki.certificateFromPem(certificadoPem.trim());
  } catch {
    throw new Error('El texto pegado no es un certificado válido (tiene que empezar con -----BEGIN CERTIFICATE-----)');
  }
  const clave = forge.pki.privateKeyFromPem(descifrar(guardado.claveCifrada, secreto)) as forge.pki.rsa.PrivateKey;
  const publica = cert.publicKey as forge.pki.rsa.PublicKey;
  if (publica.n.compareTo(clave.n) !== 0) {
    throw new Error('Este certificado no corresponde al último pedido generado. ¿Pegaste el certificado correcto?');
  }
  return { ...guardado, certificadoPem: forge.pki.certificateToPem(cert), vence: cert.validity.notAfter.toISOString() };
}

export function clavePrivadaPem(guardado: CertificadoGuardado, secreto: string): string {
  return descifrar(guardado.claveCifrada, secreto);
}

/** No se pudo cifrar o descifrar: falta o cambió APP_SECRET, o el dato está dañado. No es una negativa de ARCA ni de Mercado Pago. */
export class ErrorDeCifrado extends Error {}

function derivar(secreto: string, sal: Buffer) {
  if (!secreto || secreto.length < 16) throw new ErrorDeCifrado('APP_SECRET tiene que tener al menos 16 caracteres');
  return scryptSync(secreto, sal, 32);
}

export function cifrar(texto: string, secreto: string): string {
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', derivar(secreto, sal), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', sal, iv, c.getAuthTag(), datos].map((p) => (typeof p === 'string' ? p : p.toString('base64'))).join('.');
}

export function descifrar(cifrado: string, secreto: string): string {
  const [v, sal, iv, tag, datos] = cifrado.split('.');
  if (v !== 'v1' || !sal || !iv || !tag || !datos) throw new ErrorDeCifrado('Formato de clave cifrada inválido');
  try {
    const d = createDecipheriv('aes-256-gcm', derivar(secreto, Buffer.from(sal, 'base64')), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    if (e instanceof ErrorDeCifrado) throw e;
    throw new ErrorDeCifrado('No se pudo descifrar: puede que haya cambiado APP_SECRET');
  }
}
