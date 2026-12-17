/** Tablero de cartera: semáforo de riesgo de cada cliente, filtros y orden. */
import type { Db } from '../db/index';
import { facturadoPorClienteYMes, tableroClientes } from '../consultas';
import { CATEGORIAS, escalaVigente } from './escalas';
import { faltaCsv, type DatosHistorial } from './historial';
import { armarFicha, sumarMeses, type DatosFicha, type FacturadoPorMes } from './ficha';

export const NIVELES = ['rojo', 'amarillo', 'gris', 'verde'] as const;
export type Nivel = (typeof NIVELES)[number];

export const FILTROS = ['todos', 'recategorizan', 'exclusion', 'delegacion', 'historial'] as const;
export type Filtro = (typeof FILTROS)[number];

export const ORDENES = ['riesgo', 'nombre'] as const;
export type Orden = (typeof ORDENES)[number];

/** Desde qué porcentaje del tope de la K se considera cerca de quedar afuera. */
const CERCA_EXCLUSION = 0.75;

export interface Riesgo {
  nivel: Nivel;
  motivos: string[];
  porcentaje: number | null;
  /** Categoría a la que pasaría en la próxima recategorización, si cambia. */
  nuevaCategoria: string | null;
  cercaExclusion: boolean;
}

export function evaluarRiesgo(cliente: DatosFicha, porMes: FacturadoPorMes, facturado12m: number, hoy: string): Riesgo {
  const ficha = armarFicha(cliente, porMes, facturado12m, hoy);
  const { actual, corresponde, porcentaje, recategorizacion } = ficha;
  const topeK = escalaVigente(hoy).categorias.at(-1)!.ingresosBrutos;
  // Sin semestre completo no se recategoriza: que no haya categoría nueva no quiere decir que quede excluido.
  const excluido = corresponde === null && !ficha.mantieneCategoria;
  const cercaExclusion = excluido || facturado12m >= CERCA_EXCLUSION * topeK;

  const salto = actual && corresponde ? CATEGORIAS.indexOf(corresponde.categoria) - CATEGORIAS.indexOf(actual.categoria) : 0;
  const primerMes = [...porMes.keys()].sort()[0];
  // Sin ninguna factura no hay con qué decir que baja.
  const cambia = salto > 0 || (salto < 0 && primerMes !== undefined);

  const motivos: string[] = [];
  if (excluido) motivos.push('Quedaría excluido');
  else if (cercaExclusion) motivos.push('Cerca de la exclusión');
  if (porcentaje !== null && porcentaje > 100) motivos.push('Superó el tope');
  else if (porcentaje !== null && porcentaje >= 75) motivos.push(`${Math.floor(porcentaje)}% del tope`);
  if (cambia) {
    const incompleto = salto < 0 && primerMes! > recategorizacion.desde;
    motivos.push(`${salto > 0 ? 'Sube' : 'Baja'} a ${corresponde!.categoria}${incompleto ? ' (revisar historial)' : ''}`);
  }
  if (ficha.excluyeAnualizado) motivos.push('La proyección anual lo deja en K');
  if (!actual) motivos.push('Falta la categoría');

  const rojo = excluido || (porcentaje !== null && porcentaje >= 90) || facturado12m >= 0.9 * topeK;
  const amarillo = cercaExclusion || (porcentaje !== null && porcentaje >= 75) || salto > 0;
  return {
    nivel: rojo ? 'rojo' : amarillo ? 'amarillo' : !actual ? 'gris' : 'verde',
    motivos,
    porcentaje,
    nuevaCategoria: cambia ? corresponde!.categoria : null,
    cercaExclusion,
  };
}

/** Todos los clientes activos, cada uno con su riesgo a la fecha (AAAAMMDD). */
export async function cargarCartera(db: Db, hoy: string) {
  const [clientes, porCliente] = await Promise.all([
    tableroClientes(db, hoy),
    facturadoPorClienteYMes(db, `${sumarMeses(hoy.slice(0, 6), -12)}01`),
  ]);
  return clientes.map((f) => ({
    ...f,
    riesgo: evaluarRiesgo(f.cliente, porCliente.get(f.cliente.id) ?? new Map(), f.facturado12m, hoy),
  }));
}

export interface FilaTablero {
  cliente: { nombre: string; delegacionEstado: string } & DatosHistorial;
  riesgo: Riesgo;
}

const CUMPLE: Record<Filtro, (f: FilaTablero) => boolean> = {
  todos: () => true,
  recategorizan: (f) => f.riesgo.nuevaCategoria !== null,
  exclusion: (f) => f.riesgo.cercaExclusion,
  delegacion: (f) => f.cliente.delegacionEstado !== 'ok',
  historial: (f) => faltaCsv(f.cliente),
};

export function filtrar<T extends FilaTablero>(filas: readonly T[], filtro: Filtro): T[] {
  return filas.filter(CUMPLE[filtro]);
}

/** Por riesgo: primero el nivel y, dentro del nivel, el porcentaje más alto. */
export function ordenar<T extends FilaTablero>(filas: readonly T[], orden: Orden): T[] {
  const porNombre = (a: T, b: T) => a.cliente.nombre.localeCompare(b.cliente.nombre, 'es');
  if (orden === 'nombre') return [...filas].sort(porNombre);
  return [...filas].sort(
    (a, b) =>
      NIVELES.indexOf(a.riesgo.nivel) - NIVELES.indexOf(b.riesgo.nivel) ||
      (b.riesgo.porcentaje ?? -1) - (a.riesgo.porcentaje ?? -1) ||
      porNombre(a, b),
  );
}
