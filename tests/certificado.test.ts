import { describe, expect, it } from 'vitest';
import forge from 'node-forge';
import { execFileSync } from 'node:child_process';
import { clavePrivadaPem, cifrar, descifrar, generarPedido, incorporarCertificado } from '../lib/arca/certificado';

const SECRETO = 'un-secreto-de-prueba-largo';

function certificadoPara(clavePem: string) {
  const clave = forge.pki.privateKeyFromPem(clavePem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(clave.n, clave.e);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 2 * 365 * 86_400_000);
  cert.setSubject([{ name: 'commonName', value: 'x' }]);
  cert.setIssuer([{ name: 'commonName', value: 'x' }]);
  cert.sign(clave, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

describe('certificado gestionado por la app', () => {
  const pedido = generarPedido({ ambiente: 'produccion', cuit: '20398616708', nombre: 'MOYANO CARLOS JOSE', alias: 'estudio-monotributo' }, SECRETO);

  it('genera un CSR con el CUIT en serialNumber, como pide ARCA', () => {
    const asunto = execFileSync('openssl', ['req', '-noout', '-subject'], { input: pedido.csrPem }).toString();
    expect(asunto).toMatch(/C\s*=\s*AR/);
    expect(asunto).toMatch(/CN\s*=\s*estudio-monotributo/);
    expect(asunto).toMatch(/serialNumber\s*=\s*CUIT 20398616708/);
    expect(pedido.claveCifrada).not.toContain('PRIVATE KEY');
  });

  it('acepta el certificado que corresponde y rechaza otro', () => {
    const propio = certificadoPara(clavePrivadaPem(pedido, SECRETO));
    const listo = incorporarCertificado(pedido, propio, SECRETO);
    expect(listo.certificadoPem).toContain('BEGIN CERTIFICATE');
    expect(listo.vence).toBeTruthy();

    const otro = generarPedido({ ambiente: 'produccion', cuit: '20398616708', nombre: 'X', alias: 'otro' }, SECRETO);
    const ajeno = certificadoPara(clavePrivadaPem(otro, SECRETO));
    expect(() => incorporarCertificado(pedido, ajeno, SECRETO)).toThrow(/no corresponde/);
    expect(() => incorporarCertificado(pedido, 'basura', SECRETO)).toThrow(/no es un certificado/);
  });

  it('cifra la clave y no se puede leer con otro secreto', () => {
    const c = cifrar('dato secreto', SECRETO);
    expect(descifrar(c, SECRETO)).toBe('dato secreto');
    expect(() => descifrar(c, 'otro-secreto-de-prueba-largo')).toThrow();
  });
});
