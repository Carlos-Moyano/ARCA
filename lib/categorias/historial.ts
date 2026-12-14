/**
 * Lo hecho en Comprobantes en línea solo entra subiendo el CSV de Mis Comprobantes: hay que saber
 * a quién le falta, porque sus porcentajes del tope pueden estar dando de menos.
 */
export const DIAS_VIGENCIA_CSV = 35;

export interface DatosHistorial {
  soloDesdeApp?: boolean;
  csvImportado?: Date | null;
}

export function faltaCsv(c: DatosHistorial, ahora = new Date()): boolean {
  if (c.soloDesdeApp) return false;
  return !c.csvImportado || ahora.getTime() - c.csvImportado.getTime() > DIAS_VIGENCIA_CSV * 86_400_000;
}
