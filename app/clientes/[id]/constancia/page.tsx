import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes } from '../../../../lib/db/schema';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { configArca } from '../../../../lib/arca/servicio';
import { consultarPadron, detalleConstancia, periodoLegible, type DetalleConstancia, type FilaConstancia } from '../../../../lib/arca/padron';
import { registrar } from '../../../../lib/auditoria';
import { formatearCuit } from '../../../../lib/cuit';

export const dynamic = 'force-dynamic';

function Tabla({ titulo, filas }: { titulo: string; filas: FilaConstancia[] }) {
  return (
    <section className="tarjeta">
      <h2>{titulo}</h2>
      {filas.length === 0 ? (
        <p className="suave">Sin datos.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Código</th>
              <th>Descripción</th>
              <th>Período</th>
              <th>Estado</th>
              <th>Motivo</th>
              <th>Otros</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={`${f.id}-${i}`}>
                <td>{f.id ?? '-'}</td>
                <td>{f.descripcion || '-'}</td>
                <td>{periodoLegible(f.periodo)}</td>
                <td>{f.estado ?? '-'}</td>
                <td>{f.motivo ?? '-'}</td>
                <td>{f.extra ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function ConstanciaDeArca({ params }: { params: Promise<{ id: string }> }) {
  // Datos de la constancia de un cliente: solo el contador.
  const usuario = await exigirUsuario(['contador']);
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, id));
  if (!cliente) notFound();

  let detalle: DetalleConstancia | null = null;
  let crudo: unknown = null;
  let errores: string[] = [];
  let error: string | null = null;
  const config = await configArca(db);
  if (!config) {
    error = 'Todavía no hay certificado de ARCA cargado (Configuración).';
  } else {
    try {
      const r = await consultarPadron(config, cliente.cuit);
      crudo = r.crudo;
      errores = r.errores;
      detalle = detalleConstancia(r.crudo);
    } catch (e) {
      error = (e as Error).message;
    }
    // Queda registrado quién miró datos del cliente y cuándo (sin guardar lo que devolvió ARCA).
    await registrar(db, { usuarioId: usuario.id, accion: 'constancia.consultar', entidad: 'cliente', entidadId: id, detalle: { ok: !error } });
  }

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}`}>← {cliente.nombre}</Link>
      </p>
      <h1>Constancia de inscripción en ARCA</h1>
      <p className="suave">
        {cliente.nombre} · CUIT {formatearCuit(cliente.cuit)}. Es lo que ARCA devuelve hoy para este CUIT, tal cual. No se guarda ni cambia nada
        en la app. Se consulta cada vez que se abre esta página.
      </p>

      {error && <div className="aviso error">No se pudo consultar: {error}</div>}
      {errores.length > 0 && <div className="aviso info">ARCA informó: {errores.join(' · ')}</div>}

      {detalle && (
        <>
          <section className="tarjeta">
            <h2>Posible fecha de alta en el monotributo</h2>
            <p className="suave">
              ARCA no trae un campo que se llame «fecha de alta». Estas son las fechas que podrían serlo; hay que contrastarlas con un cliente cuya alta se conozca
              antes de usarlas en el cálculo de la recategorización.
            </p>
            {detalle.candidatasDeAlta.length === 0 ? (
              <p>Ninguna: el CUIT no figura con datos de monotributo.</p>
            ) : (
              <table>
                <tbody>
                  {detalle.candidatasDeAlta.map((c, i) => (
                    <tr key={i}>
                      <td>{c.fuente}</td>
                      <td className="num">
                        <strong>{periodoLegible(c.periodo)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="tarjeta">
            <h2>Datos generales</h2>
            <table>
              <tbody>
                {detalle.datosGenerales.map(([k, v]) => (
                  <tr key={k}>
                    <th style={{ width: 220 }}>{k}</th>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <Tabla titulo="Categoría del monotributo (período = desde cuándo rige)" filas={detalle.categoria ? [detalle.categoria] : []} />
          <Tabla titulo="Actividades del monotributo" filas={detalle.actividadesMonotributo} />
          <Tabla titulo="Impuestos del monotributo" filas={detalle.impuestosMonotributo} />
          {detalle.componenteDeSociedad && <div className="aviso info">Figura como componente de una sociedad.</div>}
          <Tabla titulo="Caracterizaciones" filas={detalle.caracterizaciones} />
          <Tabla titulo="Régimen general: actividades" filas={detalle.actividadesRegimenGeneral} />
          <Tabla titulo="Régimen general: impuestos" filas={detalle.impuestosRegimenGeneral} />
          <Tabla titulo="Régimen general: regímenes" filas={detalle.regimenes} />

          <details className="tarjeta">
            <summary>Respuesta completa de ARCA (sin ordenar)</summary>
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginTop: 16 }}>{JSON.stringify(crudo, null, 2)}</pre>
          </details>
        </>
      )}
    </>
  );
}
