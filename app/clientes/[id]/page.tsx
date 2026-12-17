import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../lib/db/index';
import { clientes } from '../../../lib/db/schema';
import { exigirAccesoCliente, esEstudio } from '../../../lib/web/sesion';
import { comprobantesDeCliente, facturadoDoceMeses, facturadoPorMes } from '../../../lib/consultas';
import { armarFicha, sumarMeses } from '../../../lib/categorias/ficha';
import { fechaArca } from '../../../lib/arca/wsfe';
import { FichaCategoria } from './ficha-categoria';
import { formatearCuit } from '../../../lib/cuit';
import { fechaLegible, numeroCompleto, pesos } from '../../../lib/facturacion/pdf';
import { limiteConsumidorFinal } from '../../../lib/facturacion/nuevo-comprobante';
import { Aviso, EtiquetaComprobante, EtiquetaDelegacion } from '../../componentes';
import { CamposCliente } from '../campos-cliente';
import { FormularioFactura } from './formulario-factura';
import { TarjetaMercadoPago } from './tarjeta-mercadopago';
import { contarSinConfirmar } from '../../../lib/mercadopago/bandeja';
import { conexionDe } from '../../../lib/mercadopago/conexion';
import { faltaCsv } from '../../../lib/categorias/historial';
import { SubirHistorial } from '../../historial/formulario';
import {
  actualizarClienteAccion,
  completarDesdePadronAccion,
  emitirAccion,
  enviarComprobanteAccion,
  reintentarColaAccion,
  sincronizarArcaAccion,
  verificarDelegacionAccion,
} from '../acciones';

export const dynamic = 'force-dynamic';

const NOMBRE_TIPO: Record<number, string> = { 11: 'Factura C', 12: 'Nota de débito C', 13: 'Nota de crédito C' };

export default async function DetalleCliente({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const usuario = await exigirAccesoCliente(id);
  const { ok, error } = await searchParams;
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, id));
  if (!cliente) notFound();
  const hoy = fechaArca(new Date());
  const [lista, facturado, porMes, limiteCF] = await Promise.all([
    comprobantesDeCliente(db, id),
    facturadoDoceMeses(db, id),
    // Alcanza para los 12 meses que mira cualquier recategorización y los que usa la proyección.
    facturadoPorMes(db, id, `${sumarMeses(hoy.slice(0, 6), -12)}01`),
    limiteConsumidorFinal(db),
  ]);
  const ficha = armarFicha(cliente, porMes, facturado, hoy);
  const estudio = esEstudio(usuario);
  const hayCola = lista.some((c) => ['pendiente', 'error', 'emitiendo'].includes(c.estado));
  const facturasEmitidas = lista
    .filter((c) => c.tipo === 11 && c.estado === 'emitido' && c.origen !== 'importado')
    .map((c) => ({ id: c.id, etiqueta: `${numeroCompleto(c)} · ${fechaLegible(c.fecha)} · ${pesos(Number(c.importe))}` }));

  return (
    <>
      {estudio && (
        <p className="suave">
          <Link href="/">← Clientes</Link>
        </p>
      )}
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h1>{cliente.nombre}</h1>
        <EtiquetaDelegacion estado={cliente.delegacionEstado} />
      </div>
      <Aviso ok={ok} error={error} />
      {estudio && faltaCsv(cliente) && (
        <div className="aviso info">
          {cliente.csvImportado
            ? `El último CSV de Mis Comprobantes se cargó el ${cliente.csvImportado.toLocaleDateString('es-AR')}.`
            : 'Todavía no se cargó el CSV de Mis Comprobantes.'}{' '}
          Si factura en Comprobantes en línea, los porcentajes del tope pueden estar dando de menos.
        </div>
      )}

      <div className="grilla" style={{ marginBottom: 20 }}>
        <div className="tarjeta">
          <div className="suave">CUIT</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{formatearCuit(cliente.cuit)}</div>
        </div>
        <div className="tarjeta">
          <div className="suave">Categoría</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{cliente.categoria ?? '-'}</div>
        </div>
        <div className="tarjeta">
          <div className="suave">Facturado últimos 12 meses</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{pesos(facturado)}</div>
        </div>
        <div className="tarjeta">
          <div className="suave">Punto de venta</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{cliente.puntoVenta ?? '-'}</div>
        </div>
      </div>

      <FichaCategoria ficha={ficha} />

      {estudio && (
        <section className="tarjeta">
          <h2>Delegación en ARCA</h2>
          <p className="suave">{cliente.delegacionDetalle ?? 'Todavía no se verificó.'}</p>
          <div className="fila">
            <form action={verificarDelegacionAccion.bind(null, id)}>
              <button type="submit">Verificar ahora</button>
            </form>
            <form action={completarDesdePadronAccion.bind(null, id, cliente.cuit)}>
              <button type="submit" className="secundario">
                Completar datos desde ARCA
              </button>
            </form>
            <Link href={`/ayuda/delegacion?cliente=${id}`}>Instrucciones para el cliente</Link>
            {usuario.rol === 'contador' && (
              <Link href={`/clientes/${id}/constancia`} prefetch={false}>
                Ver constancia de ARCA
              </Link>
            )}
          </div>
        </section>
      )}

      <TarjetaMercadoPago clienteId={id} conexion={await conexionDe(db, id)} estudio={estudio} sinConfirmar={await contarSinConfirmar(db, id)} />

      <section className="tarjeta">
        <h2>Emitir comprobante</h2>
        {cliente.delegacionEstado !== 'ok' || !cliente.puntoVenta ? (
          <p className="suave">Para emitir, primero hay que verificar la delegación y el punto de venta.</p>
        ) : (
          <FormularioFactura
            accion={emitirAccion.bind(null, id)}
            conceptoPorDefecto={cliente.concepto}
            limiteConsumidorFinal={limiteCF}
            facturas={facturasEmitidas}
            puedeAnular={usuario.rol === 'contador'}
          />
        )}
      </section>

      <section className="tarjeta">
        <div className="fila" style={{ justifyContent: 'space-between' }}>
          <h2>Comprobantes</h2>
          {hayCola && (
            <form action={reintentarColaAccion.bind(null, id)}>
              <button type="submit" className="secundario">
                Reintentar cola
              </button>
            </form>
          )}
        </div>
        {lista.length === 0 ? (
          <p className="suave">Sin comprobantes todavía.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Comprobante</th>
                <th>Receptor</th>
                <th className="num">Importe</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id}>
                  <td>{fechaLegible(c.fecha)}</td>
                  <td>
                    {NOMBRE_TIPO[c.tipo] ?? `Tipo ${c.tipo}`} {c.numero !== null ? numeroCompleto(c) : ''}
                    {c.origen === 'importado' && <span className="suave"> (importado)</span>}
                  </td>
                  <td>{c.docTipo === 99 ? 'Consumidor final' : (c.receptorNombre ?? c.docNro)}</td>
                  <td className="num">{pesos(Number(c.importe) * (c.tipo === 13 ? -1 : 1))}</td>
                  <td>
                    <EtiquetaComprobante estado={c.estado} />
                    {c.errores?.length ? (
                      <div className="suave" style={{ fontSize: 12 }}>
                        {c.errores.map((e) => `[${e.codigo}] ${e.mensaje}`).join(' · ')}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {c.estado === 'emitido' && c.origen !== 'importado' && (
                      <>
                        <a href={`/comprobantes/${c.id}/pdf`} target="_blank" rel="noreferrer">
                          PDF
                        </a>
                        <details style={{ marginTop: 4 }}>
                          <summary>{c.mailEnviado ? 'Enviado' : c.mailError ? 'Falló el mail' : 'Enviar por mail'}</summary>
                          {c.mailError && (
                            <div className="suave" style={{ fontSize: 12 }}>
                              {c.mailError}
                            </div>
                          )}
                          <form action={enviarComprobanteAccion.bind(null, id, c.id)} className="fila">
                            <input name="email" type="email" required defaultValue={c.receptorEmail ?? ''} aria-label="Mail del comprador" />
                            <button type="submit" className="secundario">
                              {c.mailEnviado ? 'Reenviar' : 'Enviar'}
                            </button>
                          </form>
                        </details>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {estudio && (
        <>
          <section className="tarjeta">
            <h2>Facturado por fuera de la app</h2>
            <p className="suave">
              Lo hecho con otro sistema por web services se trae solo una vez por día.
              {cliente.arcaRevisado && ` Última revisión: ${cliente.arcaRevisado.toLocaleDateString('es-AR')}.`}
            </p>
            {cliente.delegacionEstado === 'ok' && (
              <form action={sincronizarArcaAccion.bind(null, id)} style={{ marginBottom: 16 }}>
                <button type="submit" className="secundario">
                  Traer ahora desde ARCA
                </button>
              </form>
            )}
            <p className="suave">
              Lo de <strong>Comprobantes en línea</strong> hay que subirlo: en ARCA → Mis Comprobantes → Emitidos, consultá
              los últimos 12 meses y descargá el CSV. Subí el .zip tal como baja; los comprobantes repetidos se saltean.
            </p>
            <SubirHistorial clienteId={id} />
          </section>

          <details className="tarjeta">
            <summary>Editar datos del cliente</summary>
            <form action={actualizarClienteAccion.bind(null, id)} style={{ marginTop: 16 }}>
              <CamposCliente c={cliente} />
              <div style={{ marginTop: 16 }}>
                <button type="submit">Guardar</button>
              </div>
            </form>
          </details>
        </>
      )}
    </>
  );
}
