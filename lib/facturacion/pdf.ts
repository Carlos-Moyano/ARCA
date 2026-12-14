import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';
import type { Cliente, Comprobante } from '../db/schema';
import { formatearCuit } from '../cuit';
import { urlQr } from './qr';

const NOMBRE_TIPO: Record<number, string> = { 11: 'FACTURA', 12: 'NOTA DE DÉBITO', 13: 'NOTA DE CRÉDITO' };
const NOMBRE_DOC: Record<number, string> = { 80: 'CUIT', 86: 'CUIL', 96: 'DNI', 99: 'Consumidor final' };
const NOMBRE_CONDICION: Record<number, string> = {
  1: 'IVA Responsable Inscripto',
  4: 'IVA Sujeto Exento',
  5: 'Consumidor Final',
  6: 'Responsable Monotributo',
  13: 'Monotributista Social',
  16: 'Monotributo Trabajador Independiente Promovido',
};
const CONCEPTO: Record<number, string> = { 1: 'Productos', 2: 'Servicios', 3: 'Productos y servicios' };

/** Genera el PDF de un comprobante emitido (clase C). */
export async function generarPdf(c: Comprobante, cliente: Cliente): Promise<Uint8Array> {
  if (c.estado !== 'emitido' || !c.cae || c.numero === null) throw new Error('El comprobante no está emitido');

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${NOMBRE_TIPO[c.tipo] ?? 'Comprobante'} C ${numeroCompleto(c)}`);
  // Fechas fijas: el mismo comprobante da siempre el mismo archivo (lo necesita el reintento del mail).
  pdf.setCreationDate(c.emitido ?? c.creado);
  pdf.setModificationDate(c.emitido ?? c.creado);
  const pagina = pdf.addPage([595.28, 841.89]); // A4
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  const t = texto(pagina, normal, negrita);
  const { width } = pagina.getSize();
  const m = 40;

  // Encabezado: emisor a la izquierda, comprobante a la derecha, letra C al centro
  pagina.drawRectangle({ x: m, y: 640, width: width - 2 * m, height: 160, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  pagina.drawLine({ start: { x: width / 2, y: 640 }, end: { x: width / 2, y: 760 }, thickness: 1 });
  pagina.drawRectangle({ x: width / 2 - 22, y: 760, width: 44, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0), color: rgb(1, 1, 1) });
  t('C', width / 2 - 8, 772, 26, true);
  t(`COD. ${String(c.tipo).padStart(3, '0')}`, width / 2 - 18, 762, 6);

  t(cliente.nombre.toUpperCase(), m + 10, 770, 12, true, width / 2 - m - 40);
  t(`Domicilio: ${cliente.domicilio ?? '-'}`, m + 10, 740, 8, false, width / 2 - m - 20);
  t('Condición frente al IVA: Responsable Monotributo', m + 10, 726, 8);

  const x2 = width / 2 + 35;
  t(NOMBRE_TIPO[c.tipo] ?? 'COMPROBANTE', x2, 775, 14, true);
  t(`Punto de venta: ${String(c.puntoVenta).padStart(5, '0')}   Comp. Nro: ${String(c.numero).padStart(8, '0')}`, x2, 745, 9);
  t(`Fecha de emisión: ${fechaLegible(c.fecha)}`, x2, 730, 9);
  t(`CUIT: ${formatearCuit(cliente.cuit)}`, x2, 712, 9);
  t(`Ingresos Brutos: ${cliente.ingresosBrutos ?? '-'}`, x2, 698, 9);
  t(`Inicio de actividades: ${cliente.inicioActividades ? fechaLegible(cliente.inicioActividades) : '-'}`, x2, 684, 9);
  if (c.servicioDesde && c.servicioHasta) {
    t(`Período: ${fechaLegible(c.servicioDesde)} al ${fechaLegible(c.servicioHasta)}`, x2, 664, 8);
    if (c.vencimientoPago) t(`Vto. de pago: ${fechaLegible(c.vencimientoPago)}`, x2, 652, 8);
  }

  // Receptor
  pagina.drawRectangle({ x: m, y: 570, width: width - 2 * m, height: 60, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  const doc = c.docTipo === 99 ? 'Consumidor final' : `${NOMBRE_DOC[c.docTipo] ?? 'Doc.'}: ${c.docTipo === 80 || c.docTipo === 86 ? formatearCuit(c.docNro) : c.docNro}`;
  t(doc, m + 10, 616, 9);
  t(`Apellido y nombre / Razón social: ${c.receptorNombre ?? '-'}`, m + 10, 603, 9, false, width - 2 * m - 20);
  t(`Domicilio: ${c.receptorDomicilio ?? '-'}`, m + 10, 590, 9, false, width - 2 * m - 20);
  t(`Condición frente al IVA: ${NOMBRE_CONDICION[c.condicionIvaReceptor] ?? c.condicionIvaReceptor}`, m + 10, 577, 9);

  // Detalle
  pagina.drawRectangle({ x: m, y: 540, width: width - 2 * m, height: 20, color: rgb(0.9, 0.9, 0.9) });
  t('Descripción', m + 10, 546, 9, true);
  t('Subtotal', width - m - 80, 546, 9, true);
  t(c.descripcion ?? CONCEPTO[c.concepto] ?? '-', m + 10, 520, 9, false, width - 2 * m - 120);
  t(pesos(Number(c.importe)), width - m - 80, 520, 9);

  // Totales
  pagina.drawRectangle({ x: m, y: 210, width: width - 2 * m, height: 50, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  t('Importe total: ' + pesos(Number(c.importe)), width - m - 200, 230, 12, true);

  // QR y CAE
  const url = urlQr({
    fecha: c.fecha,
    cuit: cliente.cuit,
    ptoVta: c.puntoVenta,
    tipoCmp: c.tipo,
    nroCmp: c.numero,
    importe: Number(c.importe),
    tipoDocRec: c.docTipo,
    nroDocRec: c.docNro,
    cae: c.cae,
  });
  const png = await QRCode.toBuffer(url, { margin: 0, width: 300 });
  const imagen = await pdf.embedPng(png);
  pagina.drawImage(imagen, { x: m, y: 60, width: 110, height: 110 });
  t('Comprobante autorizado por ARCA', m + 125, 140, 9, true);
  t(`CAE N°: ${c.cae}`, width - m - 190, 140, 10, true);
  t(`Fecha de vto. de CAE: ${c.caeVencimiento ? fechaLegible(c.caeVencimiento) : '-'}`, width - m - 190, 124, 10);

  return pdf.save();
}

export function numeroCompleto(c: Pick<Comprobante, 'puntoVenta' | 'numero'>) {
  return `${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero ?? 0).padStart(8, '0')}`;
}

export function fechaLegible(aaaammdd: string) {
  return `${aaaammdd.slice(6, 8)}/${aaaammdd.slice(4, 6)}/${aaaammdd.slice(0, 4)}`;
}

export function pesos(n: number) {
  return `$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function texto(pagina: PDFPage, normal: PDFFont, negrita: PDFFont) {
  return (s: string, x: number, y: number, size: number, bold = false, maxWidth?: number) => {
    const font = bold ? negrita : normal;
    let valor = sanear(s);
    if (maxWidth) while (valor.length > 3 && font.widthOfTextAtSize(valor, size) > maxWidth) valor = valor.slice(0, -2) + '…';
    pagina.drawText(valor, { x, y, size, font });
  };
}

/** Las fuentes estándar de PDF solo cubren WinAnsi: reemplazamos lo que no entra. */
function sanear(s: string) {
  return s.replace(/[^\x20-\x7E -ÿ…–—°]/g, '?');
}
