/**
 * Cuentas de la ficha del cliente: porcentaje del tope, proyección, próxima recategorización y cuota estimada.
 * Fechas AAAAMMDD y meses AAAAMM.
 */
import { cuotaMensual, escalaVigente, type Escala, type ParametrosCategoria, type TipoActividad } from './escalas';

/** Facturación neta (facturas menos notas de crédito) de cada mes. */
export type FacturadoPorMes = ReadonlyMap<string, number>;

export function sumarMeses(mes: string, n: number): string {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(4, 6)) - 1 + n;
  return `${Math.floor(total / 12)}${String((total % 12) + 1).padStart(2, '0')}`;
}

/**
 * Promedio de los últimos 3 meses completos, contando desde el primer mes con facturas.
 * null si todavía no hay ningún mes completo con historia.
 */
export function ritmoMensual(porMes: FacturadoPorMes, hoy: string): number | null {
  const actual = hoy.slice(0, 6);
  const primero = [...porMes.keys()].sort()[0];
  if (!primero) return null;
  const meses = [1, 2, 3].map((n) => sumarMeses(actual, -n)).filter((m) => m >= primero);
  if (!meses.length) return null;
  return meses.reduce((s, m) => s + (porMes.get(m) ?? 0), 0) / meses.length;
}

/** Lo facturado en un mes pasado, o lo esperado para el mes en curso y los que vienen. */
function estimado(porMes: FacturadoPorMes, mes: string, actual: string, ritmo: number | null): number {
  const real = porMes.get(mes) ?? 0;
  if (mes < actual) return real;
  if (mes === actual) return Math.max(real, ritmo ?? 0);
  return ritmo ?? 0;
}

/** Primer mes en que los 12 meses acumulados superarían el tope, si se mantiene el ritmo. */
export function mesQueSuperaTope(porMes: FacturadoPorMes, tope: number, hoy: string): string | null {
  const ritmo = ritmoMensual(porMes, hoy);
  if (ritmo === null) return null;
  const actual = hoy.slice(0, 6);
  for (let k = 0; k < 12; k++) {
    const mes = sumarMeses(actual, k);
    let suma = 0;
    for (let i = 0; i < 12; i++) suma += estimado(porMes, sumarMeses(mes, -i), actual, ritmo);
    if (suma > tope) return mes;
  }
  return null;
}

export interface Recategorizacion {
  /** Mes en que se hace (febrero o agosto). */
  mes: string;
  /** Último día para hacerla. */
  limite: string;
  /** Primer y último mes de la facturación que se evalúa. */
  desde: string;
  hasta: string;
}

/**
 * La próxima (o la que está abierta): en febrero se evalúa el año calendario anterior;
 * en agosto, de julio a junio. El plazo vence el día 5.
 */
export function proximaRecategorizacion(hoy: string): Recategorizacion {
  const anio = Number(hoy.slice(0, 4));
  const dia = hoy.slice(4);
  const [mes, hasta] =
    dia <= '0205'
      ? [`${anio}02`, `${anio - 1}12`]
      : dia <= '0805'
        ? [`${anio}08`, `${anio}06`]
        : [`${anio + 1}02`, `${anio}12`];
  return { mes, limite: `${mes}05`, desde: sumarMeses(hasta, -11), hasta };
}

/** Cantidad de meses entre dos meses AAAAMM, ambos inclusive (0 si el segundo es anterior al primero). */
export function mesesEntre(desde: string, hasta: string): number {
  const n = (Number(hasta.slice(0, 4)) - Number(desde.slice(0, 4))) * 12 + Number(hasta.slice(4, 6)) - Number(desde.slice(4, 6)) + 1;
  return Math.max(n, 0);
}

/**
 * Qué pasa con una recategorización según cuándo se dio de alta el cliente (mes AAAAMM; el mes de alta cuenta entero):
 * - sinDato: no se cargó el alta; se asume que actuó todo el período evaluado.
 * - completo: el alta es anterior al período evaluado o coincide con su primer mes.
 * - anualiza: tiene de 6 a 11 meses hasta el cierre del semestre; se anualizan ingresos, energía y alquileres.
 * - sinSemestre: todavía no completó un semestre calendario: mantiene la categoría inicial.
 * Norma: Ley 24.977, Anexo art. 12; Decreto 1/2010, arts. 14 y 15 (ver docs/recategorizacion.md).
 */
export type SituacionDeAlta =
  | { tipo: 'sinDato' }
  | { tipo: 'completo' }
  | { tipo: 'anualiza'; meses: number; desde: string }
  | { tipo: 'sinSemestre'; meses: number; desde: string };

export function situacionDeAlta(alta: string | null | undefined, rec: Recategorizacion): SituacionDeAlta {
  if (!alta || !/^\d{6}$/.test(alta)) return { tipo: 'sinDato' };
  if (alta <= rec.desde) return { tipo: 'completo' };
  // El período evaluado termina siempre al cierre de un semestre (junio o diciembre): con 6 meses o más ya hubo uno completo.
  const meses = mesesEntre(alta, rec.hasta);
  return meses >= 6 ? { tipo: 'anualiza', meses, desde: alta } : { tipo: 'sinSemestre', meses, desde: alta };
}

export interface Parametros {
  ingresos: number;
  superficieM2: number | null;
  energiaKwh: number | null;
  alquileres: number | null;
}

/** La categoría más baja que cubre todos los parámetros; null si supera la K (exclusión). */
export function categoriaQueCorresponde(escala: Escala, p: Parametros): ParametrosCategoria | null {
  return (
    escala.categorias.find(
      (c) =>
        p.ingresos <= c.ingresosBrutos &&
        (p.superficieM2 ?? 0) <= c.superficieM2 &&
        (p.energiaKwh ?? 0) <= c.energiaKwh &&
        (p.alquileres ?? 0) <= c.alquileres,
    ) ?? null
  );
}

export interface DatosFicha {
  categoria: string | null;
  superficieM2: number | null;
  energiaKwh: number | null;
  alquileresAnuales: string | null;
  concepto: number;
  /** Mes de alta en el monotributo (AAAAMM). */
  altaMonotributo?: string | null;
}

export function armarFicha(cliente: DatosFicha, porMes: FacturadoPorMes, facturado12m: number, hoy: string) {
  const escala = escalaVigente(hoy);
  const actual = escala.categorias.find((c) => c.categoria === cliente.categoria) ?? null;
  const ritmo = ritmoMensual(porMes, hoy);
  const recategorizacion = proximaRecategorizacion(hoy);
  const alta = situacionDeAlta(cliente.altaMonotributo, recategorizacion);
  // Antes del alta no hay ingresos que contar: se suma desde el mes de alta.
  const inicio = cliente.altaMonotributo && cliente.altaMonotributo > recategorizacion.desde ? cliente.altaMonotributo : recategorizacion.desde;
  let ingresosAcumulados = 0;
  for (let mes = inicio; mes <= recategorizacion.hasta; mes = sumarMeses(mes, 1)) {
    ingresosAcumulados += estimado(porMes, mes, hoy.slice(0, 6), ritmo);
  }
  // Con 6 a 11 meses de actividad: total ÷ meses × 12; energía y alquileres se prorratean igual.
  const factor = alta.tipo === 'anualiza' ? 12 / alta.meses : 1;
  const ingresosEstimados = ingresosAcumulados * factor;
  const alquileresCargados = cliente.alquileresAnuales === null ? null : Number(cliente.alquileresAnuales);
  let corresponde: ParametrosCategoria | null = categoriaQueCorresponde(escala, {
    ingresos: ingresosEstimados,
    superficieM2: cliente.superficieM2,
    energiaKwh: cliente.energiaKwh === null ? null : cliente.energiaKwh * factor,
    alquileres: alquileresCargados === null ? null : alquileresCargados * factor,
  });
  // Si la proyección anual lo excluiría, queda en la K hasta la próxima recategorización (Decreto 1/2010, art. 15).
  const excluyeAnualizado = alta.tipo === 'anualiza' && corresponde === null;
  if (excluyeAnualizado) corresponde = escala.categorias.at(-1)!;
  // Sin un semestre completo no se recategoriza: sigue en la categoría inicial.
  const mantieneCategoria = alta.tipo === 'sinSemestre';
  if (mantieneCategoria) corresponde = actual;
  // Con productos y servicios a la vez se estima como servicios, que es la cuota más alta.
  const actividad: TipoActividad = cliente.concepto === 1 ? 'bienes' : 'servicios';

  return {
    escala,
    actual,
    porcentaje: actual ? (facturado12m / actual.ingresosBrutos) * 100 : null,
    disponible: actual ? actual.ingresosBrutos - facturado12m : null,
    ritmo,
    superaEn: actual && facturado12m <= actual.ingresosBrutos ? mesQueSuperaTope(porMes, actual.ingresosBrutos, hoy) : null,
    recategorizacion,
    ingresosEstimados,
    ingresosAcumulados,
    alta,
    mantieneCategoria,
    excluyeAnualizado,
    corresponde,
    actividad,
    cuotaActual: actual ? cuotaMensual(actual, actividad) : null,
    cuotaEstimada: corresponde ? cuotaMensual(corresponde, actividad) : null,
  };
}

export type Ficha = ReturnType<typeof armarFicha>;
