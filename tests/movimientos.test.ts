import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { movimientos } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { conectar, configMp, type PedirMp } from '../lib/mercadopago/conexion';
import { importarMovimientos, importarPendientes, type BuscadorDePagos } from '../lib/mercadopago/movimientos';
import { movimientosDe, retencionDe, totalesPorMes } from '../lib/mercadopago/totales';
import { datosDelPago } from '../lib/mercadopago/exploracion';
import { auditoria } from '../lib/db/schema';
import { bandejaDe, confirmar, confirmarPropuestas, contarSinConfirmar, sugerenciasDeReglas } from '../lib/mercadopago/bandeja';
import {
  agregarRemitente,
  clasificar,
  guardarAjustes,
  mismoDocumento,
  quitarRemitente,
  reaplicar,
  REGLAS_INICIALES,
  reglasDe,
  remitentesDe,
} from '../lib/mercadopago/reglas';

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

  it('un contracargo cuenta como devuelto por todo el cobro, aunque Mercado Pago no informe reintegro', async () => {
    await importarMovimientos(db, clienteId, buscador([pago(7, { transaction_amount: 250 })]), AHORA);
    await importarMovimientos(db, clienteId, buscador([pago(7, { transaction_amount: 250, status: 'charged_back', transaction_amount_refunded: 0 })]), AHORA);
    expect((await movimientosDe(db, clienteId)).find((m) => m.mpId === '7')).toMatchObject({ estadoMp: 'charged_back', devuelto: '250.00' });
  });

  it('el cron barre cada cuenta como mucho una vez por hora', async () => {
    const crearMp = () => buscador(PAGOS);
    expect(await importarPendientes(db, config, AHORA, crearMp)).toMatchObject({ cuentas: 1, nuevos: 5 });
    expect(await importarPendientes(db, config, AHORA, crearMp)).toMatchObject({ cuentas: 0 });
    expect(await importarPendientes(db, config, new Date(AHORA.getTime() + 2 * 3_600_000), crearMp)).toMatchObject({ cuentas: 1 });
  });
});

describe('reglas de clasificación', () => {
  const CUIT = '20398616708';
  const cobro = (datos: Partial<Parameters<typeof clasificar>[0]> = {}) => ({ tipo: 'transferencia' as const, bruto: 1000, ...datos });

  it('sin ajustes rigen las iniciales', () => {
    expect(clasificar(cobro({ tipo: 'qr' }), REGLAS_INICIALES, CUIT)).toEqual({ estado: 'venta', motivo: null });
    expect(clasificar(cobro({ tipo: 'cvu' }), REGLAS_INICIALES, CUIT)).toEqual({ estado: 'pendiente', motivo: null });
    expect(clasificar(cobro({ documento: '39861670' }), REGLAS_INICIALES, CUIT)).toEqual({ estado: 'no_venta', motivo: 'cuenta_propia' });
  });

  it('reconoce al remitente por documento (DNI o CUIT) o por nombre sin tildes ni mayúsculas', () => {
    expect(mismoDocumento('20-12345678-3', '12.345.678')).toBe(true);
    expect(mismoDocumento('12345678', '12345679')).toBe(false);
    const reglas = {
      ...REGLAS_INICIALES,
      remitentes: [
        { documento: '12345678', nombre: null },
        { documento: null, nombre: 'María  Pérez' },
      ],
    };
    const excluido = { estado: 'no_venta', motivo: 'remitente_excluido' };
    expect(clasificar(cobro({ documento: '20123456783' }), reglas, CUIT)).toEqual(excluido);
    expect(clasificar(cobro({ nombre: 'MARIA PEREZ' }), reglas, CUIT)).toEqual(excluido);
    expect(clasificar(cobro({ nombre: 'Maria Gomez' }), reglas, CUIT)).toEqual({ estado: 'pendiente', motivo: null });
    // Con documento cargado no se mira el nombre: dos personas pueden llamarse igual.
    expect(clasificar(cobro({ nombre: 'Otro' }), { ...REGLAS_INICIALES, remitentes: [{ documento: '1234567', nombre: 'Otro' }] }, CUIT)).toEqual({ estado: 'pendiente', motivo: null });
  });

  it('aplica el monto mínimo y los tipos que el cliente elige', () => {
    const reglas = { ...REGLAS_INICIALES, montoMinimo: 500, tiposVenta: ['qr' as const, 'transferencia' as const] };
    expect(clasificar(cobro({ tipo: 'qr', bruto: 499.99 }), reglas, CUIT)).toEqual({ estado: 'no_venta', motivo: 'monto_minimo' });
    expect(clasificar(cobro({ tipo: 'qr', bruto: 500 }), reglas, CUIT)).toEqual({ estado: 'venta', motivo: null });
    expect(clasificar(cobro({ tipo: 'transferencia' }), reglas, CUIT)).toEqual({ estado: 'venta', motivo: null });
    expect(clasificar(cobro({ tipo: 'point' }), reglas, CUIT)).toEqual({ estado: 'pendiente', motivo: null });
  });

  it('valida lo que se carga', async () => {
    await expect(agregarRemitente(db, clienteId, { motivo: 'familiar' })).rejects.toThrow('documento o el nombre');
    await expect(agregarRemitente(db, clienteId, { documento: '123', motivo: 'familiar' })).rejects.toThrow('DNI');
    await expect(agregarRemitente(db, clienteId, { nombre: 'Ana', motivo: 'inventado' })).rejects.toThrow('motivo');
  });

  it('al cambiarlas se rehace lo propuesto, no lo corregido a mano, y la importación las usa', async () => {
    const con = (id: number, nombre: string, monto = 100) =>
      pago(id, { ...transferencia, transaction_amount: monto, payer: { id: String(id), first_name: nombre, last_name: 'Prueba' } });
    await importarMovimientos(db, clienteId, buscador([con(21, 'Ana'), con(22, 'Beto'), con(23, 'Ana', 50), pago(4, { operation_type: 'regular_payment', point_of_interaction: { type: 'INSTORE' } })]), AHORA);
    const estados = async () => Object.fromEntries((await movimientosDe(db, clienteId)).map((m) => [m.mpId, m.estado + (m.motivo ? ':' + m.motivo : '')]));
    expect(await estados()).toEqual({ 21: 'pendiente', 22: 'pendiente', 23: 'pendiente', 4: 'venta' });

    // Beto lo confirmó una persona: las reglas no lo tocan.
    await db.update(movimientos).set({ estado: 'venta', origen: 'manual' }).where(eq(movimientos.mpId, '22'));
    const ana = await agregarRemitente(db, clienteId, { nombre: 'ana prueba', motivo: 'familiar' });
    await agregarRemitente(db, clienteId, { nombre: 'Beto Prueba', motivo: 'prestamo' });
    await guardarAjustes(db, clienteId, { montoMinimo: 60, tiposVenta: ['qr', 'point', 'link'] });
    expect(await reaplicar(db, clienteId, '20398616708')).toBe(2);
    expect(await estados()).toEqual({ 21: 'no_venta:remitente_excluido', 22: 'venta', 23: 'no_venta:remitente_excluido', 4: 'venta' });

    // Sacar al remitente deja a Ana según monto y tipo; el cobro chico queda bajo el mínimo.
    await quitarRemitente(db, clienteId, ana.id);
    expect(await reaplicar(db, clienteId, '20398616708')).toBe(2);
    expect(await estados()).toMatchObject({ 21: 'pendiente', 23: 'no_venta:monto_minimo' });
    expect((await remitentesDe(db, clienteId)).length).toBe(1);

    // Un cobro nuevo ya entra con las reglas del cliente.
    await importarMovimientos(db, clienteId, buscador([con(24, 'Beto', 10), con(25, 'Carla', 500)]), new Date(AHORA.getTime() + 86_400_000));
    expect(await estados()).toMatchObject({ 24: 'no_venta:remitente_excluido', 25: 'pendiente' });
    expect(await reglasDe(db, clienteId)).toMatchObject({ montoMinimo: 60, tiposVenta: ['qr', 'point', 'link'] });
  });
});

describe('bandeja del cliente', () => {
  const de = (id: number, nombre: string, documento?: string, monto = 100) =>
    pago(id, {
      ...transferencia,
      transaction_amount: monto,
      date_approved: `2026-12-${String(id - 30).padStart(2, '0')}T12:00:00Z`,
      payer: { id: String(id), first_name: nombre, last_name: 'Prueba', ...(documento ? { identification: { type: 'DNI', number: documento } } : {}) },
    });
  const qr = pago(4, { operation_type: 'regular_payment', point_of_interaction: { type: 'INSTORE' } });
  const mov = async (mpId: string) => (await movimientosDe(db, clienteId)).find((m) => m.mpId === mpId)!;

  beforeEach(async () => {
    await importarMovimientos(db, clienteId, buscador([qr, de(31, 'Ana', '11111111'), de(32, 'Ana', '11111111'), de(33, 'Ana', '11111111'), pago(8, { ...transferencia, payer: { id: '8', identification: { type: 'DNI', number: '39861670' } } })]), AHORA);
  });

  it('lista lo no confirmado, lo más viejo primero, y confirmar lo saca', async () => {
    expect(await contarSinConfirmar(db, clienteId)).toBe(5);
    expect((await bandejaDe(db, clienteId))[0]!.mpId).toBe('31');
    await confirmar(db, clienteId, (await mov('4')).id, { estado: 'venta' }, null);
    expect(await mov('4')).toMatchObject({ estado: 'venta', origen: 'manual', motivo: null });
    expect(await contarSinConfirmar(db, clienteId)).toBe(4);
    const [registro] = await db.select().from(auditoria).where(eq(auditoria.accion, 'movimiento.clasificado'));
    expect(registro!.detalle).toMatchObject({ antes: { estado: 'venta', origen: 'regla' }, despues: { estado: 'venta' } });
  });

  it('exige un motivo válido, un cobro del cliente y que no esté devuelto', async () => {
    const id = (await mov('4')).id;
    await expect(confirmar(db, clienteId, id, { estado: 'no_venta', motivo: 'inventado' }, null)).rejects.toThrow('motivo');
    await expect(confirmar(db, clienteId + 1, id, { estado: 'venta' }, null)).rejects.toThrow('no existe');
    await db.update(movimientos).set({ estadoMp: 'refunded' }).where(eq(movimientos.id, id));
    await expect(confirmar(db, clienteId, id, { estado: 'venta' }, null)).rejects.toThrow('devolvió');
    expect(await contarSinConfirmar(db, clienteId)).toBe(4);
  });

  it('dar por buenas las propuestas deja las pendientes para después', async () => {
    // El QR es venta y el 8 es cuenta propia: esos dos se confirman; los tres de Ana quedan a confirmar.
    expect(await confirmarPropuestas(db, clienteId, null)).toBe(2);
    expect(await contarSinConfirmar(db, clienteId)).toBe(3);
    expect(await confirmarPropuestas(db, clienteId, null)).toBe(0);
  });

  it('lo confirmado a mano no lo rehacen las reglas', async () => {
    await confirmar(db, clienteId, (await mov('31')).id, { estado: 'venta' }, null);
    await agregarRemitente(db, clienteId, { documento: '11111111', motivo: 'familiar' });
    expect(await reaplicar(db, clienteId, '20398616708')).toBe(2);
    expect(await mov('31')).toMatchObject({ estado: 'venta' });
    expect(await mov('32')).toMatchObject({ estado: 'no_venta', motivo: 'remitente_excluido' });
  });

  it('sugiere la regla después de descartar dos veces al mismo remitente, solo si no la tiene', async () => {
    const descartar = (n: string, motivo: string) => async () => confirmar(db, clienteId, (await mov(n)).id, { estado: 'no_venta', motivo }, null);
    await descartar('31', 'prestamo')();
    expect(await sugerenciasDeReglas(db, clienteId)).toEqual([]);
    await descartar('32', 'familiar')();
    await descartar('33', 'familiar')();
    expect(await sugerenciasDeReglas(db, clienteId)).toEqual([{ documento: '11111111', nombre: 'Ana Prueba', motivo: 'familiar', veces: 3 }]);
    await agregarRemitente(db, clienteId, { documento: '11111111', motivo: 'familiar' });
    expect(await sugerenciasDeReglas(db, clienteId)).toEqual([]);
  });
});
