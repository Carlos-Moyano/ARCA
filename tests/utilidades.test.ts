import { describe, expect, it } from 'vitest';
import { validarCuit, formatearCuit } from '../lib/cuit';
import { leerMisComprobantes, leerImporte } from '../lib/facturacion/mis-comprobantes';
import { urlQr } from '../lib/facturacion/qr';
import { hashearClave, verificarClave } from '../lib/auth';
import { generarPdf } from '../lib/facturacion/pdf';

describe('CUIT', () => {
  it('valida el dígito verificador', () => {
    expect(validarCuit('20-39861670-8')).toBe(true);
    expect(validarCuit('20398616707')).toBe(false);
    expect(validarCuit('123')).toBe(false);
    expect(formatearCuit('20398616708')).toBe('20-39861670-8');
  });
});

describe('Mis Comprobantes', () => {
  it('lee el CSV con ; e importes con coma decimal, y resta las notas de crédito', () => {
    const csv = [
      '﻿Fecha;Tipo;Punto de Venta;Número Desde;Número Hasta;Cód. Autorización;Tipo Doc. Receptor;Nro. Doc. Receptor;Denominación Receptor;Tipo Cambio;Moneda;Imp. Neto Gravado;Imp. Neto No Gravado;Imp. Op. Exentas;Otros Tributos;IVA;Imp. Total',
      '15/01/2026;11 - Factura C;2;10;10;76012345678901;99;0;;1;$;0;0;0;0;0;12.345,67',
      '2026-01-20;13 - Nota de Crédito C;2;1;1;76012345678902;80;20398616708;"Pérez; Juan";1;$;0;0;0;0;0;1000,00',
      'fecha mala;11;2;12;12;;99;0;;1;$;0;0;0;0;0;1',
    ].join('\r\n');
    const r = leerMisComprobantes(csv);
    expect(r.filas).toHaveLength(2);
    expect(r.filas[0]).toMatchObject({ fecha: '20260115', tipo: 11, puntoVenta: 2, numero: 10, importe: 12345.67 });
    expect(r.filas[1]).toMatchObject({ tipo: 13, importe: -1000, receptorNombre: 'Pérez; Juan', docTipo: 80 });
    expect(r.errores).toHaveLength(1);
  });

  it('lee importes en distintos formatos', () => {
    expect(leerImporte('1.234,56')).toBe(1234.56);
    expect(leerImporte('1234.56')).toBe(1234.56);
    expect(leerImporte('1,234.56')).toBe(1234.56);
    expect(leerImporte('$ 500')).toBe(500);
  });
});

describe('QR', () => {
  it('codifica los datos del comprobante según la RG 4892', () => {
    const url = urlQr({ fecha: '20261212', cuit: '20398616708', ptoVta: 1, tipoCmp: 11, nroCmp: 1, importe: 100, tipoDocRec: 99, nroDocRec: '0', cae: '86501159197087' });
    const json = JSON.parse(Buffer.from(url.split('?p=')[1]!, 'base64').toString());
    expect(json).toMatchObject({ ver: 1, fecha: '2026-12-12', cuit: 20398616708, tipoCmp: 11, moneda: 'PES', tipoCodAut: 'E', codAut: 86501159197087 });
  });
});

describe('contraseñas', () => {
  it('verifica la correcta y rechaza la incorrecta', async () => {
    const h = await hashearClave('secreta123');
    expect(await verificarClave('secreta123', h)).toBe(true);
    expect(await verificarClave('otra', h)).toBe(false);
  });
});

describe('PDF', () => {
  it('genera el PDF de una factura emitida', async () => {
    const pdf = await generarPdf(
      { id: 1, clienteId: 1, tipo: 11, puntoVenta: 1, numero: 1, fecha: '20261212', concepto: 1, docTipo: 99, docNro: '0', receptorNombre: null, receptorDomicilio: null, receptorEmail: null, mailEnviado: null, mailIntentos: 0, mailError: null, condicionIvaReceptor: 5, importe: '100.00', descripcion: 'Venta del día', servicioDesde: null, servicioHasta: null, vencimientoPago: null, asociadoId: null, movimientoId: null, reabierta: false, origen: 'manual', estado: 'emitido', cae: '86501159197087', caeVencimiento: '20261222', errores: null, intentos: 1, ultimoIntento: null, creadoPor: null, creado: new Date(), emitido: new Date() },
      { id: 1, cuit: '20398616708', nombre: 'Moyano Carlos José', domicilio: 'Calle 123, Córdoba', categoria: 'A', actividad: null, superficieM2: null, energiaKwh: null, alquileresAnuales: null, ingresosBrutos: 'Exento', inicioActividades: '20200101', altaMonotributo: null, concepto: 1, puntoVenta: 1, delegacionEstado: 'ok', delegacionDetalle: null, delegacionVerificada: null, email: null, notas: null, activo: true, creado: new Date(), soloDesdeApp: false, csvImportado: null, arcaRevisado: null },
    );
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
