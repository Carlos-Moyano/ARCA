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
}

export function armarFicha(cliente: DatosFicha, porMes: FacturadoPorMes, facturado12m: number, hoy: string) {
  const escala = escalaVigente(hoy);
  const actual = escala.categorias.find((c) => c.categoria === cliente.categoria) ?? null;
  const ritmo = ritmoMensual(porMes, hoy);
  const recategorizacion = proximaRecategorizacion(hoy);
  let ingresosEstimados = 0;
  for (let mes = recategorizacion.desde; mes <= recategorizacion.hasta; mes = sumarMeses(mes, 1)) {
    ingresosEstimados += estimado(porMes, mes, hoy.slice(0, 6), ritmo);
  }
  const corresponde = categoriaQueCorresponde(escala, {
    ingresos: ingresosEstimados,
    superficieM2: cliente.superficieM2,
    energiaKwh: cliente.energiaKwh,
    alquileres: cliente.alquileresAnuales === null ? null : Number(cliente.alquileresAnuales),
  });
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
    corresponde,
    actividad,
    cuotaActual: actual ? cuotaMensual(actual, actividad) : null,
    cuotaEstimada: corresponde ? cuotaMensual(corresponde, actividad) : null,
  };
}

export type Ficha = ReturnType<typeof armarFicha>;
