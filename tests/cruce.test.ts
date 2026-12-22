import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { clientes, comprobantes, conexionesMp } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { brechasDeCartera } from '../lib/categorias/resumen';
import { cargarCartera } from '../lib/categorias/tablero';
import { conectar, configMp, type PedirMp } from '../lib/mercadopago/conexion';
import { MercadoPago } from '../lib/mercadopago/client';
import { armarCruce, cargarCruce } from '../lib/mercadopago/cruce';
import { importarMovimientos, importarUltimoAnio, type BuscadorDePagos } from '../lib/mercadopago/movimientos';
import { movimientosDe } from '../lib/mercadopago/totales';
import { pedirJson } from '../lib/http';

// Ninguna prueba de este archivo sale a internet.
vi.mock('../lib/http', async (original) => ({ ...(await original<typeof import('../lib/http')>()), pedirJson: vi.fn() }));

const config = configMp({
  MP_CLIENT_ID: '123',
  MP_CLIENT_SECRET: 'secreto-de-prueba',
  APP_SECRET: 'clave-de-la-app-para-pruebas',
  APP_URL: 'https://app.example.test',
} as unknown as NodeJS.ProcessEnv)!;

const AHORA = new Date('2026-12-22T15:00:00Z');
const dia = (iso: string) => new Date(`${iso}T15:00:00Z`);

const mov = (fecha: string, bruto: number, extra: Record<string, unknown> = {}) => ({
  fecha: dia(fecha),
  tipo: 'qr' as const,
  bruto: String(bruto),
  devuelto: '0',
  estado: 'venta' as const,
  estadoMp: 'approved',
  ...extra,
});

const base = {
  movimientos: [] as ReturnType<typeof mov>[],
  facturado: new Map<string, number>(),
  cliente: { soloDesdeApp: false, csvImportado: dia('2026-12-20') as Date | null },
  conexion: { conectado: dia('2026-12-20'), importado: dia('2026-12-22') as Date | null, cubiertoDesde: dia('2025-12-23') as Date | null },
};
const mes = (c: ReturnType<typeof armarCruce>, m: string) => c.meses.find((x) => x.mes === m)!;

describe('cruce de lo cobrado contra lo facturado', () => {
  it('separa por medio de cobro y deja aparte lo que no está confirmado', () => {
    const c = armarCruce(
      {
        ...base,
        facturado: new Map([['202611', 700]]),
        movimientos: [
          mov('2026-11-05', 1000, { devuelto: '100' }),
          mov('2026-11-06', 200, { tipo: 'cvu' }),
          mov('2026-11-07', 50, { estado: 'pendiente', tipo: 'transferencia' }),
          mov('2026-11-08', 30, { estado: 'no_venta' }),
          mov('2026-11-09', 999, { estadoMp: 'refunded' }),
        ],
      },
      AHORA,
    );
    expect(mes(c, '202611')).toMatchObject({
      cobrosPresenciales: 900,
      transferencias: 200,
      ventas: 1100,
      aConfirmar: 50,
      noVenta: 30,
      facturado: 700,
      sinFacturar: 400,
      falta: [],
    });
    expect(c.meses).toHaveLength(13);
  });

  it('toma el mes según la hora argentina', () => {
    const c = armarCruce({ ...base, movimientos: [{ ...mov('2026-11-01', 100), fecha: new Date('2026-12-01T01:00:00Z') }] }, AHORA);
    expect(mes(c, '202611').ventas).toBe(100);
  });

  it('no compara los meses con datos a medias', () => {
    const c = armarCruce(
      { ...base, conexion: { ...base.conexion, cubiertoDesde: dia('2026-10-15') }, movimientos: [mov('2026-10-20', 5000)] },
      AHORA,
    );
    expect(mes(c, '202610').falta).toEqual(['mercadopago']);
    expect(mes(c, '202611').falta).toEqual([]);
    // Solo noviembre: ni octubre (incompleto) ni diciembre (en curso).
    expect(c.total).toMatchObject({ meses: 1, ventas: 0 });
    expect(c.hayBrecha).toBe(false);
  });

  it('pide el CSV bajado después de terminado el mes, salvo que facture solo desde la app', () => {
    const csvImportado = dia('2026-11-20');
    const c = armarCruce({ ...base, cliente: { soloDesdeApp: false, csvImportado } }, AHORA);
    expect(mes(c, '202610').falta).toEqual([]);
    expect(mes(c, '202611').falta).toEqual(['facturas']);
    const solo = armarCruce({ ...base, cliente: { soloDesdeApp: true, csvImportado: null } }, AHORA);
    expect(mes(solo, '202611').falta).toEqual([]);
  });

  it('sin conexión o sin importar, faltan los cobros', () => {
    expect(armarCruce({ ...base, conexion: null as never }, AHORA).total).toBeNull();
    expect(mes(armarCruce({ ...base, conexion: { ...base.conexion, importado: null } }, AHORA), '202611').falta).toEqual(['mercadopago']);
  });

  it('marca la diferencia por el acumulado y avisa si subió', () => {
    const c = armarCruce(
      {
        ...base,
        movimientos: [mov('2026-10-10', 1000), mov('2026-11-10', 1000)],
        facturado: new Map([['202610', 900], ['202611', 600]]),
      },
      AHORA,
    );
    expect(c.total).toMatchObject({ ventas: 2000, facturado: 1500, sinFacturar: 500 });
    expect(c.hayBrecha).toBe(true);
    expect(c.subio).toBe(true);
    // Facturar en noviembre lo cobrado en octubre no es una brecha.
    const corrido = armarCruce({ ...base, movimientos: [mov('2026-10-30', 1000)], facturado: new Map([['202611', 1000]]) }, AHORA);
    expect(corrido.hayBrecha).toBe(false);
  });
});

describe('traer el último año', () => {
  let db: Db;
  let clienteId: number;
  const pago = (id: number, fecha: string) => ({
    id,
    status: 'approved',
    collector_id: 555,
    payer: { id: '9' },
    operation_type: 'regular_payment',
    point_of_interaction: { type: 'INSTORE' },
    date_approved: fecha,
    transaction_amount: 1000,
  });
  const PAGOS = [pago(1, '2026-03-10T12:00:00Z'), pago(2, '2026-12-20T12:00:00Z')];
  /** Devuelve lo que cae en el tramo pedido, como Mercado Pago. */
  const buscador = () => {
    const tramos: [Date, Date][] = [];
    const mp: BuscadorDePagos = {
      buscarPagos: async (desde, hasta) => {
        tramos.push([desde, hasta]);
        return PAGOS.filter((p) => new Date(p.date_approved) >= desde && new Date(p.date_approved) < hasta);
      },
    };
    return { mp, tramos };
  };

  beforeEach(async () => {
    db = await crear('memory://');
    clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba' }, null)).id;
    const pedir = (async (url: string) =>
      url.endsWith('/oauth/token')
        ? { access_token: 't', refresh_token: 'r', expires_in: 180 * 86400, user_id: 555 }
        : { id: 555 }) as PedirMp;
    await conectar(db, config, { clienteId, codigo: 'abc' }, pedir, AHORA);
  });

  const conexion = async () => (await db.select().from(conexionesMp).where(eq(conexionesMp.clienteId, clienteId)))[0]!;

  it('pide de a tramos de 30 días, sin huecos, y guarda desde cuándo está completo', async () => {
    const { mp, tramos } = buscador();
    expect(await importarUltimoAnio(db, clienteId, mp, AHORA)).toEqual({ nuevos: 2 });
    for (let i = 1; i < tramos.length; i++) expect(tramos[i]![0]).toEqual(tramos[i - 1]![1]);
    expect(tramos.at(-1)![1]).toEqual(AHORA);
    expect((await conexion()).cubiertoDesde).toEqual(new Date(AHORA.getTime() - 364 * 86_400_000));
    expect(await importarUltimoAnio(db, clienteId, mp, AHORA)).toEqual({ nuevos: 0 });
  });

  it('lo viejo entra sin avisos del cierre y lo reciente no', async () => {
    await importarUltimoAnio(db, clienteId, buscador().mp, AHORA);
    const porId = new Map((await movimientosDe(db, clienteId)).map((m) => [m.mpId, m.escalado]));
    expect(porId.get('1')).toEqual(AHORA);
    expect(porId.get('2')).toBeNull();
  });

  it('el barrido común sigue desde donde iba', async () => {
    await importarMovimientos(db, clienteId, buscador().mp, dia('2026-12-21'));
    expect((await conexion()).cubiertoDesde).toEqual(new Date(dia('2026-12-21').getTime() - 30 * 86_400_000));
    await importarUltimoAnio(db, clienteId, buscador().mp, AHORA);
    expect((await conexion()).importado).toEqual(dia('2026-12-21'));
  });

  it('si un tramo falla, no se da por completo', async () => {
    let n = 0;
    const falla: BuscadorDePagos = { buscarPagos: async () => (++n > 3 ? Promise.reject(new Error('corte')) : []) };
    await expect(importarUltimoAnio(db, clienteId, falla, AHORA)).rejects.toThrow('corte');
    expect((await conexion()).cubiertoDesde).toBeNull();
  });

  it('el resumen semanal nombra a quien tiene diferencia', async () => {
    await importarUltimoAnio(db, clienteId, buscador().mp, AHORA);
    await db.update(clientes).set({ csvImportado: AHORA }).where(eq(clientes.id, clienteId));
    await db.insert(comprobantes).values({
      clienteId,
      tipo: 11,
      puntoVenta: 1,
      numero: 1,
      fecha: '20260315',
      concepto: 2,
      docTipo: 99,
      docNro: '0',
      condicionIvaReceptor: 5,
      importe: '100.00',
      estado: 'emitido',
    });
    expect((await cargarCruce(db, clienteId, AHORA)).total).toMatchObject({ ventas: 1000, facturado: 100 });
    const lineas = await brechasDeCartera(db, await cargarCartera(db, '20261222'), AHORA);
    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toContain('Cliente de prueba');
  });
});

describe('búsqueda de pagos', () => {
  it('no saltea nada si Mercado Pago devuelve páginas más chicas que lo pedido', async () => {
    const pedidos: string[] = [];
    vi.mocked(pedirJson).mockImplementation(async (url: string) => {
      const offset = Number(new URL(url).searchParams.get('offset'));
      pedidos.push(String(offset));
      const results = Array.from({ length: Math.min(50, 120 - offset) }, (_, i) => ({ id: offset + i }));
      return { results, paging: { total: 120 } } as never;
    });
    const pagos = await new MercadoPago('t').buscarPagos(new Date('2026-11-01'), AHORA);
    expect(pagos.map((p) => p.id)).toEqual(Array.from({ length: 120 }, (_, i) => i));
    expect(pedidos).toEqual(['0', '50', '100']);
  });
});
