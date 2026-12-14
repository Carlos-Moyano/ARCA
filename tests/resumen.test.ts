import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { clientes, usuarios } from '../lib/db/schema';
import { lunesDe, resumenDeLaSemana } from '../lib/categorias/resumen';
import type { Mail } from '../lib/mail';

let db: Db;
let salieron: Mail[];
const enviar = async (m: Mail) => void salieron.push(m);
/** Mediodía de Argentina de un día de diciembre de 2026 (el 14 es lunes). */
const dia = (n: number) => new Date(`2026-12-${n}T15:00:00Z`);

beforeEach(async () => {
  db = await crear('memory://');
  salieron = [];
  await db.insert(usuarios).values([
    { email: 'uno@estudio.test', nombre: 'Uno', rol: 'contador', hashClave: 'x' },
    { email: 'dos@estudio.test', nombre: 'Dos', rol: 'contador', hashClave: 'x' },
  ]);
  await db.insert(clientes).values({ cuit: '20111111112', nombre: 'Cliente Uno' });
});

describe('resumen semanal', () => {
  it('toma el lunes de cada semana', () => {
    expect(lunesDe('20261214')).toBe('20261214');
    expect(lunesDe('20261220')).toBe('20261214');
    expect(lunesDe('20270101')).toBe('20261228');
  });

  it('sale una vez por semana a cada contador, desde las 9', async () => {
    expect(await resumenDeLaSemana(db, enviar, new Date('2026-12-14T11:00:00Z'))).toBeNull(); // 8:00
    expect(await resumenDeLaSemana(db, enviar, dia(14))).toEqual({ enviados: 2, fallidos: 0 });
    expect(await resumenDeLaSemana(db, enviar, dia(14))).toBeNull();
    expect(await resumenDeLaSemana(db, enviar, dia(20))).toBeNull();
    expect(await resumenDeLaSemana(db, enviar, dia(21))).toEqual({ enviados: 2, fallidos: 0 });
    expect(salieron[0]!.texto).toContain('Sin delegación verificada (1)\n- Cliente Uno');
    expect(salieron[0]!.texto).toContain('Sin categoría cargada (1)');
  });

  it('a quien le falló le reintenta al día siguiente, sin repetir al otro', async () => {
    const falla = async (m: Mail) => {
      if (m.para === 'dos@estudio.test') throw new Error('rechazado');
      salieron.push(m);
    };
    expect(await resumenDeLaSemana(db, falla, dia(14))).toEqual({ enviados: 1, fallidos: 1 });
    expect(await resumenDeLaSemana(db, enviar, dia(14))).toBeNull();
    expect(await resumenDeLaSemana(db, enviar, dia(15))).toEqual({ enviados: 1, fallidos: 0 });
    expect(salieron.map((m) => m.para)).toEqual(['uno@estudio.test', 'dos@estudio.test']);
  });
});
