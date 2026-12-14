import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { clientes, comprobantes } from '../lib/db/schema';
import { crearCliente, importarHistorial } from '../lib/clientes';
import { sincronizarCliente, sincronizarPendientes, type ServicioConsulta } from '../lib/facturacion/sincronizacion';
import { faltaCsv } from '../lib/categorias/historial';

const AHORA = new Date('2026-12-14T15:00:00Z');

/** ARCA con dos puntos de venta; en el 1 hay una factura más vieja que 12 meses. */
function arca(fallar = false) {
  const facturas: Record<string, string[]> = { '1-11': ['20250110', '20260301', '20260401'], '2-11': ['20261201'], '2-13': ['20261202'] };
  let consultas = 0;
  const servicio: ServicioConsulta = {
    async puntosDeVenta() {
      if (fallar) throw new Error('ARCA caído');
      return [{ numero: 1 }, { numero: 2 }];
    },
    async ultimoAutorizado(_cuit, pv, tipo) {
      return facturas[`${pv}-${tipo}`]?.length ?? 0;
    },
    async consultar(_cuit, pv, tipo, numero) {
      consultas++;
      const fecha = facturas[`${pv}-${tipo}`]![numero - 1]!;
      return { numero, fecha, importeTotal: 100, docTipo: 99, docNro: '0', cae: '700', vencimientoCae: fecha, resultado: 'A' };
    },
  };
  return { servicio, consultas: () => consultas };
}

let db: Db;
let clienteId: number;

beforeEach(async () => {
  db = await crear('memory://');
  clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba' }, null)).id;
});

const guardados = async () =>
  (await db.select().from(comprobantes)).map((c) => `${c.puntoVenta}-${c.tipo}-${c.numero}`).sort();

describe('traer de ARCA lo facturado por fuera', () => {
  it('trae los últimos 12 meses de todos los puntos de venta, sin repetir', async () => {
    const primera = arca();
    expect(await sincronizarCliente(db, primera.servicio, clienteId, { ahora: AHORA })).toMatchObject({ nuevos: 4, completo: true });
    expect(await guardados()).toEqual(['1-11-2', '1-11-3', '2-11-1', '2-13-1']);
    const segunda = arca();
    expect((await sincronizarCliente(db, segunda.servicio, clienteId, { ahora: AHORA })).nuevos).toBe(0);
    expect(segunda.consultas()).toBe(1); // solo vuelve a mirar la primera que quedó fuera de los 12 meses
  });

  it('con límite de consultas sigue en la pasada siguiente', async () => {
    await db.update(clientes).set({ delegacionEstado: 'ok' });
    await sincronizarPendientes(db, arca().servicio, { presupuesto: 2, ahora: AHORA });
    expect((await guardados()).length).toBe(2);
    await sincronizarPendientes(db, arca().servicio, { presupuesto: 100, ahora: AHORA });
    expect((await guardados()).length).toBe(4);
    expect(await sincronizarPendientes(db, arca().servicio, { ahora: AHORA })).toMatchObject({ clientes: 0 });
  });

  it('una falla se reintenta al día siguiente', async () => {
    await db.update(clientes).set({ delegacionEstado: 'ok' });
    expect(await sincronizarPendientes(db, arca(true).servicio, { ahora: AHORA })).toMatchObject({ fallidos: 1 });
    expect(await sincronizarPendientes(db, arca().servicio, { ahora: AHORA })).toMatchObject({ clientes: 0 });
    const manana = new Date(AHORA.getTime() + 86_400_000);
    expect(await sincronizarPendientes(db, arca().servicio, { ahora: manana })).toMatchObject({ clientes: 1 });
  });
});

describe('aviso de CSV pendiente', () => {
  const leer = async () => (await db.select().from(clientes).where(eq(clientes.id, clienteId)))[0]!;

  it('falta hasta que se sube, y vuelve a faltar a los 35 días', async () => {
    expect(faltaCsv(await leer())).toBe(true);
    await importarHistorial(db, clienteId, [], null);
    const c = await leer();
    expect(faltaCsv(c)).toBe(false);
    expect(faltaCsv(c, new Date(Date.now() + 36 * 86_400_000))).toBe(true);
  });

  it('no se pide a quien factura solo desde la app', () => {
    expect(faltaCsv({ soloDesdeApp: true, csvImportado: null })).toBe(false);
  });
});
