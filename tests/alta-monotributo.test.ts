import { describe, expect, it } from 'vitest';
import { armarFicha, mesesEntre, proximaRecategorizacion, situacionDeAlta, sumarMeses } from '../lib/categorias/ficha';
import { evaluarRiesgo } from '../lib/categorias/tablero';
import { esquemaCliente } from '../lib/clientes';
import { altaDesdeImpuestos } from '../lib/arca/padron';
import { cuerpoSoap } from '../lib/arca/xml';

const HOY = '20261216';
const base = { categoria: 'A', superficieM2: null, energiaKwh: null, alquileresAnuales: null, concepto: 2 };

function parejo(desde: string, hasta: string, importe: number) {
  const m = new Map<string, number>();
  for (let mes = desde; mes <= hasta; mes = sumarMeses(mes, 1)) m.set(mes, importe);
  return m;
}

describe('meses y situación según el alta', () => {
  it('cuenta el mes de alta entero', () => {
    expect(mesesEntre('202605', '202612')).toBe(8);
    expect(mesesEntre('202612', '202612')).toBe(1);
    expect(mesesEntre('202701', '202612')).toBe(0);
  });

  it('febrero (se evalúa enero a diciembre): desde julio hay semestre completo, desde agosto no', () => {
    const rec = proximaRecategorizacion(HOY);
    expect(rec).toMatchObject({ mes: '202702', desde: '202601', hasta: '202612' });
    expect(situacionDeAlta(null, rec)).toEqual({ tipo: 'sinDato' });
    expect(situacionDeAlta('202601', rec)).toEqual({ tipo: 'completo' });
    expect(situacionDeAlta('202512', rec)).toEqual({ tipo: 'completo' });
    expect(situacionDeAlta('202602', rec)).toEqual({ tipo: 'anualiza', meses: 11, desde: '202602' });
    expect(situacionDeAlta('202605', rec)).toEqual({ tipo: 'anualiza', meses: 8, desde: '202605' });
    expect(situacionDeAlta('202607', rec)).toEqual({ tipo: 'anualiza', meses: 6, desde: '202607' });
    expect(situacionDeAlta('202608', rec)).toEqual({ tipo: 'sinSemestre', meses: 5, desde: '202608' });
    expect(situacionDeAlta('202701', rec)).toEqual({ tipo: 'sinSemestre', meses: 0, desde: '202701' });
  });

  it('agosto (se evalúa julio a junio): desde enero hay semestre completo, desde febrero no', () => {
    const rec = proximaRecategorizacion('20260310');
    expect(rec).toMatchObject({ mes: '202608', desde: '202507', hasta: '202606' });
    expect(situacionDeAlta('202601', rec)).toMatchObject({ tipo: 'anualiza', meses: 6 });
    expect(situacionDeAlta('202602', rec)).toMatchObject({ tipo: 'sinSemestre', meses: 5 });
  });
});

describe('ficha con alta reciente', () => {
  it('anualiza: ingresos desde el alta ÷ meses × 12 (caso de un cliente dado de alta en mayo)', () => {
    const porMes = parejo('202605', '202611', 2_000_000); // diciembre se proyecta al ritmo
    const sin = armarFicha(base, porMes, 14_000_000, HOY);
    const con = armarFicha({ ...base, altaMonotributo: '202605' }, porMes, 14_000_000, HOY);
    expect(sin.ingresosEstimados).toBe(16_000_000);
    expect(sin.corresponde?.categoria).toBe('B');
    expect(con.alta).toEqual({ tipo: 'anualiza', meses: 8, desde: '202605' });
    expect(con.ingresosAcumulados).toBe(16_000_000);
    expect(con.ingresosEstimados).toBe(24_000_000);
    expect(con.corresponde?.categoria).toBe('C');
    expect(con.mantieneCategoria).toBe(false);
  });

  it('prorratea la energía y los alquileres como los ingresos', () => {
    const porMes = parejo('202605', '202611', 100);
    const sin = armarFicha({ ...base, energiaKwh: 3000 }, porMes, 700, HOY);
    const con = armarFicha({ ...base, altaMonotributo: '202605', energiaKwh: 3000 }, porMes, 700, HOY);
    expect(sin.corresponde?.categoria).toBe('A'); // 3.000 kWh entran en la A (3.330)
    expect(con.corresponde?.categoria).toBe('B'); // 3.000 × 12 ÷ 8 = 4.500 kWh: pasa a la B
  });

  it('si la proyección anual excluiría, queda en la K', () => {
    const porMes = parejo('202607', '202611', 30_000_000);
    const f = armarFicha({ ...base, categoria: 'K', altaMonotributo: '202607' }, porMes, 150_000_000, HOY);
    expect(f.excluyeAnualizado).toBe(true);
    expect(f.corresponde?.categoria).toBe('K');
  });

  it('sin semestre completo mantiene la categoría inicial y no queda como excluido', () => {
    const porMes = parejo('202609', '202611', 50_000_000);
    const cliente = { ...base, altaMonotributo: '202609' };
    const f = armarFicha(cliente, porMes, 150_000_000, HOY);
    expect(f.alta).toMatchObject({ tipo: 'sinSemestre', meses: 4 });
    expect(f.mantieneCategoria).toBe(true);
    expect(f.corresponde?.categoria).toBe('A');
    const r = evaluarRiesgo(cliente, porMes, 150_000_000, HOY);
    expect(r.motivos).not.toContain('Quedaría excluido');
    expect(r.nuevaCategoria).toBeNull();
  });

  it('con el alta en la ventana pero de hace más de 12 meses todo sigue igual', () => {
    const porMes = parejo('202601', '202611', 2_000_000);
    const a = armarFicha(base, porMes, 22_000_000, HOY);
    const b = armarFicha({ ...base, altaMonotributo: '202001' }, porMes, 22_000_000, HOY);
    expect(b.ingresosEstimados).toBe(a.ingresosEstimados);
    expect(b.corresponde?.categoria).toBe(a.corresponde?.categoria);
  });
});

describe('mes de alta en el formulario', () => {
  const datos = { cuit: '20398616708', nombre: 'Cliente de prueba' };
  it('acepta el mes del navegador y lo guarda como AAAAMM', () => {
    expect(esquemaCliente.parse({ ...datos, altaMonotributo: '2026-05' }).altaMonotributo).toBe('202605');
    expect(esquemaCliente.parse({ ...datos, altaMonotributo: '' }).altaMonotributo).toBeNull();
    expect(esquemaCliente.parse(datos).altaMonotributo).toBeNull();
  });
  it('rechaza un mes inexistente', () => {
    expect(() => esquemaCliente.parse({ ...datos, altaMonotributo: '2026-13' })).toThrow(/alta/i);
  });
});

describe('alta que informa el padrón', () => {
  it('toma el período más antiguo del impuesto de la categoría', () => {
    expect(altaDesdeImpuestos([{ idImpuesto: '20', periodo: '202605' }], '20')).toBe('202605');
    expect(altaDesdeImpuestos({ idImpuesto: '20', periodo: '202605' }, '20')).toBe('202605');
    expect(
      altaDesdeImpuestos(
        [
          { idImpuesto: '20', periodo: '202311' },
          { idImpuesto: '20', periodo: '202005' },
          { idImpuesto: '30', periodo: '201901' },
        ],
        '20',
      ),
    ).toBe('202005');
  });
  it('ignora períodos inválidos y no inventa nada', () => {
    expect(altaDesdeImpuestos(undefined)).toBeUndefined();
    expect(altaDesdeImpuestos([{ idImpuesto: '20', periodo: '2026' }], '20')).toBeUndefined();
  });
});

describe('texto con tildes y Ñ del padrón', () => {
  it('decodifica &#209; en la respuesta', () => {
    const xml =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><r><direccion>MOCITO ACU&#209;A 636 &amp; CIA</direccion></r></s:Body></s:Envelope>';
    expect(cuerpoSoap(xml).r.direccion).toBe('MOCITO ACUÑA 636 & CIA');
  });
});
