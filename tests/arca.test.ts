import { describe, expect, it } from 'vitest';
import forge from 'node-forge';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armarTRA, firmarTRA } from '../lib/arca/wsaa.js';
import { armarFeCAEReq, fechaArca, monto, TIPO_CBTE, TIPO_DOC, CONDICION_IVA } from '../lib/arca/wsfe.js';
import { cuerpoSoap, ErrorArca } from '../lib/arca/xml.js';

function certificadoDePrueba() {
  const claves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = claves.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const sujeto = [{ name: 'commonName', value: 'prueba' }];
  cert.setSubject(sujeto);
  cert.setIssuer(sujeto);
  cert.sign(claves.privateKey, forge.md.sha256.create());
  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(claves.privateKey),
  };
}

describe('WSAA', () => {
  it('arma el TRA con ventana de ±10 minutos y el servicio pedido', () => {
    const ahora = new Date('2026-12-12T15:00:00Z');
    const tra = armarTRA('wsfe', ahora);
    expect(tra).toContain('<service>wsfe</service>');
    expect(tra).toContain('<generationTime>2026-12-12T14:50:00Z</generationTime>');
    expect(tra).toContain('<expirationTime>2026-12-12T15:10:00Z</expirationTime>');
  });

  it('firma un CMS que OpenSSL verifica y del que recupera el TRA', () => {
    const { certPem, keyPem } = certificadoDePrueba();
    const tra = armarTRA('wsfe');
    const cms = firmarTRA(tra, certPem, keyPem);

    const dir = mkdtempSync(join(tmpdir(), 'cms-'));
    writeFileSync(join(dir, 'firma.der'), Buffer.from(cms, 'base64'));
    writeFileSync(join(dir, 'cert.pem'), certPem);
    const contenido = execFileSync('openssl', [
      'cms', '-verify', '-inform', 'DER', '-in', join(dir, 'firma.der'),
      '-CAfile', join(dir, 'cert.pem'), '-purpose', 'any',
    ], { stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
    expect(contenido).toBe(tra);
  });
});

describe('WSFE', () => {
  it('arma una Factura C a consumidor final con los elementos en el orden del XSD', () => {
    const xml = armarFeCAEReq(3, TIPO_CBTE.facturaC, [
      {
        concepto: 1,
        docTipo: TIPO_DOC.consumidorFinal,
        docNro: '0',
        numero: 42,
        fecha: '20261212',
        importeTotal: 1234.5,
        condicionIvaReceptor: CONDICION_IVA.consumidorFinal,
      },
    ]);
    expect(xml).toContain('<ar:CantReg>1</ar:CantReg><ar:PtoVta>3</ar:PtoVta><ar:CbteTipo>11</ar:CbteTipo>');
    const orden = ['Concepto', 'DocTipo', 'DocNro', 'CbteDesde', 'CbteHasta', 'CbteFch', 'ImpTotal', 'ImpTotConc',
      'ImpNeto', 'ImpOpEx', 'ImpTrib', 'ImpIVA', 'MonId', 'MonCotiz', 'CondicionIVAReceptorId'];
    const posiciones = orden.map((t) => xml.indexOf(`<ar:${t}>`));
    expect(posiciones.every((p) => p >= 0)).toBe(true);
    expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones);
    expect(xml).toContain('<ar:ImpTotal>1234.50</ar:ImpTotal>');
    expect(xml).toContain('<ar:ImpNeto>1234.50</ar:ImpNeto>');
    expect(xml).not.toContain('FchServDesde');
  });

  it('exige período y vencimiento cuando hay servicios', () => {
    expect(() =>
      armarFeCAEReq(1, TIPO_CBTE.facturaC, [
        { concepto: 2, docTipo: 99, docNro: '0', numero: 1, fecha: '20261212', importeTotal: 10, condicionIvaReceptor: 5 },
      ]),
    ).toThrow(/período/);
  });

  it('arma un lote con varios comprobantes y una NC con comprobante asociado', () => {
    const xml = armarFeCAEReq(1, TIPO_CBTE.notaCreditoC, [
      {
        concepto: 1, docTipo: 99, docNro: '0', numero: 7, fecha: '20261212', importeTotal: 100, condicionIvaReceptor: 5,
        asociado: { tipo: 11, ptoVta: 1, numero: 41, cuit: '20111111112', fecha: '20261210' },
      },
      { concepto: 1, docTipo: 99, docNro: '0', numero: 8, fecha: '20261212', importeTotal: 50, condicionIvaReceptor: 5 },
    ]);
    expect(xml).toContain('<ar:CantReg>2</ar:CantReg>');
    expect(xml.match(/<ar:FECAEDetRequest>/g)).toHaveLength(2);
    expect(xml.indexOf('<ar:CondicionIVAReceptorId>')).toBeLessThan(xml.indexOf('<ar:CbtesAsoc>'));
    expect(xml).toContain('<ar:Nro>41</ar:Nro>');
  });

  it('formatea importes y fechas como espera ARCA', () => {
    expect(monto(0.1 + 0.2)).toBe('0.30');
    expect(monto(1000)).toBe('1000.00');
    expect(() => monto(0)).toThrow();
    // 02:00 UTC del 13/12 todavía es 12/12 en Argentina
    expect(fechaArca(new Date('2026-12-13T02:00:00Z'))).toBe('20261212');
    expect(() => fechaArca('2026-12-12')).toThrow();
  });

  it('convierte un SOAP Fault en ErrorArca', () => {
    const fault =
      '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault>' +
      '<faultcode>ns1:coe.alreadyAuthenticated</faultcode><faultstring>El CEE ya posee un TA valido</faultstring>' +
      '</soap:Fault></soap:Body></soap:Envelope>';
    expect(() => cuerpoSoap(fault)).toThrow(ErrorArca);
  });
});
