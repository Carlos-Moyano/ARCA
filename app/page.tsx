import Link from 'next/link';
import { obtenerDb } from '../lib/db/index';
import { exigirUsuario } from '../lib/web/sesion';
import { tableroClientes } from '../lib/consultas';
import { formatearCuit } from '../lib/cuit';
import { pesos } from '../lib/facturacion/pdf';
import { EtiquetaDelegacion } from './componentes';

export const dynamic = 'force-dynamic';

export default async function Tablero() {
  await exigirUsuario(['contador', 'colaborador']);
  const filas = await tableroClientes(await obtenerDb());
  const sinDelegacion = filas.filter((f) => f.cliente.delegacionEstado !== 'ok').length;
  const conProblemas = filas.filter((f) => f.problemas > 0).length;

  return (
    <>
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h1>Clientes</h1>
        <Link className="boton" href="/clientes/nuevo">
          Nuevo cliente
        </Link>
      </div>

      <div className="grilla" style={{ marginBottom: 20 }}>
        <div className="tarjeta">
          <div className="suave">Clientes activos</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{filas.length}</div>
        </div>
        <div className="tarjeta">
          <div className="suave">Sin delegación verificada</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{sinDelegacion}</div>
        </div>
        <div className="tarjeta">
          <div className="suave">Con comprobantes a revisar</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{conProblemas}</div>
        </div>
      </div>

      <div className="tarjeta">
        {filas.length === 0 ? (
          <p className="suave">
            Todavía no hay clientes. <Link href="/clientes/nuevo">Cargá el primero</Link>.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>CUIT</th>
                <th>Categoría</th>
                <th>Delegación</th>
                <th className="num">Facturado 12 meses</th>
                <th>A revisar</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(({ cliente, facturado12m, problemas, pendientes }) => (
                <tr key={cliente.id}>
                  <td>
                    <Link href={`/clientes/${cliente.id}`}>{cliente.nombre}</Link>
                  </td>
                  <td>{formatearCuit(cliente.cuit)}</td>
                  <td>{cliente.categoria ?? '-'}</td>
                  <td>
                    <EtiquetaDelegacion estado={cliente.delegacionEstado} />
                  </td>
                  <td className="num">{pesos(facturado12m)}</td>
                  <td>
                    {problemas > 0 && <span className="etiqueta error">{problemas} con error</span>}{' '}
                    {pendientes > 0 && <span className="etiqueta alerta">{pendientes} en cola</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
