import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { bloqueos, clientes, comprobantes, configuracion } from '../lib/db/schema';
import { procesarCola, type ServicioFacturacion } from '../lib/facturacion/emision';
import { crearComprobante, CLAVE_LIMITE_CF } from '../lib/facturacion/nuevo-comprobante';
import { crearCliente, importarHistorial, verificarDelegacion } from '../lib/clientes';
import type { DetalleComprobante } from '../lib/arca/wsfe';
import { ErrorArca } from '../lib/arca/xml';

/** ARCA simulado: guarda lo emitido en memoria y permite provocar fallas. */
class ArcaFalso implements ServicioFacturacion {
  emitidos = new Map<string, DetalleComprobante & { cae: string }>();
  falla: 'ninguna' | 'corte_despues_de_emitir' | 'corte_antes' | 'rechazo' | 'error_arca' = 'ninguna';
  pedidos = 0;
  delegado = true;

  private clave(cuit: string, pv: number, tipo: number, n: number) {
    return `${cuit}-${pv}-${tipo}-${n}`;
  }
  async ultimoAutorizado(cuit: string, pv: number, tipo: number) {
    let max = 0;
    for (const k of this.emitidos.keys()) {
      const [c, p, t, n] = k.split('-');
      if (c === cuit && Number(p) === pv && Number(t) === tipo) max = Math.max(max, Number(n));
    }
    return max;
  }
  async solicitarCAE(cuit: string, pv: number, tipo: number, dets: DetalleComprobante[]) {
    this.pedidos++;
    const d = dets[0]!;
    if (this.falla === 'corte_antes') throw new Error('socket hang up');
    if (this.falla === 'error_arca') throw new ErrorArca('[600] ValidacionDeToken', [{ codigo: '600', mensaje: 'ValidacionDeToken' }]);
    if (this.falla === 'rechazo') {
      return { resultado: 'R', errores: [], eventos: [], detalles: [{ numero: d.numero, resultado: 'R', observaciones: [{ codigo: '10015', mensaje: 'Documento inválido' }] }] };
    }
    if (d.numero !== (await this.ultimoAutorizado(cuit, pv, tipo)) + 1) throw new ErrorArca('[10016] número no correlativo', [{ codigo: '10016', mensaje: 'no correlativo' }]);
    const cae = String(70000000000000 + this.pedidos);
    this.emitidos.set(this.clave(cuit, pv, tipo, d.numero), { ...d, cae });
    if (this.falla === 'corte_despues_de_emitir') throw new Error('timeout');
    return { resultado: 'A', errores: [], eventos: [], detalles: [{ numero: d.numero, resultado: 'A', cae, vencimientoCae: '20261231', observaciones: [] }] };
  }
  async consultar(cuit: string, pv: number, tipo: number, n: number) {
    const e = this.emitidos.get(this.clave(cuit, pv, tipo, n));
    if (!e) return null;
    return { numero: n, fecha: String(e.fecha), importeTotal: e.importeTotal, docTipo: e.docTipo, docNro: e.docNro, cae: e.cae, vencimientoCae: '20261231', resultado: 'A' };
  }
  async puntosDeVenta() {
    if (!this.delegado) throw new ErrorArca('Computador no autorizado', [{ codigo: 'coe.notAuthorized', mensaje: 'no autorizado' }]);
    return [{ numero: 2, bloqueado: false, fechaBaja: null }];
  }
}

let db: Db;
let arca: ArcaFalso;
let clienteId: number;

const factura = (importe = 1000) => ({
  clienteId,
  tipo: 11,
  fecha: '2026-12-12',
  concepto: 1,
  docTipo: 99,
  docNro: '0',
  condicionIvaReceptor: 5,
  importe,
});

/** Simula que pasó el tiempo de espera de un comprobante "emitiendo". */
async function envejecer() {
  await db.update(comprobantes).set({ ultimoIntento: new Date(Date.now() - 10 * 60_000) });
}

beforeEach(async () => {
  db = await crear('memory://');
  arca = new ArcaFalso();
  const c = await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2 }, null);
  clienteId = c.id;
});

describe('cola de emisión', () => {
  it('emite en orden con números correlativos', async () => {
    await crearComprobante(db, factura(100), null);
    await crearComprobante(db, factura(200), null);
    const r = await procesarCola(db, arca);
    expect(r.emitidos).toBe(2);
    const filas = await db.select().from(comprobantes).orderBy(comprobantes.id);
    expect(filas.map((f) => [f.numero, f.estado])).toEqual([[1, 'emitido'], [2, 'emitido']]);
    expect(filas[0]!.cae).toBeTruthy();
  });

  it('si se corta después de que ARCA emitió, recupera el CAE sin volver a emitir', async () => {
    await crearComprobante(db, factura(), null);
    arca.falla = 'corte_despues_de_emitir';
    await procesarCola(db, arca);
    let [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('emitiendo');
    expect(f!.numero).toBe(1);

    arca.falla = 'ninguna';
    await procesarCola(db, arca); // todavía no venció la espera: no lo toca
    expect(arca.pedidos).toBe(1);
    await envejecer();
    const r = await procesarCola(db, arca);
    expect(r.recuperados).toBe(1);
    [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('emitido');
    expect(f!.cae).toBe(arca.emitidos.get('20398616708-2-11-1')!.cae);
    expect(arca.pedidos).toBe(1); // nunca se pidió dos veces
  });

  it('si se corta antes de que ARCA emita, libera el número y reintenta', async () => {
    await crearComprobante(db, factura(), null);
    arca.falla = 'corte_antes';
    await procesarCola(db, arca);
    arca.falla = 'ninguna';
    await envejecer();
    await procesarCola(db, arca);
    const [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('emitido');
    expect(f!.numero).toBe(1);
  });

  it('un rechazo de ARCA queda registrado y no consume número', async () => {
    await crearComprobante(db, factura(), null);
    arca.falla = 'rechazo';
    const r = await procesarCola(db, arca);
    expect(r.rechazados).toBe(1);
    const [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('rechazado');
    expect(f!.numero).toBeNull();
    expect(f!.errores?.[0]?.codigo).toBe('10015');
  });

  it('un error de ARCA deja el comprobante para reintentar', async () => {
    await crearComprobante(db, factura(), null);
    arca.falla = 'error_arca';
    await procesarCola(db, arca);
    let [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('error');
    expect(f!.numero).toBeNull();
    arca.falla = 'ninguna';
    await procesarCola(db, arca);
    [f] = await db.select().from(comprobantes);
    expect(f!.estado).toBe('emitido');
    expect(f!.intentos).toBe(2);
  });
});

describe('validaciones al crear', () => {
  it('exige identificar al consumidor final por encima del límite configurado', async () => {
    await db.insert(configuracion).values({ clave: CLAVE_LIMITE_CF, valor: 500000 });
    await expect(crearComprobante(db, factura(600000), null)).rejects.toThrow(/identificar/);
    await expect(crearComprobante(db, { ...factura(600000), docTipo: 96, docNro: '30111222', receptorNombre: 'Comprador', receptorDomicilio: 'Calle 1' }, null)).resolves.toBeTruthy();
  });

  it('rechaza CUIT de receptor inválido y servicios sin período', async () => {
    await expect(crearComprobante(db, { ...factura(), docTipo: 80, docNro: '20111111111', condicionIvaReceptor: 6 }, null)).rejects.toThrow();
    await expect(crearComprobante(db, { ...factura(), concepto: 2 }, null)).rejects.toThrow();
  });

  it('rechaza un cliente con CUIT inválido', async () => {
    await expect(crearCliente(db, { cuit: '20-12345678-0', nombre: 'X' }, null)).rejects.toThrow();
  });
});

describe('clientes', () => {
  it('verifica la delegación y detecta cuando falta', async () => {
    expect((await verificarDelegacion(db, arca, clienteId)).estado).toBe('ok');
    arca.delegado = false;
    const r = await verificarDelegacion(db, arca, clienteId);
    expect(r.estado).toBe('error');
    expect(r.detalle).toMatch(/no muestra la delegación/);
    expect(r.detalle).not.toMatch(/volvé a verificar/);
    const [c] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
    expect(c!.delegacionEstado).toBe('error');
  });

  it('si el pase de ARCA sigue vigente, dice desde cuándo reintentar', async () => {
    arca.delegado = false;
    // 14/12/2099 03:42 de Argentina.
    const conPase = Object.assign(arca, { paseVence: async () => new Date('2099-12-14T06:42:00Z') });
    const r = await verificarDelegacion(db, conPase, clienteId);
    expect(r.detalle).toContain('volvé a verificar después del 14/12 a las 03:42');
  });

  it('importa historial sin duplicar', async () => {
    const filas = [
      { fecha: '20260115', tipo: 11, puntoVenta: 1, numero: 10, cae: '1', docTipo: 99, docNro: '0', receptorNombre: null, importe: 5000 },
      { fecha: '20260116', tipo: 11, puntoVenta: 1, numero: 11, cae: '2', docTipo: 99, docNro: '0', receptorNombre: null, importe: 7000 },
    ];
    expect(await importarHistorial(db, clienteId, filas, null)).toEqual({ importados: 2, repetidos: 0 });
    expect(await importarHistorial(db, clienteId, filas, null)).toEqual({ importados: 0, repetidos: 2 });
  });
});

describe('cola de emisión: superposición', () => {
  it('dos pasadas a la vez: una sola trabaja y cada comprobante se pide una vez a ARCA', async () => {
    await crearComprobante(db, factura(100), null);
    await crearComprobante(db, factura(200), null);
    const [a, b] = await Promise.all([procesarCola(db, arca), procesarCola(db, arca)]);
    expect([a.ocupada, b.ocupada].filter(Boolean)).toHaveLength(1);
    expect(arca.pedidos).toBe(2);
    const filas = await db.select().from(comprobantes).orderBy(comprobantes.id);
    expect(filas.map((f) => [f.numero, f.estado])).toEqual([[1, 'emitido'], [2, 'emitido']]);
    expect(await db.select().from(bloqueos)).toEqual([]);
  });

  it('una pasada ocupada no toca nada: los comprobantes siguen pendientes', async () => {
    await crearComprobante(db, factura(100), null);
    await db.insert(bloqueos).values({ clave: 'cola-de-emision', dueno: 'otro', hasta: new Date(Date.now() + 60_000) });
    expect(await procesarCola(db, arca)).toMatchObject({ ocupada: true, emitidos: 0 });
    expect(arca.pedidos).toBe(0);
    expect((await db.select().from(comprobantes))[0]!.estado).toBe('pendiente');
  });

  it('si uno de la serie falla por un problema pasajero, los que le siguen esperan para no adelantarle la fecha', async () => {
    await crearComprobante(db, { ...factura(100), fecha: '2026-12-13' }, null);
    await crearComprobante(db, { ...factura(200), fecha: '2026-12-14' }, null);
    arca.falla = 'error_arca';
    const r = await procesarCola(db, arca);
    expect(arca.pedidos).toBe(1); // el segundo ni se intentó
    expect(r).toMatchObject({ emitidos: 0, conError: 1 });
    expect((await db.select().from(comprobantes).orderBy(comprobantes.id)).map((c) => c.estado)).toEqual(['error', 'pendiente']);

    arca.falla = 'ninguna';
    expect(await procesarCola(db, arca)).toMatchObject({ emitidos: 2 });
    expect((await db.select().from(comprobantes).orderBy(comprobantes.id)).map((c) => [c.numero, c.fecha])).toEqual([[1, '20261213'], [2, '20261214']]);
  });

  it('con un cliente indicado, la pasada procesa solo la cola de ese cliente', async () => {
    const otro = (await crearCliente(db, { cuit: '20111111112', nombre: 'Otro cliente', puntoVenta: 3 }, null)).id;
    await crearComprobante(db, factura(100), null);
    await crearComprobante(db, { ...factura(200), clienteId: otro }, null);
    expect(await procesarCola(db, arca, 50, otro)).toMatchObject({ emitidos: 1 });
    const filas = await db.select().from(comprobantes).orderBy(comprobantes.id);
    expect(filas.map((f) => [f.clienteId, f.estado])).toEqual([[clienteId, 'pendiente'], [otro, 'emitido']]);
  });

  it('otro cliente no queda frenado por el error de uno', async () => {
    const otro = (await crearCliente(db, { cuit: '20111111112', nombre: 'Otro cliente', puntoVenta: 3 }, null)).id;
    await crearComprobante(db, { ...factura(100) }, null);
    await crearComprobante(db, { ...factura(200), clienteId: otro }, null);
    arca.falla = 'error_arca';
    await procesarCola(db, arca);
    expect(arca.pedidos).toBe(2); // uno por cada serie
  });

});
