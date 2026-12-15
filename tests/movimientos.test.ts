import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { movimientos } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { conectar, configMp, type PedirMp } from '../lib/mercadopago/conexion';
import { importarMovimientos, importarPendientes, type BuscadorDePagos } from '../lib/mercadopago/movimientos';
import { movimientosDe, retencionDe, totalesPorMes } from '../lib/mercadopago/totales';
import { datosDelPago } from '../lib/mercadopago/exploracion';

const config = configMp({
  MP_CLIENT_ID: '123',
  MP_CLIENT_SECRET: 'secreto-de-prueba',
  APP_SECRET: 'clave-de-la-app-para-pruebas',
  APP_URL: 'https://app.example.test',
} as unknown as NodeJS.ProcessEnv)!;

const AHORA = new Date('2026-12-14T15:00:00Z');

function pago(id: number, datos: Record<string, unknown>) {
  return { id, status: 'approved', collector_id: 555, payer: { id: '9' }, date_approved: '2026-12-10T12:00:00Z', transaction_amount: 100, ...datos };
}
const transferencia = { operation_type: 'money_transfer', point_of_interaction: { type: 'PSP_TRANSFER' } };
/** Por CVU Mercado Pago pone a la propia cuenta como pagadora; el remitente va en el documento. */
const porCvu = (documento: string) => ({
  operation_type: 'account_fund',
  payment_type_id: 'bank_transfer',
  payer: { id: '555', email: 'propia@example.test', identification: { type: 'CUIT', number: documento } },
});

const PAGOS = [
  pago(1, porCvu('20398616708')), // del propio cliente
  pago(2, { ...porCvu('30111222334'), transaction_details: { net_received_amount: 98.5 } }), // de un tercero, con retención
  pago(3, transferencia),
  pago(4, { operation_type: 'regular_payment', point_of_interaction: { type: 'INSTORE' } }),
  pago(5, { operation_type: 'partition_transfer', payer: { id: '555' } }),
  pago(6, { operation_type: 'regular_payment', collector_id: 77, payer: { id: '555' } }), // compra del cliente
  pago(7, { ...transferencia, status: 'rejected' }),
  pago(8, { ...transferencia, payer: { id: '8', identification: { type: 'DNI', number: '39861670' } } }), // otra cuenta propia
];

const buscador = (pagos: unknown[]): BuscadorDePagos & { pedidos: unknown[][] } => {
  const pedidos: unknown[][] = [];
  return { pedidos, buscarPagos: async (...args) => (pedidos.push(args), pagos) };
};

let db: Db;
let clienteId: number;

beforeEach(async () => {
  db = await crear('memory://');
  clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba' }, null)).id;
  const pedir = (async (url: string) =>
    url.endsWith('/oauth/token')
      ? { access_token: 't', refresh_token: 'r', expires_in: 180 * 86400, user_id: 555 }
      : { id: 555 }) as PedirMp;
  await conectar(db, config, { clienteId, codigo: 'abc' }, pedir);
});

const resumen = async () =>
  (await movimientosDe(db, clienteId)).map((m) => [Number(m.mpId), m.tipo, m.estado]).sort((a, b) => Number(a[0]) - Number(b[0]));

describe('datos de un cobro', () => {
  it('lista cada campo tapando documentos y mails', () => {
    const p = { payer: { email: 'persona@example.test', identification: { number: '20398616708' } }, notas: [], descripcion: 'Varios' };
    expect(datosDelPago(p)).toEqual([
      { campo: 'payer.email', valor: 'pe***st' },
      { campo: 'payer.identification.number', valor: '20***08' },
      { campo: 'descripcion', valor: 'Varios' },
    ]);
  });
});

describe('importar movimientos', () => {
  it('guarda solo lo que entra y propone si es venta', async () => {
    expect(await importarMovimientos(db, clienteId, buscador(PAGOS), AHORA)).toEqual({ nuevos: 5 });
    expect(await resumen()).toEqual([
      // Por CVU, aunque figure el documento del cliente, no se sabe quién mandó.
      [1, 'cvu', 'pendiente'],
      [2, 'cvu', 'pendiente'],
      [3, 'transferencia', 'pendiente'],
      [4, 'qr', 'venta'],
      [8, 'transferencia', 'no_venta'],
    ]);
    const bancaria = (await movimientosDe(db, clienteId)).find((m) => m.mpId === '1')!;
    expect(bancaria).toMatchObject({ pagadorDoc: null, pagadorEmail: null });
    const lista = await movimientosDe(db, clienteId);
    expect(['1', '2'].map((n) => retencionDe(lista.find((m) => m.mpId === n)!))).toEqual([0, 1.5]);
    expect(totalesPorMes(await movimientosDe(db, clienteId))).toEqual([{ mes: '202612', venta: 100, pendiente: 300, no_venta: 100 }]);
  });

  it('al repetir no duplica ni pisa lo corregido, y toma las devoluciones', async () => {
    await importarMovimientos(db, clienteId, buscador(PAGOS), AHORA);
    await db.update(movimientos).set({ estado: 'no_venta', motivo: 'prestamo' });
    const segunda = buscador([...PAGOS, pago(4, { status: 'refunded', transaction_amount_refunded: 100 })]);
    expect(await importarMovimientos(db, clienteId, segunda, AHORA)).toEqual({ nuevos: 0 });
    expect(segunda.pedidos[0]![3]).toBe('date_last_updated');
    const lista = await movimientosDe(db, clienteId);
    expect(lista.every((m) => m.estado === 'no_venta' && m.motivo === 'prestamo')).toBe(true);
    expect(lista.find((m) => m.mpId === '4')).toMatchObject({ estadoMp: 'refunded', devuelto: '100.00' });
  });

  it('el cron barre cada cuenta como mucho una vez por hora', async () => {
    const crearMp = () => buscador(PAGOS);
    expect(await importarPendientes(db, config, AHORA, crearMp)).toMatchObject({ cuentas: 1, nuevos: 5 });
    expect(await importarPendientes(db, config, AHORA, crearMp)).toMatchObject({ cuentas: 0 });
    expect(await importarPendientes(db, config, new Date(AHORA.getTime() + 2 * 3_600_000), crearMp)).toMatchObject({ cuentas: 1 });
  });
});
