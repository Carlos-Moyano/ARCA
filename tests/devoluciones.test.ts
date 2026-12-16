import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { clientes, comprobantes, facturasSimuladas, movimientos, usuarios } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { cierreDiario, guardarCierre } from '../lib/mercadopago/cierre';
import { devolucionesPendientes, emitirNotaDeCredito } from '../lib/mercadopago/devoluciones';
import { habilitarEmisionReal } from '../lib/mercadopago/seguro';
import type { Mail } from '../lib/mail';

const AHORA = new Date('2026-12-15T15:00:00Z'); // 12:00 en Argentina del 15/12
const NOCHE = new Date('2026-12-15T01:00:00Z'); // 22:00 del 14/12

let db: Db;
let clienteId: number;
let mails: Mail[];
const enviar = async (m: Mail) => void mails.push(m);
let n = 0;

/** Un cobro de $1.000 del 13/12 ya facturado con una factura emitida. */
async function cobroFacturado(devuelto: number, extra: Partial<typeof movimientos.$inferInsert> = {}) {
  n++;
  const [factura] = await db
    .insert(comprobantes)
    .values({
      clienteId, tipo: 11, puntoVenta: 2, numero: n, fecha: '20261213', concepto: 2, docTipo: 99, docNro: '0', condicionIvaReceptor: 5,
      importe: '1000.00', servicioDesde: '20261213', servicioHasta: '20261213', vencimientoPago: '20261213', estado: 'emitido', cae: '70000000000001',
    })
    .returning();
  const [m] = await db
    .insert(movimientos)
    .values({
      clienteId, mpId: `mp${n}`, fecha: new Date('2026-12-13T15:00:00Z'), tipo: 'qr', bruto: '1000.00', comisiones: '0', neto: '1000.00',
      devuelto: devuelto.toFixed(2), estadoMp: devuelto >= 1000 ? 'refunded' : 'approved', estado: 'venta', origen: 'manual', comprobanteId: factura!.id, ...extra,
    })
    .returning();
  return { factura: factura!, m: m! };
}
const fila = async (id: number) => (await db.select().from(movimientos).where(eq(movimientos.id, id)))[0]!;

beforeEach(async () => {
  n = 0;
  mails = [];
  db = await crear('memory://');
  clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2 }, null)).id;
  await db.update(clientes).set({ delegacionEstado: 'ok' }).where(eq(clientes.id, clienteId));
  await db.insert(usuarios).values({ email: 'contador@example.test', nombre: 'Contador', rol: 'contador', hashClave: 'x' });
});

describe('devoluciones pendientes', () => {
  it('lista lo devuelto de cobros facturados, y de simulados, pero no de lo que nunca se facturó', async () => {
    const { m } = await cobroFacturado(400);
    await cobroFacturado(0); // sin devolución
    const sinFactura = await db
      .insert(movimientos)
      .values({ clienteId, mpId: 'sin-factura', fecha: new Date('2026-12-13T15:00:00Z'), tipo: 'qr', bruto: '500.00', comisiones: '0', neto: '500.00', devuelto: '500.00', estadoMp: 'refunded', estado: 'venta', origen: 'manual' })
      .returning();
    const [simulada] = await db.insert(facturasSimuladas).values({ clienteId, fecha: '20261213', importe: '700.00', cobros: 1 }).returning();
    const [deLaSimulacion] = await db
      .insert(movimientos)
      .values({ clienteId, mpId: 'simulado', fecha: new Date('2026-12-13T15:00:00Z'), tipo: 'qr', bruto: '700.00', comisiones: '0', neto: '700.00', devuelto: '200.00', estadoMp: 'approved', estado: 'venta', origen: 'manual', simuladaId: simulada!.id })
      .returning();

    const lista = await devolucionesPendientes(db, clienteId);
    expect(lista.map((d) => [d.movimiento.id, d.importe, d.factura ? 'factura' : 'simulada']).sort()).toEqual(
      [[m.id, 400, 'factura'], [deLaSimulacion!.id, 200, 'simulada']].sort(),
    );
    expect(lista.some((d) => d.movimiento.id === sinFactura[0]!.id)).toBe(false);
  });
});

describe('nota de crédito', () => {
  it('no se emite con el seguro general apagado', async () => {
    const { m } = await cobroFacturado(400);
    await expect(emitirNotaDeCredito(db, clienteId, m.id, null, AHORA)).rejects.toThrow('no está habilitada');
    expect(await db.select().from(comprobantes).where(eq(comprobantes.tipo, 13))).toEqual([]);
  });

  it('emite una nota C asociada a la factura por lo devuelto, y no la repite', async () => {
    await habilitarEmisionReal(db, true, null);
    const { factura, m } = await cobroFacturado(400);
    const r = await emitirNotaDeCredito(db, clienteId, m.id, null, AHORA);
    expect(r.importe).toBe(400);
    const [nota] = await db.select().from(comprobantes).where(eq(comprobantes.tipo, 13));
    expect(nota).toMatchObject({
      asociadoId: factura.id, importe: '400.00', fecha: '20261215', concepto: 2, docTipo: 99, origen: 'mercadopago', estado: 'pendiente',
      servicioDesde: '20261215', vencimientoPago: '20261215',
    });
    expect((await fila(m.id)).devolucionAcreditada).toBe('400.00');
    expect(await devolucionesPendientes(db, clienteId)).toEqual([]);
    await expect(emitirNotaDeCredito(db, clienteId, m.id, null, AHORA)).rejects.toThrow('no tiene una devolución pendiente');

    // Si después se devuelve más, queda por acreditar solo la diferencia.
    await db.update(movimientos).set({ devuelto: '600.00' }).where(eq(movimientos.id, m.id));
    expect((await devolucionesPendientes(db, clienteId))[0]!.importe).toBe(200);
    await emitirNotaDeCredito(db, clienteId, m.id, null, AHORA);
    expect((await db.select().from(comprobantes).where(eq(comprobantes.tipo, 13))).map((c) => c.importe).sort()).toEqual(['200.00', '400.00']);
  });

  it('la nota de crédito va al mismo mail al que se mandó la factura', async () => {
    await habilitarEmisionReal(db, true, null);
    const { factura, m } = await cobroFacturado(400);
    await db.update(comprobantes).set({ receptorEmail: 'comprador@example.test' }).where(eq(comprobantes.id, factura.id));
    await emitirNotaDeCredito(db, clienteId, m.id, null, AHORA);
    const [nota] = await db.select().from(comprobantes).where(eq(comprobantes.tipo, 13));
    expect(nota!.receptorEmail).toBe('comprador@example.test');
  });

  it('no emite nada por una factura que solo era simulada', async () => {
    await habilitarEmisionReal(db, true, null);
    const [simulada] = await db.insert(facturasSimuladas).values({ clienteId, fecha: '20261213', importe: '700.00', cobros: 1 }).returning();
    const [m] = await db
      .insert(movimientos)
      .values({ clienteId, mpId: 's', fecha: new Date('2026-12-13T15:00:00Z'), tipo: 'qr', bruto: '700.00', comisiones: '0', neto: '700.00', devuelto: '700.00', estadoMp: 'refunded', estado: 'venta', origen: 'manual', simuladaId: simulada!.id })
      .returning();
    await expect(emitirNotaDeCredito(db, clienteId, m!.id, null, AHORA)).rejects.toThrow('simulación');
  });
});

describe('aviso al contador por devoluciones', () => {
  it('avisa una vez por cada importe devuelto y no repite', async () => {
    await habilitarEmisionReal(db, true, null);
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false }, null);
    const { m } = await cobroFacturado(400);

    await cierreDiario(db, enviar, NOCHE);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.texto).toMatch(/se devolvieron \$400,00/);
    expect(mails[0]!.texto).toContain('nota de crédito');
    expect((await fila(m.id)).devolucionAvisada).toBe('400.00');

    // Al otro día, sin novedades, no vuelve a avisar.
    const manana = new Date(NOCHE.getTime() + 86_400_000);
    await cierreDiario(db, enviar, manana);
    expect(mails).toHaveLength(1);

    // Una devolución nueva sí se avisa.
    await db.update(movimientos).set({ devuelto: '700.00' }).where(eq(movimientos.id, m.id));
    await cierreDiario(db, enviar, new Date(manana.getTime() + 86_400_000));
    expect(mails).toHaveLength(2);
    expect(mails[1]!.texto).toMatch(/se devolvieron \$700,00/);
  });

  it('en simulación avisa, aclarando que no se emitió nada', async () => {
    await guardarCierre(db, clienteId, { cierre: 'simulacion', horaCierre: 21, facturaGlobal: false }, null);
    const [simulada] = await db.insert(facturasSimuladas).values({ clienteId, fecha: '20261213', importe: '700.00', cobros: 1 }).returning();
    await db
      .insert(movimientos)
      .values({ clienteId, mpId: 's', fecha: new Date('2026-12-13T15:00:00Z'), tipo: 'qr', bruto: '700.00', comisiones: '0', neto: '700.00', devuelto: '200.00', estadoMp: 'approved', estado: 'venta', origen: 'manual', simuladaId: simulada!.id });
    await cierreDiario(db, enviar, NOCHE);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.texto).toContain('simulación: no se emitió nada');
    expect(mails[0]!.texto).toContain('Con el cierre activo correspondería');
  });
});
