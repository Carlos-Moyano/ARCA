import { describe, expect, it } from 'vitest';
import { crear } from '../lib/db/index';
import { comprobantes } from '../lib/db/schema';
import { actualizarCliente, crearCliente } from '../lib/clientes';
import { facturadoPorMes } from '../lib/consultas';
import {
  armarFicha,
  categoriaQueCorresponde,
  mesQueSuperaTope,
  proximaRecategorizacion,
  ritmoMensual,
  sumarMeses,
} from '../lib/categorias/ficha';
import { escalaVigente } from '../lib/categorias/escalas';

const HOY = '20261213';
/** El mismo importe en cada mes, de `desde` a `hasta`. */
function parejo(desde: string, hasta: string, importe: number) {
  const m = new Map<string, number>();
  for (let mes = desde; mes <= hasta; mes = sumarMeses(mes, 1)) m.set(mes, importe);
  return m;
}
const cliente = { categoria: 'A', superficieM2: null, energiaKwh: null, alquileresAnuales: null, concepto: 2 };

describe('meses y ritmo', () => {
  it('suma meses cruzando de año', () => {
    expect(sumarMeses('202612', 1)).toBe('202701');
    expect(sumarMeses('202601', -1)).toBe('202512');
    expect(sumarMeses('202612', -11)).toBe('202601');
  });

  it('promedia los últimos 3 meses completos, sin contar los anteriores al primero facturado', () => {
    expect(ritmoMensual(new Map([['202609', 300], ['202611', 600]]), HOY)).toBe(300);
    expect(ritmoMensual(new Map([['202611', 600]]), HOY)).toBe(600);
    expect(ritmoMensual(new Map([['202612', 600]]), HOY)).toBeNull();
    expect(ritmoMensual(new Map(), HOY)).toBeNull();
  });

  it('proyecta el mes en que los 12 meses acumulados pasan el tope', () => {
    // 100 por mes desde septiembre: en diciembre acumula 400 y suma 100 por mes.
    const porMes = parejo('202609', '202611', 100);
    expect(mesQueSuperaTope(porMes, 650, HOY)).toBe('202703');
    expect(mesQueSuperaTope(porMes, 1200, HOY)).toBeNull();
  });
});

describe('recategorización', () => {
  it('elige la próxima según la fecha, con el período que se evalúa', () => {
    expect(proximaRecategorizacion(HOY)).toEqual({ mes: '202702', limite: '20270205', desde: '202601', hasta: '202612' });
    expect(proximaRecategorizacion('20270205').mes).toBe('202702');
    expect(proximaRecategorizacion('20270206')).toEqual({ mes: '202708', limite: '20270805', desde: '202607', hasta: '202706' });
    expect(proximaRecategorizacion('20270806').mes).toBe('202802');
  });

  it('manda el parámetro más alto, y pasar la K es exclusión', () => {
    const escala = escalaVigente(HOY);
    const sinLocal = { superficieM2: null, energiaKwh: null, alquileres: null };
    expect(categoriaQueCorresponde(escala, { ...sinLocal, ingresos: 1000 })?.categoria).toBe('A');
    expect(categoriaQueCorresponde(escala, { ...sinLocal, ingresos: 1000, superficieM2: 70 })?.categoria).toBe('D');
    expect(categoriaQueCorresponde(escala, { ...sinLocal, ingresos: 200_000_000 })).toBeNull();
  });
});

describe('ficha del cliente', () => {
  it('calcula porcentaje, ingresos estimados del período y cuota', () => {
    const f = armarFicha(cliente, parejo('202601', '202611', 2_000_000), 22_000_000, HOY);
    expect(f.porcentaje).toBeCloseTo(183.2, 1);
    expect(f.superaEn).toBeNull(); // ya lo superó
    expect(f.ingresosEstimados).toBe(24_000_000);
    expect(f.corresponde?.categoria).toBe('C');
    expect(f.cuotaEstimada).toBe(66020.12);
    expect(f.cuotaActual).toBe(49527.18);
  });

  it('sin categoría cargada no calcula porcentaje, pero sí la que correspondería', () => {
    const f = armarFicha({ ...cliente, categoria: null, concepto: 1 }, new Map(), 0, HOY);
    expect(f.porcentaje).toBeNull();
    expect(f.corresponde?.categoria).toBe('A');
    expect(f.actividad).toBe('bienes');
  });
});

describe('datos en la base', () => {
  it('guarda los parámetros cargados a mano y agrupa por mes restando notas de crédito', async () => {
    const db = await crear('memory://');
    const datos = { cuit: '20398616708', nombre: 'Cliente de prueba', categoria: 'B' };
    const c = await crearCliente(db, { ...datos, superficieM2: '', alquileresAnuales: '1500000' }, null);
    expect(c.superficieM2).toBeNull();
    expect(c.alquileresAnuales).toBe('1500000.00');
    expect((await actualizarCliente(db, c.id, { ...datos, superficieM2: '40' }, null))?.superficieM2).toBe(40);

    const base = { clienteId: c.id, puntoVenta: 1, concepto: 2, docTipo: 99, docNro: '0', condicionIvaReceptor: 5, estado: 'emitido' as const };
    await db.insert(comprobantes).values([
      { ...base, tipo: 11, numero: 1, fecha: '20261105', importe: '1000.00' },
      { ...base, tipo: 13, numero: 1, fecha: '20261120', importe: '250.00' },
      { ...base, tipo: 11, numero: 2, fecha: '20261201', importe: '500.00' },
      { ...base, tipo: 11, numero: 3, fecha: '20261202', importe: '900.00', estado: 'rechazado' },
    ]);
    expect(await facturadoPorMes(db, c.id, '20251201')).toEqual(new Map([['202611', 750], ['202612', 500]]));
  });
});
