/**
 * Código QR obligatorio de los comprobantes electrónicos (RG 4892).
 * El QR apunta a https://www.afip.gob.ar/fe/qr/?p=<JSON en base64>.
 */
export interface DatosQr {
  fecha: string; // AAAAMMDD
  cuit: string;
  ptoVta: number;
  tipoCmp: number;
  nroCmp: number;
  importe: number;
  tipoDocRec: number;
  nroDocRec: string;
  cae: string;
}

export function urlQr(d: DatosQr): string {
  const json = {
    ver: 1,
    fecha: `${d.fecha.slice(0, 4)}-${d.fecha.slice(4, 6)}-${d.fecha.slice(6, 8)}`,
    cuit: Number(d.cuit),
    ptoVta: d.ptoVta,
    tipoCmp: d.tipoCmp,
    nroCmp: d.nroCmp,
    importe: Math.round(d.importe * 100) / 100,
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: d.tipoDocRec,
    nroDocRec: Number(d.nroDocRec),
    tipoCodAut: 'E',
    codAut: Number(d.cae),
  };
  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(json)).toString('base64')}`;
}
