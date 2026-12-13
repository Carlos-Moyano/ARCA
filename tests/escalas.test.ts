import { describe, expect, it } from 'vitest';
import { CATEGORIAS, ESCALAS, cuotaMensual, escalaVigente, parametrosDe } from '../lib/categorias/escalas';

describe('escalas del monotributo', () => {
  it('cada escala trae las categorías A a K con topes crecientes, y van ordenadas por vigencia', () => {
    for (const e of ESCALAS) {
      expect(e.categorias.map((c) => c.categoria)).toEqual([...CATEGORIAS]);
      const topes = e.categorias.map((c) => c.ingresosBrutos);
      expect(topes).toEqual([...topes].sort((a, b) => a - b));
    }
    const fechas = ESCALAS.map((e) => e.vigenteDesde);
    expect(fechas).toEqual([...fechas].sort());
  });

  it('la cuota de agosto 2026 coincide con los totales publicados por ARCA', () => {
    const totales = (actividad: 'servicios' | 'bienes') =>
      escalaVigente('20260801').categorias.map((c) => cuotaMensual(c, actividad));
    expect(totales('servicios')).toEqual([
      49527.18, 56379.08, 66020.12, 84612.93, 119811.45, 150784.21, 230312.94, 522706.68, 963747.86, 1167299.76, 1614446.04,
    ]);
    expect(totales('bienes')).toEqual([
      49527.18, 56379.08, 64530.58, 82564.81, 108267.51, 129930.65, 158815.05, 317895.01, 474992.78, 580793.69, 702103.24,
    ]);
  });

  it('elige la escala según la fecha y avisa si no hay ninguna', () => {
    expect(escalaVigente('20261213').vigenteDesde).toBe('20260801');
    expect(() => escalaVigente('20260731')).toThrow('No hay escala');
    expect(parametrosDe('C', '20261213')?.ingresosBrutos).toBe(24670494.31);
    expect(parametrosDe(null, '20261213')).toBeUndefined();
  });
});
