import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { bloqueos, clientes, comprobantes, conexionesMp, facturasSimuladas, movimientos, reglasCobros, usuarios } from '../lib/db/schema';
import { confirmarCuenta } from '../lib/mercadopago/conexion';
import { crearCliente } from '../lib/clientes';
import {
  ajustesDeCierre,
  cierreDiario,
  cierreSinBloqueo,
  diasEntre,
  emisionRealHabilitada,
  guardarCierre,
  habilitarEmisionReal,
  horaDeArgentina,
  ultimoDiaParaFacturar,
} from '../lib/mercadopago/cierre';
import { enviarFacturasPendientes } from '../lib/facturacion/envio';
import type { Mail } from '../lib/mail';

// 22:00 en Argentina del 14/12/2026.
const NOCHE = new Date('2026-12-15T01:00:00Z');
const HOY = '20261214';

let db: Db;
let clienteId: number;
let mails: Mail[];
const enviar = async (m: Mail) => void mails.push(m);

let n = 0;
async function cobro(dia: string, bruto: number, extra: Partial<typeof movimientos.$inferInsert> = {}) {
  n++;
  const [m] = await db
    .insert(movimientos)
    .values({
      clienteId,
      mpId: `mp${n}`,
      fecha: new Date(`${dia.slice(0, 4)}-${dia.slice(4, 6)}-${dia.slice(6, 8)}T15:00:00Z`),
      tipo: 'qr',
      bruto: bruto.toFixed(2),
      comisiones: '0',
      neto: bruto.toFixed(2),
      devuelto: '0',
      estadoMp: 'approved',
      estado: 'venta',
      origen: 'manual',
      ...extra,
    })
    .returning();
  return m!;
}
const facturas = () => db.select().from(comprobantes);
const fila = async (id: number) => (await db.select().from(movimientos).where(eq(movimientos.id, id)))[0]!;

beforeEach(async () => {
  n = 0;
  mails = [];
  db = await crear('memory://');
  clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2 }, null)).id;
  await db.update(clientes).set({ delegacionEstado: 'ok' }).where(eq(clientes.id, clienteId));
  await db.insert(usuarios).values({ email: 'contador@example.test', nombre: 'Contador', rol: 'contador', hashClave: 'x' });
});

describe('fechas del cierre', () => {
  it('cuenta el plazo de ARCA y la hora de Argentina', () => {
    expect(ultimoDiaParaFacturar('20261225', 1)).toBe('20261230');
    expect(ultimoDiaParaFacturar('20261225', 2)).toBe('20270104');
    expect(diasEntre('20261214', '20261217')).toBe(3);
    expect(horaDeArgentina(NOCHE)).toBe(22);
    expect(horaDeArgentina(new Date('2026-12-15T03:00:00Z'))).toBe(0);
  });
});

describe('activar el cierre', () => {
  it('pide punto de venta, delegación verificada y una hora válida', async () => {
    const activo = { cierre: 'activo' as const, horaCierre: 21, facturaGlobal: false };
    await expect(guardarCierre(db, clienteId, { ...activo, horaCierre: 24 }, null)).rejects.toThrow('entre 0 y 23');
    await expect(guardarCierre(db, clienteId, activo, null)).rejects.toThrow('no está habilitada');
    await habilitarEmisionReal(db, true, null);
    await db.update(clientes).set({ delegacionEstado: 'pendiente' }).where(eq(clientes.id, clienteId));
    await expect(guardarCierre(db, clienteId, activo, null)).rejects.toThrow('delegación');
    await db.update(clientes).set({ delegacionEstado: 'ok', puntoVenta: null }).where(eq(clientes.id, clienteId));
    await expect(guardarCierre(db, clienteId, activo, null)).rejects.toThrow('punto de venta');
    await db.update(clientes).set({ puntoVenta: 2 }).where(eq(clientes.id, clienteId));
    await guardarCierre(db, clienteId, activo, null);
    expect(await ajustesDeCierre(db, clienteId)).toMatchObject({ cierre: 'activo', horaCierre: 21 });
    await guardarCierre(db, clienteId, { ...activo, cierre: 'apagado' }, null);
    expect((await ajustesDeCierre(db, clienteId)).cierre).toBe('apagado');
  });
});

describe('cierre diario', () => {
  const activar = async (extra: Partial<Parameters<typeof guardarCierre>[2]> = {}) => {
    await habilitarEmisionReal(db, true, null);
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false, ...extra }, null);
  };

  it('apagado no factura nada', async () => {
    await cobro('20261213', 1000);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ clientes: 0, facturas: 0 });
    expect(await facturas()).toEqual([]);
  });

  it('factura cada cobro confirmado con la fecha del cobro, sin tocar lo demás', async () => {
    await activar();
    const venta = await cobro('20261213', 1500.5);
    const sinConfirmar = await cobro('20261213', 700, { origen: 'regla' });
    const noVenta = await cobro('20261213', 800, { estado: 'no_venta', motivo: 'prestamo' });
    const devuelta = await cobro('20261213', 900, { estadoMp: 'refunded' });
    const parcial = await cobro('20261212', 1000, { devuelto: '400.00' });

    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ clientes: 1, facturas: 2, conProblemas: 0 });
    const lista = await facturas();
    expect(lista.map((c) => [c.fecha, c.importe, c.origen, c.estado, c.tipo, c.docTipo, c.concepto]).sort()).toEqual([
      ['20261212', '600.00', 'mercadopago', 'pendiente', 11, 99, 2],
      ['20261213', '1500.50', 'mercadopago', 'pendiente', 11, 99, 2],
    ]);
    // Concepto servicios: el período y el vencimiento son el día del cobro.
    expect(lista.find((c) => c.fecha === '20261213')).toMatchObject({ servicioDesde: '20261213', servicioHasta: '20261213', vencimientoPago: '20261213' });
    expect((await fila(venta.id)).comprobanteId).toBe(lista.find((c) => c.fecha === '20261213')!.id);
    expect((await fila(parcial.id)).comprobanteId).not.toBeNull();
    for (const m of [sinConfirmar, noVenta, devuelta]) expect((await fila(m.id)).comprobanteId).toBeNull();
  });

  it('no repite el mismo día ni vuelve a facturar lo ya facturado', async () => {
    await activar();
    await cobro('20261213', 1000);
    await cierreDiario(db, enviar, NOCHE);
    await cobro('20261214', 500);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ clientes: 0, facturas: 0 });
    expect((await facturas()).length).toBe(1);
    // Al otro día entra solo lo nuevo.
    expect(await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000))).toMatchObject({ clientes: 1, facturas: 1 });
    expect((await facturas()).length).toBe(2);
  });

  it('espera a la hora elegida', async () => {
    await activar({ horaCierre: 23 });
    await cobro('20261213', 1000);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ clientes: 0 });
    expect(await cierreDiario(db, enviar, new Date('2026-12-15T02:30:00Z'))).toMatchObject({ clientes: 1, facturas: 1 });
  });

  it('con factura global hace una por día con el total', async () => {
    await activar({ facturaGlobal: true });
    const a = await cobro('20261213', 1000);
    const b = await cobro('20261213', 250.25);
    const c = await cobro('20261212', 300);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 2 });
    const lista = await facturas();
    expect(lista.map((x) => [x.fecha, x.importe]).sort()).toEqual([['20261212', '300.00'], ['20261213', '1250.25']]);
    expect((await fila(a.id)).comprobanteId).toBe((await fila(b.id)).comprobanteId);
    expect((await fila(c.id)).comprobanteId).not.toBe((await fila(a.id)).comprobanteId);
  });

  it('avisa al contador, una sola vez, de lo que no se puede facturar', async () => {
    await activar();
    const vencido = await cobro('20261201', 1000); // venció el 11/12
    const grande = await cobro('20261213', 20_000_000); // pide identificar al comprador
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 0, conProblemas: 2 });
    expect(await facturas()).toEqual([]);
    expect((await fila(vencido.id)).facturacionError).toContain('plazo');
    expect((await fila(grande.id)).facturacionError).toContain('identificar');
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ para: 'contador@example.test' });
    expect(mails[0]!.texto).toContain('Cliente de prueba');
    expect(mails[0]!.texto).toContain('Venció el plazo');

    // Al otro día se reintenta, pero ya no se avisa de nuevo.
    await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000));
    expect(mails).toHaveLength(1);
  });

  it("no fecha hacia atrás de la última factura del punto de venta, que ARCA rechazaría", async () => {
    await activar();
    await db.insert(comprobantes).values({ clienteId, tipo: 11, puntoVenta: 2, numero: 1, fecha: "20261213", concepto: 2, docTipo: 99, docNro: "0", condicionIvaReceptor: 5, importe: "100.00", estado: "emitido" });
    const atras = await cobro("20261212", 500);
    const mismoDia = await cobro("20261213", 600);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 1, conProblemas: 1 });
    expect((await fila(atras.id)).facturacionError).toContain("fecha anterior");
    expect((await fila(atras.id)).comprobanteId).toBeNull();
    expect((await fila(mismoDia.id)).comprobanteId).not.toBeNull();
    expect(mails[0]!.texto).toContain("fecha anterior");
  });

  it('avisa de lo que sigue sin confirmar cuando falta poco, y si no hay mail lo deja para después', async () => {
    await activar();
    const urgente = await cobro('20261205', 1000, { origen: 'regla' }); // se puede fechar hasta el 15/12
    await cobro('20261210', 500, { origen: 'regla' }); // todavía falta
    const vencido = await cobro('20261201', 400, { origen: 'regla', estado: 'pendiente' });
    const noVenta = await cobro('20261205', 300, { origen: 'regla', estado: 'no_venta', motivo: 'cuenta_propia' });

    // Sin envío de mails no se marca nada.
    expect(await cierreDiario(db, null, NOCHE)).toMatchObject({ avisos: 2 });
    expect((await fila(urgente.id)).escalado).toBeNull();

    // Al día siguiente, con los mails funcionando, se avisa.
    await db.update(reglasCobros).set({ ultimoCierre: null });
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ avisos: 2 });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.texto).toMatch(/1 cobro\(s\) sin confirmar por \$1\.000,00/);
    expect(mails[0]!.texto).toMatch(/ya venció/);
    expect((await fila(urgente.id)).escalado).not.toBeNull();
    expect((await fila(vencido.id)).escalado).not.toBeNull();
    expect((await fila(noVenta.id)).escalado).toBeNull();
  });
});

describe('simulación del cierre', () => {
  const modo = (cierre: 'simulacion' | 'activo' | 'apagado', extra: Partial<Parameters<typeof guardarCierre>[2]> = {}) =>
    guardarCierre(db, clienteId, { cierre, horaCierre: 21, facturaGlobal: false, ...extra }, null);
  const simuladas = () => db.select().from(facturasSimuladas);

  it('el seguro general viene apagado y no deja pasar a activo', async () => {
    expect(await emisionRealHabilitada(db)).toBe(false);
    await expect(modo('activo')).rejects.toThrow('no está habilitada');
    await modo('simulacion');
    expect((await ajustesDeCierre(db, clienteId)).cierre).toBe('simulacion');
    expect((await ajustesDeCierre(db, clienteId)).modoDesde).not.toBeNull();
  });

  it('anota lo que habría facturado y no emite nada, ni siquiera sin delegación', async () => {
    await db.update(clientes).set({ delegacionEstado: 'pendiente' }).where(eq(clientes.id, clienteId));
    await modo('simulacion');
    const a = await cobro('20261213', 1500.5);
    const sinConfirmar = await cobro('20261213', 700, { origen: 'regla' });
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ clientes: 1, facturas: 0, simuladas: 1, conProblemas: 0 });
    expect(await facturas()).toEqual([]);
    expect((await simuladas()).map((x) => [x.fecha, x.importe, x.cobros])).toEqual([['20261213', '1500.50', 1]]);
    expect((await fila(a.id)).simuladaId).not.toBeNull();
    expect((await fila(a.id)).comprobanteId).toBeNull();
    expect((await fila(sinConfirmar.id)).simuladaId).toBeNull();

    // Al otro día no repite lo ya simulado.
    expect(await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000))).toMatchObject({ simuladas: 0 });
    expect(await simuladas()).toHaveLength(1);
  });

  it('con factura global simula una por día', async () => {
    await modo('simulacion', { facturaGlobal: true });
    await cobro('20261213', 1000);
    await cobro('20261213', 250.25);
    await cobro('20261212', 300);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ simuladas: 2 });
    expect((await simuladas()).map((x) => [x.fecha, x.importe, x.cobros]).sort()).toEqual([['20261212', '300.00', 1], ['20261213', '1250.25', 2]]);
  });

  it('aplica los mismos controles y avisa, marcando que es una simulación', async () => {
    await modo('simulacion');
    const vencido = await cobro('20261201', 1000);
    const grande = await cobro('20261213', 20_000_000);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ simuladas: 0, conProblemas: 2 });
    expect((await fila(vencido.id)).facturacionError).toContain('plazo');
    expect((await fila(grande.id)).facturacionError).toContain('identificar');
    expect(mails[0]!.texto).toContain('simulación: no se emitió nada');
    expect(await simuladas()).toEqual([]);
  });

  it('respeta el orden de fechas también entre lo simulado', async () => {
    await modo('simulacion');
    await cobro('20261213', 600);
    await cierreDiario(db, enviar, NOCHE);
    const atras = await cobro('20261212', 500);
    await db.update(reglasCobros).set({ ultimoCierre: null });
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ simuladas: 0, conProblemas: 1 });
    expect((await fila(atras.id)).facturacionError).toContain('fecha anterior');
  });

  it('un cliente en "activo" con el seguro apagado solo simula', async () => {
    await modo('simulacion');
    await db.update(reglasCobros).set({ cierre: 'activo' });
    await cobro('20261213', 1000);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 0, simuladas: 1 });
    expect(await facturas()).toEqual([]);
  });

  it('al habilitar y pasar a activo se emite lo que quedó simulado', async () => {
    await modo('simulacion');
    const a = await cobro('20261213', 1000);
    await cierreDiario(db, enviar, NOCHE);
    expect(await facturas()).toEqual([]);

    await habilitarEmisionReal(db, true, null);
    await modo('activo', { simulados: 'emitir' });
    expect(await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000))).toMatchObject({ facturas: 1, simuladas: 0 });
    expect((await facturas()).map((c) => [c.fecha, c.importe])).toEqual([['20261213', '1000.00']]);
    expect((await fila(a.id)).comprobanteId).not.toBeNull();
  });

  it('al pasar a activo hay que elegir qué hacer con lo simulado, y no se emite nada sin elegir', async () => {
    await modo('simulacion');
    const a = await cobro('20261213', 1000);
    await cierreDiario(db, enviar, NOCHE);
    await habilitarEmisionReal(db, true, null);

    await expect(modo('activo')).rejects.toThrow('Elegí qué hacer');
    expect((await ajustesDeCierre(db, clienteId)).cierre).toBe('simulacion');
    expect(await facturas()).toEqual([]);
    expect((await fila(a.id)).simuladaId).not.toBeNull();
  });

  it('si el cliente ya los facturó por fuera, se pasa a activo sin emitir lo simulado', async () => {
    await modo('simulacion');
    const a = await cobro('20261213', 1000);
    await cierreDiario(db, enviar, NOCHE);
    await habilitarEmisionReal(db, true, null);
    await modo('activo', { simulados: 'descartar' });

    // Un cobro nuevo, de hoy, sí se factura; lo simulado queda como estaba.
    const b = await cobro('20261214', 500);
    expect(await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000))).toMatchObject({ facturas: 1 });
    expect((await facturas()).map((c) => c.importe)).toEqual(['500.00']);
    expect((await fila(a.id)).comprobanteId).toBeNull();
    expect((await fila(b.id)).comprobanteId).not.toBeNull();
  });

  it('sin cobros simulados pendientes no pide ninguna decisión', async () => {
    await modo('simulacion');
    await habilitarEmisionReal(db, true, null);
    await modo('activo');
    expect((await ajustesDeCierre(db, clienteId)).cierre).toBe('activo');
  });
});

describe('dos cierres a la vez', () => {
  const activar = async () => {
    await habilitarEmisionReal(db, true, null);
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false }, null);
  };

  it('con el bloqueo, el segundo no hace nada y el cobro se factura una sola vez', async () => {
    await activar();
    const a = await cobro('20261213', 1000);
    const [r1, r2] = await Promise.all([cierreDiario(db, enviar, NOCHE), cierreDiario(db, enviar, NOCHE)]);
    expect([r1.ocupado, r2.ocupado].filter(Boolean)).toHaveLength(1);
    expect(await facturas()).toHaveLength(1);
    expect((await fila(a.id)).comprobanteId).toBe((await facturas())[0]!.id);
    expect(await db.select().from(bloqueos)).toEqual([]); // se soltó al terminar
  });

  it('aunque el bloqueo fallara, el cobro no se factura dos veces ni queda una factura huérfana', async () => {
    await activar();
    const a = await cobro('20261213', 1000);
    await Promise.all([cierreSinBloqueo(db, enviar, NOCHE), cierreSinBloqueo(db, enviar, NOCHE)]);
    const todas = await facturas();
    expect(todas).toHaveLength(1);
    const m = await fila(a.id);
    expect(m.comprobanteId).toBe(todas[0]!.id);
    expect(m.facturacionError).toBeNull();
  });

  it('un bloqueo vencido no frena el cierre; uno vigente sí', async () => {
    await activar();
    await cobro('20261213', 1000);
    await db.insert(bloqueos).values({ clave: 'cierre-diario', dueno: 'otro', hasta: new Date(Date.now() + 60_000) });
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ ocupado: true, facturas: 0 });
    expect(await facturas()).toEqual([]);

    await db.update(bloqueos).set({ hasta: new Date(Date.now() - 1000) });
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 1 });
  });

  it('antes de cerrar a cada cliente se trae lo último de Mercado Pago; si eso falla, ese cliente espera', async () => {
    await activar();
    await cobro('20261213', 1000);
    const vistos: number[] = [];
    await cierreDiario(db, enviar, NOCHE, async (c) => {
      vistos.push(c.id);
      throw new Error('Mercado Pago no contesta');
    });
    expect(vistos).toEqual([clienteId]);
    expect(await facturas()).toEqual([]);
    expect((await ajustesDeCierre(db, clienteId)).ultimoCierre).toBeNull();

    // En la próxima pasada, con Mercado Pago andando, cierra.
    expect(await cierreDiario(db, enviar, NOCHE, async () => {})).toMatchObject({ facturas: 1 });
  });
});

describe('factura por mail al comprador', () => {
  const activarConMail = async (extra: Partial<Parameters<typeof guardarCierre>[2]> = {}) => {
    await habilitarEmisionReal(db, true, null);
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false, enviarFactura: true, ...extra }, null);
  };
  const mailDe = async (mpId: string) => {
    const [m] = await db.select().from(movimientos).where(eq(movimientos.mpId, mpId));
    return (await db.select().from(comprobantes).where(eq(comprobantes.id, m!.comprobanteId!)))[0]!.receptorEmail;
  };

  it('toma el mail con el que pagó, y solo si es válido y hay un solo comprador', async () => {
    await activarConMail();
    await cobro('20261213', 1000, { pagadorEmail: 'comprador@example.test' }); // mp1
    await cobro('20261213', 500, { pagadorEmail: 'esto-no-es-un-mail' }); // mp2
    await cobro('20261213', 300, { tipo: 'cvu', pagadorEmail: null }); // mp3: no informa quién pagó
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ facturas: 3, conProblemas: 0 });
    expect(await mailDe('mp1')).toBe('comprador@example.test');
    expect(await mailDe('mp2')).toBeNull();
    expect(await mailDe('mp3')).toBeNull();
  });

  it('no manda nada si el cliente no lo habilitó ni en la factura global', async () => {
    await activarConMail({ enviarFactura: false });
    await cobro('20261213', 1000, { pagadorEmail: 'comprador@example.test' });
    await cierreDiario(db, enviar, NOCHE);
    expect(await mailDe('mp1')).toBeNull();

    await db.delete(movimientos);
    await db.delete(comprobantes);
    await db.update(reglasCobros).set({ ultimoCierre: null, enviarFactura: true, facturaGlobal: true });
    await cobro('20261214', 1000, { pagadorEmail: 'otro@example.test' });
    await cierreDiario(db, enviar, NOCHE);
    expect(await mailDe('mp2')).toBeNull();
  });

  it('la factura emitida sale por mail al comprador con el PDF', async () => {
    await activarConMail();
    await cobro('20261213', 1000, { pagadorEmail: 'comprador@example.test' });
    await cierreDiario(db, enviar, NOCHE);
    await db.update(comprobantes).set({ estado: 'emitido', numero: 1, cae: '70000000000001', caeVencimiento: '20261223', emitido: new Date() });
    mails = [];
    expect(await enviarFacturasPendientes(db, enviar, { pausaMs: 0 })).toEqual({ enviados: 1, fallidos: 0 });
    expect(mails[0]).toMatchObject({ para: 'comprador@example.test' });
    expect(mails[0]!.asunto).toContain('Factura C');
    expect(mails[0]!.adjuntos).toHaveLength(1);
  });

  it('en simulación no manda nada', async () => {
    await guardarCierre(db, clienteId, { cierre: 'simulacion', horaCierre: 21, facturaGlobal: false, enviarFactura: true }, null);
    await cobro('20261213', 1000, { pagadorEmail: 'comprador@example.test' });
    await cierreDiario(db, enviar, NOCHE);
    expect(await facturas()).toEqual([]);
    expect(await enviarFacturasPendientes(db, enviar, { pausaMs: 0 })).toEqual({ enviados: 0, fallidos: 0 });
  });
});

describe('cuenta de Mercado Pago sin verificar', () => {
  const conectarSinDocumento = () =>
    db.insert(conexionesMp).values({
      clienteId, mpUserId: '555', documentoVerificado: false, cuentaConfirmada: null,
      tokenCifrado: 'x', refreshCifrado: 'x', vence: new Date(Date.now() + 86_400_000),
    });

  it('no se pasa a activo hasta que el contador confirme que la cuenta es del cliente', async () => {
    await habilitarEmisionReal(db, true, null);
    await conectarSinDocumento();
    await expect(guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false }, null)).rejects.toThrow('confirmá');
    await confirmarCuenta(db, clienteId, null);
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false }, null);
    expect((await ajustesDeCierre(db, clienteId)).cierre).toBe('activo');
  });

  it('en simulación no hace falta; y si se desconfirma (otra cuenta), el cierre real no emite y avisa', async () => {
    await habilitarEmisionReal(db, true, null);
    await conectarSinDocumento();
    await guardarCierre(db, clienteId, { cierre: 'simulacion', horaCierre: 21, facturaGlobal: false }, null);
    await cobro('20261213', 1000);
    expect(await cierreDiario(db, enviar, NOCHE)).toMatchObject({ simuladas: 1, facturas: 0 });

    // Se activó cuando la cuenta estaba confirmada y después se reconectó otra sin confirmar.
    await confirmarCuenta(db, clienteId, null);
    await db.update(movimientos).set({ simuladaId: null });
    await guardarCierre(db, clienteId, { cierre: 'activo', horaCierre: 21, facturaGlobal: false }, null);
    await db.update(conexionesMp).set({ cuentaConfirmada: null });
    const r = await cierreDiario(db, enviar, new Date(NOCHE.getTime() + 86_400_000));
    expect(r).toMatchObject({ facturas: 0, conProblemas: 1 });
    expect(await facturas()).toEqual([]);
    expect(mails.at(-1)!.texto).toContain('No se emitió nada');
  });
});
