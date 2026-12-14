import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { alertas, clientes, comprobantes, usuarios } from '../lib/db/schema';
import { avisosDelDia, revisarTopes, umbralAlcanzado } from '../lib/categorias/alertas';
import { escalaVigente } from '../lib/categorias/escalas';
import { fechaArca } from '../lib/arca/wsfe';
import type { Mail } from '../lib/mail';

// 13/12/2026 a las 12 de Argentina.
const AHORA = new Date('2026-12-13T15:00:00Z');
const topeA = escalaVigente(AHORA).categorias[0]!.ingresosBrutos;

let db: Db;
let clienteId: number;
let salieron: Mail[];
const enviar = async (m: Mail) => void salieron.push(m);
let numero = 0;

async function facturar(importe: number) {
  await db.insert(comprobantes).values({
    clienteId,
    tipo: 11,
    puntoVenta: 1,
    numero: ++numero,
    fecha: fechaArca(new Date()),
    concepto: 2,
    docTipo: 99,
    docNro: '0',
    condicionIvaReceptor: 5,
    importe: importe.toFixed(2),
    estado: 'emitido',
  });
}

beforeEach(async () => {
  db = await crear('memory://');
  salieron = [];
  await db.insert(usuarios).values({ email: 'contador@estudio.test', nombre: 'Contador', rol: 'contador', hashClave: 'x' });
  const [c] = await db
    .insert(clientes)
    .values({ cuit: '20111111112', nombre: 'Cliente Uno', categoria: 'A', email: 'uno@cliente.test' })
    .returning();
  clienteId = c!.id;
});

describe('avisos de tope', () => {
  it('toma el umbral más alto alcanzado', () => {
    expect(umbralAlcanzado(74.9)).toBeNull();
    expect(umbralAlcanzado(75)).toBe(75);
    expect(umbralAlcanzado(99)).toBe(90);
    expect(umbralAlcanzado(130)).toBe(100);
  });

  it('por debajo del 75% no avisa', async () => {
    await facturar(topeA * 0.5);
    expect(await revisarTopes(db, enviar, AHORA, 0)).toEqual({ enviados: 0, fallidos: 0 });
  });

  it('avisa al contador y al cliente una sola vez, y de nuevo al subir de umbral', async () => {
    await facturar(topeA * 0.8);
    await revisarTopes(db, enviar, AHORA, 0);
    expect(salieron.map((m) => m.para)).toEqual(['contador@estudio.test', 'uno@cliente.test']);
    expect(salieron[0]!.asunto).toContain('80%');
    expect(salieron[1]!.responderA).toEqual(['contador@estudio.test']);

    await revisarTopes(db, enviar, AHORA, 0);
    expect(salieron).toHaveLength(2);

    await facturar(topeA * 0.3);
    await revisarTopes(db, enviar, AHORA, 0);
    expect(salieron).toHaveLength(4);
    expect(salieron[3]!.asunto).toContain('superaste');
    expect((await db.select().from(alertas)).map((a) => a.umbral).sort()).toEqual([100, 100, 75, 75]);
  });

  it('sin mail del cliente, avisa solo al contador y lo dice', async () => {
    await db.update(clientes).set({ email: null }).where(eq(clientes.id, clienteId));
    await facturar(topeA * 0.95);
    await revisarTopes(db, enviar, AHORA, 0);
    expect(salieron).toHaveLength(1);
    expect(salieron[0]!.texto).toContain('no tiene mail');
  });

  it('lo que falla no queda como enviado', async () => {
    await facturar(topeA * 0.8);
    const falla = async (m: Mail) => {
      if (m.para === 'uno@cliente.test') throw new Error('rechazado');
      salieron.push(m);
    };
    expect(await revisarTopes(db, falla, AHORA, 0)).toEqual({ enviados: 1, fallidos: 1 });
    await revisarTopes(db, enviar, AHORA, 0);
    expect(salieron.map((m) => m.para)).toEqual(['contador@estudio.test', 'uno@cliente.test']);
  });

  it('corre una vez por día, desde las 9', async () => {
    await facturar(topeA * 0.8);
    expect(await avisosDelDia(db, enviar, new Date('2026-12-13T11:59:00Z'), 0)).toBeNull(); // 8:59
    expect(await avisosDelDia(db, enviar, AHORA, 0)).toEqual({ enviados: 2, fallidos: 0 });
    expect(await avisosDelDia(db, enviar, AHORA, 0)).toBeNull();
    expect(await avisosDelDia(db, enviar, new Date('2026-12-14T15:00:00Z'), 0)).toEqual({ enviados: 0, fallidos: 0 });
  });
});
