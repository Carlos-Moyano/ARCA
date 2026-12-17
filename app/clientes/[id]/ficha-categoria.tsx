import type { Ficha } from '../../../lib/categorias/ficha';
import { fechaLegible, pesos } from '../../../lib/facturacion/pdf';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mesLegible = (aaaamm: string) => `${MESES[Number(aaaamm.slice(4, 6)) - 1]} de ${aaaamm.slice(0, 4)}`;

/** Control de categoría: cuánto del tope va usado y qué viene en la próxima recategorización. */
export function FichaCategoria({ ficha }: { ficha: Ficha }) {
  const { actual, porcentaje, disponible, ritmo, superaEn, recategorizacion, corresponde, escala, alta } = ficha;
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
        Vence el {fechaLegible(recategorizacion.limite)} y mira la facturación de {mesLegible(alta.tipo === 'anualiza' ? alta.desde : recategorizacion.desde)} a{' '}
        {mesLegible(recategorizacion.hasta)}. {alta.tipo === 'anualiza' ? 'Anualizada' : 'Estimada'}: <strong>{pesos(ficha.ingresosEstimados)}</strong>.
      </p>
      {alta.tipo === 'sinDato' && (
        <p className="suave">
          Sin mes de alta en el monotributo: se asume que actuó todo el período. Si se dio de alta hace menos de 12 meses, cargalo en «Editar datos
          del cliente» (o con «Completar datos desde ARCA») para que se calcule como corresponde.
        </p>
      )}
      {alta.tipo === 'anualiza' && (
        <p>
          Se dio de alta en {mesLegible(alta.desde)}: lleva <strong>{alta.meses} meses</strong> hasta {mesLegible(recategorizacion.hasta)}. ARCA anualiza:
          lo facturado desde el alta ({pesos(ficha.ingresosAcumulados)}) ÷ {alta.meses} × 12. La energía eléctrica y los alquileres cargados se
          prorratean igual. Es una estimación: incluye lo que se calcula que falta facturar hasta el cierre.
        </p>
      )}
      {alta.tipo === 'sinSemestre' ? (
        <p className="aviso info">
          Se dio de alta en {mesLegible(alta.desde)} y todavía no completó un semestre calendario (enero a junio o julio a diciembre): en esta
          recategorización <strong>mantiene su categoría inicial{actual ? ' (' + actual.categoria + ')' : ''}</strong>.
        </p>
      ) : corresponde ? (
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
      {ficha.excluyeAnualizado && (
        <p className="aviso error">La proyección anual supera los valores de la categoría K: queda en la K hasta la próxima recategorización.</p>
      )}
      <p className="suave">
        Estimación con los valores vigentes desde el {fechaLegible(escala.vigenteDesde)}, para{' '}
        {ficha.actividad === 'bienes' ? 'venta de productos' : 'servicios'}, sin adherentes ni impuestos provinciales. Solo
        cuenta lo emitido desde la app o importado: si falta historial, da de menos. Quien todavía no completó un semestre
        calendario no se recategoriza; entre 6 y 11 meses se anualiza.
      </p>
    </section>
  );
}
