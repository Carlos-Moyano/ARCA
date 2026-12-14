import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { comprobantes, configuracion } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { crearComprobante, CLAVE_LIMITE_CF } from '../lib/facturacion/nuevo-comprobante';
import { enviarComprobante, enviarFacturasPendientes, MAX_INTENTOS_MAIL } from '../lib/facturacion/envio';
import type { Mail } from '../lib/mail';

let db: Db;
let clienteId: number;

const factura = (extra: Record<string, unknown> = {}) => ({
  clienteId,
  tipo: 11,
  fecha: '2026-12-12',
  concepto: 1,
  docTipo: 99,
  docNro: '0',
  condicionIvaReceptor: 5,
  importe: 1000,
  ...extra,
});

/** Simula la emisión en ARCA. */
async function emitir(id: number, emitido = new Date()) {
  await db
    .update(comprobantes)
    .set({ estado: 'emitido', numero: id, cae: '70000000000001', caeVencimiento: '20261231', emitido })
    .where(eq(comprobantes.id, id));
}

const leer = async (id: number) => (await db.select().from(comprobantes).where(eq(comprobantes.id, id)))[0]!;

beforeEach(async () => {
  db = await crear('memory://');
  const c = await crearCliente(
    db,
    { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2, email: 'cliente@example.test' },
    null,
  );
  clienteId = c.id;
});

describe('envío de la factura al comprador', () => {
  it('manda el PDF adjunto una sola vez', async () => {
    const c = await crearComprobante(db, factura({ receptorEmail: 'comprador@example.test' }), null);
    await emitir(c.id);
    const mails: Mail[] = [];
    const enviar = async (m: Mail) => void mails.push(m);
    expect(await enviarFacturasPendientes(db, enviar, { pausaMs: 0 })).toEqual({ enviados: 1, fallidos: 0 });
    expect(await enviarFacturasPendientes(db, enviar, { pausaMs: 0 })).toEqual({ enviados: 0, fallidos: 0 });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.para).toBe('comprador@example.test');
    expect(mails[0]!.responderA).toEqual(['cliente@example.test']);
    expect(Buffer.from(mails[0]!.adjuntos![0]!.contenido).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await leer(c.id)).mailEnviado).toBeTruthy();
  });

  it('no manda lo que no está emitido, no tiene mail o es viejo', async () => {
    await crearComprobante(db, factura({ receptorEmail: 'comprador@example.test' }), null);
    const sinMail = await crearComprobante(db, factura(), null);
    await emitir(sinMail.id);
    const viejo = await crearComprobante(db, factura({ receptorEmail: 'comprador@example.test' }), null);
    await emitir(viejo.id, new Date(Date.now() - 8 * 86_400_000));
    const r = await enviarFacturasPendientes(db, async () => expect.unreachable(), { pausaMs: 0 });
    expect(r).toEqual({ enviados: 0, fallidos: 0 });
  });

  it('anota el fallo y deja de insistir', async () => {
    const c = await crearComprobante(db, factura({ receptorEmail: 'comprador@example.test' }), null);
    await emitir(c.id);
    const fallar = async () => {
      throw new Error('Resend respondió 422');
    };
    for (let i = 0; i < MAX_INTENTOS_MAIL; i++) await enviarFacturasPendientes(db, fallar, { pausaMs: 0 });
    expect(await enviarFacturasPendientes(db, fallar, { pausaMs: 0 })).toEqual({ enviados: 0, fallidos: 0 });
    expect(await leer(c.id)).toMatchObject({ mailIntentos: MAX_INTENTOS_MAIL, mailError: 'Resend respondió 422', mailEnviado: null });
  });

  it('el reenvío a pedido no alcanza comprobantes de otro cliente', async () => {
    const c = await crearComprobante(db, factura(), null);
    await emitir(c.id);
    const mails: Mail[] = [];
    const enviar = async (m: Mail) => void mails.push(m);
    const pedido = { id: c.id, para: 'otro@example.test', usuarioId: null };
    await expect(enviarComprobante(db, enviar, { ...pedido, clienteId: clienteId + 1 })).rejects.toThrow();
    await enviarComprobante(db, enviar, { ...pedido, clienteId });
    expect(mails.map((m) => m.para)).toEqual(['otro@example.test']);
    expect((await leer(c.id)).receptorEmail).toBe('otro@example.test');
  });
});

describe('límite de consumidor final', () => {
  beforeEach(async () => {
    await db.insert(configuracion).values({ clave: CLAVE_LIMITE_CF, valor: 5000 });
  });

  it('desde el límite pide solo el documento', async () => {
    await expect(crearComprobante(db, factura({ importe: 5000 }), null)).rejects.toThrow(/identificar/);
    const c = await crearComprobante(db, factura({ importe: 5000, docTipo: 96, docNro: '30111222' }), null);
    expect(c).toMatchObject({ receptorNombre: null, receptorDomicilio: null });
  });

  it('sin configurar rige el de la RG 5700', async () => {
    await db.delete(configuracion);
    await crearComprobante(db, factura({ importe: 9_999_999 }), null);
    await expect(crearComprobante(db, factura({ importe: 10_000_000 }), null)).rejects.toThrow(/identificar/);
  });

  it('por debajo del límite, o a un responsable inscripto, no lo pide', async () => {
    await crearComprobante(db, factura({ importe: 4999 }), null);
    await crearComprobante(
      db,
      factura({ importe: 9000, docTipo: 80, docNro: '20398616708', condicionIvaReceptor: 1, receptorNombre: 'Empresa' }),
      null,
    );
  });

  it('rechaza un mail mal escrito', async () => {
    await expect(crearComprobante(db, factura({ receptorEmail: 'no-es-mail' }), null)).rejects.toThrow(/mail/);
  });
});
