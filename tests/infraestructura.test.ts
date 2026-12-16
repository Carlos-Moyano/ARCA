import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, obtenerDb, type Db } from '../lib/db/index';
import { clientes, comprobantes } from '../lib/db/schema';
import { facturadoDoceMeses, inicioDoceMeses, tableroClientes } from '../lib/consultas';
import { actualizarCliente, crearCliente } from '../lib/clientes';
import { obtenerDispatcher } from '../lib/http';

describe('conexión a la base', () => {
  const global = globalThis as unknown as { __dbMonotributo?: Promise<Db> };
  const urlAnterior = process.env.DATABASE_URL;
  afterEach(() => {
    global.__dbMonotributo = undefined;
    if (urlAnterior === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = urlAnterior;
  });

  it('un fallo al abrir la base no queda guardado para siempre: el próximo pedido lo reintenta', async () => {
    global.__dbMonotributo = undefined;
    process.env.DATABASE_URL = 'postgres://nadie:nada@127.0.0.1:1/ninguna';
    const primero = obtenerDb();
    await expect(primero).rejects.toBeTruthy();
    const segundo = obtenerDb();
    expect(segundo).not.toBe(primero);
    await expect(segundo).rejects.toBeTruthy();

    // Y cuando la base vuelve, se conecta.
    process.env.DATABASE_URL = 'memory://';
    const tercero = obtenerDb();
    await expect(tercero).resolves.toBeTruthy();
    expect(obtenerDb()).toBe(tercero); // ya abierta, se reutiliza
  }, 60_000);
});

describe('conexiones salientes', () => {
  it('la configuración TLS más débil es solo para ARCA: Mercado Pago usa otra', () => {
    expect(obtenerDispatcher('arca')).not.toBe(obtenerDispatcher('general'));
    expect(obtenerDispatcher('arca')).toBe(obtenerDispatcher('arca'));
  });
});

describe('cambios en un cliente', () => {
  let db: Db;
  let id: number;
  beforeEach(async () => {
    db = await crear('memory://');
    id = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2 }, null)).id;
    await db.update(clientes).set({ delegacionEstado: 'ok', delegacionDetalle: 'Delegación OK', delegacionVerificada: new Date() }).where(eq(clientes.id, id));
  });
  const estado = async () => (await db.select().from(clientes).where(eq(clientes.id, id)))[0]!;

  it('si cambia el punto de venta o el CUIT, la delegación hay que verificarla de nuevo', async () => {
    await actualizarCliente(db, id, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 3 }, null);
    expect(await estado()).toMatchObject({ puntoVenta: 3, delegacionEstado: 'pendiente', delegacionDetalle: null, delegacionVerificada: null });

    await db.update(clientes).set({ delegacionEstado: 'ok' }).where(eq(clientes.id, id));
    await actualizarCliente(db, id, { cuit: '20-11111111-2', nombre: 'Cliente de prueba', puntoVenta: 3 }, null);
    expect(await estado()).toMatchObject({ cuit: '20111111112', delegacionEstado: 'pendiente' });
  });

  it('cambiar otros datos no toca la delegación', async () => {
    await actualizarCliente(db, id, { cuit: '20-39861670-8', nombre: 'Otro nombre', puntoVenta: 2, email: 'a@b.test' }, null);
    expect(await estado()).toMatchObject({ nombre: 'Otro nombre', delegacionEstado: 'ok', delegacionDetalle: 'Delegación OK' });
  });

  it('no se puede pasar el CUIT al de otro cliente ni editar uno que no existe', async () => {
    await crearCliente(db, { cuit: '20-11111111-2', nombre: 'Otro cliente', puntoVenta: 4 }, null);
    await expect(actualizarCliente(db, id, { cuit: '20-11111111-2', nombre: 'Cliente de prueba', puntoVenta: 2 }, null)).rejects.toThrow('Ya hay un cliente con ese CUIT');
    await expect(actualizarCliente(db, 9999, { cuit: '20-39861670-8', nombre: 'Nadie en particular', puntoVenta: 2 }, null)).rejects.toThrow('Cliente inexistente');
    expect((await estado()).delegacionEstado).toBe('ok');
  });
});

describe('ventana de 12 meses', () => {
  it('se cuenta sobre el calendario argentino, con la fecha que se le pasa', () => {
    expect(inicioDoceMeses('20261215')).toBe('20251216');
    expect(inicioDoceMeses('20270101')).toBe('20260102');
    // Un 29 de febrero cuenta desde el 1 de marzo del año anterior.
    expect(inicioDoceMeses('20280229')).toBe('20270301');
    expect(inicioDoceMeses('20270301')).toBe('20260302');
    // La medianoche UTC del 1/1 todavía es 31/12 en Argentina.
    expect(inicioDoceMeses(new Date('2027-01-01T01:30:00Z'))).toBe('20260101');
  });

  it('el tablero cuenta lo facturado hasta el día que se le indica, no hasta el reloj del servidor', async () => {
    const db = await crear('memory://');
    const id = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', puntoVenta: 2 }, null)).id;
    const factura = (numero: number, fecha: string, importe: string) =>
      ({ clienteId: id, tipo: 11, puntoVenta: 2, numero, fecha, concepto: 1, docTipo: 99, docNro: '0', condicionIvaReceptor: 5, importe, estado: 'emitido' as const });
    await db.insert(comprobantes).values([factura(1, '20251215', '100.00'), factura(2, '20251216', '200.00'), factura(3, '20261215', '400.00')]);
    expect((await tableroClientes(db, '20261215'))[0]!.facturado12m).toBe(600);
    expect((await tableroClientes(db, '20261214'))[0]!.facturado12m).toBe(700);
    expect(await facturadoDoceMeses(db, id, '20261215')).toBe(600);
  });
});
