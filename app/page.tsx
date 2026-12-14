import Link from 'next/link';
import { obtenerDb } from '../lib/db/index';
import { exigirUsuario } from '../lib/web/sesion';
import { cargarCartera, filtrar, ordenar, FILTROS, ORDENES, type Filtro, type Nivel, type Orden } from '../lib/categorias/tablero';
import { proximaRecategorizacion } from '../lib/categorias/ficha';
import { fechaArca } from '../lib/arca/wsfe';
import { formatearCuit } from '../lib/cuit';
import { fechaLegible, pesos } from '../lib/facturacion/pdf';
import { EtiquetaDelegacion } from './componentes';
import { SubirHistorial } from './historial/formulario';

export const dynamic = 'force-dynamic';

const SEMAFORO: Record<Nivel, [string, string]> = {
  rojo: ['Alto', 'error'],
  amarillo: ['Medio', 'alerta'],
  gris: ['Sin datos', 'neutra'],
  verde: ['Bajo', 'ok'],
};

const NOMBRE_FILTRO: Record<Filtro, string> = {
  todos: 'Clientes activos',
  recategorizan: 'Cambian de categoría',
  exclusion: 'Cerca de la exclusión',
  delegacion: 'Sin delegación verificada',
  historial: 'Falta subir el CSV',
};

const direccion = (filtro: Filtro, orden: Orden) => {
  const q = new URLSearchParams();
  if (filtro !== 'todos') q.set('filtro', filtro);
  if (orden !== 'riesgo') q.set('orden', orden);
  return q.size ? `/?${q}` : '/';
};

export default async function Tablero({ searchParams }: { searchParams: Promise<{ filtro?: string; orden?: string }> }) {
  await exigirUsuario(['contador', 'colaborador']);
  const pedido = await searchParams;
  const filtro = FILTROS.find((f) => f === pedido.filtro) ?? 'todos';
  const orden = ORDENES.find((o) => o === pedido.orden) ?? 'riesgo';

  const hoy = fechaArca(new Date());
  const filas = await cargarCartera(await obtenerDb(), hoy);
  const visibles = ordenar(filtrar(filas, filtro), orden);
  const conProblemas = filas.filter((f) => f.problemas > 0).length;
  const recategorizacion = proximaRecategorizacion(hoy);

  return (
    <>
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h1>Cartera</h1>
        <Link className="boton" href="/clientes/nuevo">
          Nuevo cliente
        </Link>
      </div>

      <div className="grilla" style={{ marginBottom: 20 }}>
        {FILTROS.map((f) => (
          <Link key={f} href={direccion(f, orden)} className={`tarjeta filtro${f === filtro ? ' activo' : ''}`} aria-current={f === filtro}>
            <div className="suave">{NOMBRE_FILTRO[f]}</div>
            <div style={{ fontSize: 28, fontWeight: 700 }}>{filtrar(filas, f).length}</div>
          </Link>
        ))}
      </div>

      {conProblemas > 0 && <div className="aviso error">Hay {conProblemas} cliente(s) con comprobantes a revisar.</div>}

      {filas.length > 0 && (
        <details className="tarjeta" open={filtro === 'historial'}>
          <summary>Subir archivos de Mis Comprobantes</summary>
          <p className="suave">
            Los .zip tal como los baja ARCA, de uno o varios clientes a la vez: cada uno va al cliente del CUIT que trae en
            el nombre.
          </p>
          <SubirHistorial clienteId={null} />
        </details>
      )}

      <div className="tarjeta">
        {filas.length === 0 ? (
          <p className="suave">
            Todavía no hay clientes. <Link href="/clientes/nuevo">Cargá el primero</Link>.
          </p>
        ) : (
          <>
            <p className="suave" style={{ marginTop: 0 }}>
              Ordenar por{' '}
              {ORDENES.map((o) => (
                <span key={o}>
                  {o === orden ? <strong>{o}</strong> : <Link href={direccion(filtro, o)}>{o}</Link>}{' '}
                </span>
              ))}
              · Próxima recategorización: vence el {fechaLegible(recategorizacion.limite)}.
            </p>
            {visibles.length === 0 ? (
              <p className="suave">Ningún cliente en este filtro.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Riesgo</th>
                    <th>Cliente</th>
                    <th>Categoría</th>
                    <th>Del tope</th>
                    <th className="num">Facturado 12 meses</th>
                    <th>Delegación</th>
                    <th>A revisar</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map(({ cliente, facturado12m, problemas, pendientes, riesgo }) => {
                    const [texto, clase] = SEMAFORO[riesgo.nivel];
                    return (
                      <tr key={cliente.id}>
                        <td>
                          <span className={`etiqueta ${clase}`}>{texto}</span>
                          {riesgo.motivos.length > 0 && (
                            <div className="suave" style={{ fontSize: 12 }}>
                              {riesgo.motivos.join(' · ')}
                            </div>
                          )}
                        </td>
                        <td>
                          <Link href={`/clientes/${cliente.id}`}>{cliente.nombre}</Link>
                          <div className="suave" style={{ fontSize: 12 }}>
                            {formatearCuit(cliente.cuit)}
                          </div>
                        </td>
                        <td>
                          {cliente.categoria ?? '-'}
                          {riesgo.nuevaCategoria && ` → ${riesgo.nuevaCategoria}`}
                        </td>
                        <td>{riesgo.porcentaje === null ? '-' : `${Math.floor(riesgo.porcentaje)}%`}</td>
                        <td className="num">{pesos(facturado12m)}</td>
                        <td>
                          <EtiquetaDelegacion estado={cliente.delegacionEstado} />
                        </td>
                        <td>
                          {problemas > 0 && <span className="etiqueta error">{problemas} con error</span>}{' '}
                          {pendientes > 0 && <span className="etiqueta alerta">{pendientes} en cola</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <p className="suave" style={{ marginBottom: 0 }}>
              Riesgo alto: 90% del tope o más, o quedaría excluido. Medio: 75% o más, sube de categoría o está cerca de la
              exclusión. Cuenta lo emitido desde la app o por web services y lo cargado por CSV.
            </p>
          </>
        )}
      </div>
    </>
  );
}
