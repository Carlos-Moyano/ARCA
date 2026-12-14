import { describe, expect, it } from 'vitest';
import { evaluarRiesgo, filtrar, ordenar, type FilaTablero } from '../lib/categorias/tablero';
import { escalaVigente } from '../lib/categorias/escalas';
import { sumarMeses } from '../lib/categorias/ficha';

const HOY = '20261213';
const cats = escalaVigente(HOY).categorias;
const tope = (c: string) => cats.find((x) => x.categoria === c)!.ingresosBrutos;

/** Reparte un total en partes iguales entre enero y diciembre de 2026. */
function anio(total: number, desde = '202601') {
  const meses: string[] = [];
  for (let m = desde; m <= '202612'; m = sumarMeses(m, 1)) meses.push(m);
  return new Map(meses.map((m) => [m, total / meses.length]));
}
const cliente = (categoria: string | null) => ({ categoria, superficieM2: null, energiaKwh: null, alquileresAnuales: null, concepto: 2 });
const riesgo = (categoria: string | null, facturado: number, desde?: string) =>
  evaluarRiesgo(cliente(categoria), facturado ? anio(facturado, desde) : new Map(), facturado, HOY);

describe('semáforo', () => {
  it('verde dentro de su categoría y lejos del tope', () => {
    expect(riesgo('A', tope('A') * 0.6)).toMatchObject({ nivel: 'verde', motivos: [], nuevaCategoria: null });
  });

  it('amarillo desde el 75% y rojo desde el 90%', () => {
    expect(riesgo('C', tope('C') * 0.8).nivel).toBe('amarillo');
    expect(riesgo('C', tope('C') * 0.95).nivel).toBe('rojo');
  });

  it('avisa a qué categoría sube o baja', () => {
    expect(riesgo('A', tope('B')).nuevaCategoria).toBe('B');
    const baja = riesgo('D', tope('A') * 0.5);
    expect(baja).toMatchObject({ nivel: 'verde', nuevaCategoria: 'A', motivos: ['Baja a A'] });
    expect(riesgo('D', tope('A') * 0.5, '202609').motivos).toEqual(['Baja a A (revisar historial)']);
  });

  it('sin ninguna factura no dice que baja', () => {
    expect(riesgo('D', 0)).toMatchObject({ nivel: 'verde', nuevaCategoria: null });
  });

  it('marca la cercanía a la exclusión aunque falte la categoría', () => {
    expect(riesgo(null, tope('K') * 0.8)).toMatchObject({ nivel: 'amarillo', cercaExclusion: true });
    expect(riesgo(null, tope('K') * 1.2)).toMatchObject({ nivel: 'rojo', cercaExclusion: true });
    expect(riesgo(null, 1000).nivel).toBe('gris');
  });
});

describe('filtros y orden', () => {
  const fila = (nombre: string, categoria: string | null, facturado: number, delegacionEstado = 'ok'): FilaTablero => ({
    cliente: { nombre, delegacionEstado },
    riesgo: riesgo(categoria, facturado),
  });
  const filas = [
    fila('Ana', 'A', tope('A') * 0.5),
    fila('Beto', 'C', tope('C') * 0.95, 'error'),
    fila('Carla', null, 1000, 'pendiente'),
    fila('Dani', 'A', tope('B')),
  ];
  const nombres = (f: FilaTablero[]) => f.map((x) => x.cliente.nombre);

  it('ordena por riesgo o por nombre', () => {
    expect(nombres(ordenar(filas, 'riesgo'))).toEqual(['Dani', 'Beto', 'Carla', 'Ana']);
    expect(nombres(ordenar(filas, 'nombre'))).toEqual(['Ana', 'Beto', 'Carla', 'Dani']);
  });

  it('filtra quién recategoriza y quién no tiene la delegación', () => {
    expect(nombres(filtrar(filas, 'recategorizan'))).toEqual(['Dani']);
    expect(nombres(filtrar(filas, 'delegacion'))).toEqual(['Beto', 'Carla']);
    expect(nombres(filtrar(filas, 'exclusion'))).toEqual([]);
  });
});
