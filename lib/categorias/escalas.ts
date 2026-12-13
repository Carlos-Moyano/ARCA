/**
 * Parámetros del monotributo por categoría, con fecha de vigencia.
 * ARCA los actualiza en febrero y agosto. Para cargar una escala nueva: docs/escalas.md.
 */
import { fechaArca } from '../arca/wsfe';

export const CATEGORIAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] as const;
export type Categoria = (typeof CATEGORIAS)[number];

/** Lo que se vende: define cuánto es el impuesto integrado. */
export type TipoActividad = 'servicios' | 'bienes';

export interface ParametrosCategoria {
  categoria: Categoria;
  /** Tope de ingresos brutos en 12 meses. */
  ingresosBrutos: number;
  superficieM2: number;
  energiaKwh: number;
  /** Tope de alquileres devengados en el año. */
  alquileres: number;
  /** Solo venta de cosas muebles. */
  precioUnitarioMaximo: number;
  /** Componentes de la cuota mensual. */
  impuestoServicios: number;
  impuestoBienes: number;
  sipa: number;
  obraSocial: number;
}

export interface Escala {
  /** AAAAMMDD desde la que rige. */
  vigenteDesde: string;
  fuente: string;
  categorias: readonly ParametrosCategoria[];
}

type Fila = [Categoria, number, number, number, number, number, number, number, number, number];

const filas = (tabla: Fila[]): ParametrosCategoria[] =>
  tabla.map(([categoria, ingresosBrutos, superficieM2, energiaKwh, alquileres, precioUnitarioMaximo, impuestoServicios, impuestoBienes, sipa, obraSocial]) => ({
    categoria,
    ingresosBrutos,
    superficieM2,
    energiaKwh,
    alquileres,
    precioUnitarioMaximo,
    impuestoServicios,
    impuestoBienes,
    sipa,
    obraSocial,
  }));

/** Ordenadas de la más vieja a la más nueva. */
export const ESCALAS: readonly Escala[] = [
  {
    vigenteDesde: '20260801',
    fuente: 'https://www.arca.gob.ar/monotributo/categorias.asp',
    // cat., ingresos, m², kWh, alquileres, precio unitario, impuesto servicios, impuesto bienes, SIPA, obra social
    categorias: filas([
      ['A', 12009410.45, 30, 3330, 2792886.15, 716840.77, 5585.77, 5585.77, 18246.86, 25694.55],
      ['B', 17595182.74, 45, 5000, 2792886.15, 716840.77, 10612.98, 10612.98, 20071.55, 25694.55],
      ['C', 24670494.31, 60, 6700, 3816944.41, 716840.77, 18246.86, 16757.32, 22078.71, 25694.55],
      ['D', 30628651.43, 85, 10000, 3816944.41, 716840.77, 29790.79, 27742.67, 24286.58, 30535.56],
      ['E', 36028231.33, 110, 13000, 4841002.66, 716840.77, 55857.73, 44313.79, 26715.24, 37238.48],
      ['F', 45151659.41, 150, 16500, 4841002.66, 716840.77, 78573.2, 57719.64, 29386.76, 42824.25],
      ['G', 53995798.87, 200, 20000, 5771964.69, 716840.77, 142995.76, 71497.87, 41141.46, 46175.72],
      ['H', 81924660.37, 200, 20000, 8378658.45, 716840.77, 409623.31, 204811.64, 57598.04, 55485.33],
      ['I', 91699761.9, 200, 20000, 8378658.45, 716840.77, 814591.79, 325836.71, 80637.26, 68518.81],
      ['J', 105012519.2, 200, 20000, 8378658.45, 716840.77, 977510.14, 391004.07, 112892.16, 76897.46],
      ['K', 126610838.75, 200, 20000, 8378658.45, 716840.77, 1368514.2, 456171.4, 158049.02, 87882.82],
    ]),
  },
];

/** La escala que rige en una fecha (por defecto, hoy). */
export function escalaVigente(fecha: Date | string = new Date()): Escala {
  const dia = fechaArca(fecha);
  const escala = ESCALAS.filter((e) => e.vigenteDesde <= dia).at(-1);
  if (!escala) throw new Error(`No hay escala de monotributo cargada para la fecha ${dia}`);
  return escala;
}

/** Parámetros de una categoría; undefined si el cliente no tiene una categoría válida cargada. */
export function parametrosDe(categoria: string | null, fecha?: Date | string): ParametrosCategoria | undefined {
  return escalaVigente(fecha).categorias.find((c) => c.categoria === categoria);
}

/** Cuota mensual completa (impuesto integrado + SIPA + obra social, sin adherentes). */
export function cuotaMensual(p: ParametrosCategoria, actividad: TipoActividad): number {
  const impuesto = actividad === 'servicios' ? p.impuestoServicios : p.impuestoBienes;
  return Math.round((impuesto + p.sipa + p.obraSocial) * 100) / 100;
}
