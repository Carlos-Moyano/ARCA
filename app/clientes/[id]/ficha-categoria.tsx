import type { Ficha } from '../../../lib/categorias/ficha';
import { fechaLegible, pesos } from '../../../lib/facturacion/pdf';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mesLegible = (aaaamm: string) => `${MESES[Number(aaaamm.slice(4, 6)) - 1]} de ${aaaamm.slice(0, 4)}`;

/** Control de categoría: cuánto del tope va usado y qué viene en la próxima recategorización. */
export function FichaCategoria({ ficha }: { ficha: Ficha }) {
  const { actual, porcentaje, disponible, ritmo, superaEn, recategorizacion, corresponde, escala } = ficha;
  const nivel = porcentaje === null ? 'ok' : porcentaje >= 90 ? 'error' : porcentaje >= 75 ? 'alerta' : 'ok';

  return (
    <section className="tarjeta">
      <h2>Control de categoría</h2>
      {actual && porcentaje !== null && disponible !== null ? (
        <>
          <p>
            <strong>{porcentaje.toLocaleString('es-AR', { maximumFractionDigits: 1 })}%</strong> del tope de la categoría{' '}
            {actual.categoria} ({pesos(actual.ingresosBrutos)}).{' '}
            {disponible >= 0 ? `Quedan ${pesos(disponible)}.` : `Lo supera en ${pesos(-disponible)}.`}
          </p>
          <div className="medidor" role="img" aria-label={`${Math.round(porcentaje)}% del tope usado`}>
            <div className={nivel} style={{ width: `${Math.min(porcentaje, 100)}%` }} />
          </div>
          <p>
            {disponible < 0
              ? 'Ya superó el tope de su categoría.'
              : ritmo === null
                ? 'Todavía no hay un mes completo de facturación para proyectar.'
                : superaEn
                  ? `A este ritmo (${pesos(ritmo)} por mes) supera el tope en ${mesLegible(superaEn)}.`
                  : `A este ritmo (${pesos(ritmo)} por mes) no supera el tope en los próximos 12 meses.`}
          </p>
        </>
      ) : (
        <p className="suave">Falta la categoría del cliente: completala desde ARCA o editando sus datos.</p>
      )}

      <h2 style={{ marginTop: 20 }}>Recategorización de {mesLegible(recategorizacion.mes)}</h2>
      <p>
        Vence el {fechaLegible(recategorizacion.limite)} y mira la facturación de {mesLegible(recategorizacion.desde)} a{' '}
        {mesLegible(recategorizacion.hasta)}. Estimada: <strong>{pesos(ficha.ingresosEstimados)}</strong>.
      </p>
      {corresponde ? (
        <p>
          Le correspondería la categoría <strong>{corresponde.categoria}</strong>, con una cuota de{' '}
          <strong>{pesos(ficha.cuotaEstimada!)}</strong> por mes
          {actual && corresponde.categoria !== actual.categoria
            ? ` (hoy, categoría ${actual.categoria}: ${pesos(ficha.cuotaActual!)}).`
            : '.'}
        </p>
      ) : (
        <p className="aviso error">Los valores superan los de la categoría K: quedaría excluido del monotributo.</p>
      )}
      <p className="suave">
        Estimación con los valores vigentes desde el {fechaLegible(escala.vigenteDesde)}, para{' '}
        {ficha.actividad === 'bienes' ? 'venta de productos' : 'servicios'}, sin adherentes ni impuestos provinciales. Solo
        cuenta lo emitido desde la app o importado: si falta historial, da de menos. Con menos de 6 meses de actividad no
        hay que recategorizarse.
      </p>
    </section>
  );
}
