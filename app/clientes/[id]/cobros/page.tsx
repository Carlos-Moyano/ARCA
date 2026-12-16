import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq, inArray } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes, comprobantes, movimientos, type Movimiento } from '../../../../lib/db/schema';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { fechaArca } from '../../../../lib/arca/wsfe';
import { fechaLegible, pesos } from '../../../../lib/facturacion/pdf';
import { movimientosDe, retencionDe, totalesPorMes } from '../../../../lib/mercadopago/totales';
import { MOTIVOS } from '../../../../lib/mercadopago/reglas';
import { Aviso, EtiquetaComprobante } from '../../../componentes';
import { actualizarCobrosAccion } from './acciones';

export const dynamic = 'force-dynamic';

const TIPOS: Record<Movimiento['tipo'], string> = {
  qr: 'QR',
  point: 'Point',
  link: 'Link de pago',
  transferencia: 'Transferencia',
  cvu: 'Transferencia bancaria',
  otro: 'Otro',
};

function Estado({ m }: { m: Movimiento }) {
  if (m.estadoMp !== 'approved') return <span className="etiqueta error">Devuelto o anulado</span>;
  if (m.estado === 'venta') return <span className="etiqueta ok">Venta</span>;
  if (m.estado === 'pendiente') return <span className="etiqueta neutra">A confirmar</span>;
  return <span className="etiqueta neutra">{(m.motivo && MOTIVOS[m.motivo]) || 'No es venta'}</span>;
}

export default async function Cobros({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const usuario = await exigirUsuario(['contador', 'colaborador']);
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const { ok, error } = await searchParams;
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, id));
  if (!cliente) notFound();
  const lista = await movimientosDe(db, id);
  const meses = totalesPorMes(lista);
  const idsFactura = [...new Set(lista.flatMap((m) => (m.comprobanteId ? [m.comprobanteId] : [])))];
  const facturas = new Map(
    (idsFactura.length ? await db.select().from(comprobantes).where(inArray(comprobantes.id, idsFactura)) : []).map((c) => [c.id, c]),
  );

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}`}>← {cliente.nombre}</Link>
      </p>
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h1>Cobros de Mercado Pago</h1>
        <div className="fila">
          {usuario.rol === 'contador' && <Link href={`/clientes/${id}/cobros/reglas`}>Reglas de clasificación</Link>}
          <form action={actualizarCobrosAccion.bind(null, id)}>
            <button type="submit" className="secundario">
              Actualizar ahora
            </button>
          </form>
        </div>
      </div>
      <Aviso ok={ok} error={error} />
      <p className="suave">
        Lo que entró a la cuenta, sin los movimientos entre sus reservas. La clasificación es una propuesta según las reglas del
        cliente: todavía no se factura nada desde acá.
      </p>
      {lista.length === 0 ? (
        <p>Todavía no hay cobros importados.</p>
      ) : (
        <>
          <div className="tarjeta">
            <table>
              <thead>
                <tr>
                  <th>Mes</th>
                  <th className="num">Ventas</th>
                  <th className="num">A confirmar</th>
                  <th className="num">No es venta</th>
                </tr>
              </thead>
              <tbody>
                {meses.map((m) => (
                  <tr key={m.mes}>
                    <td>
                      {m.mes.slice(4)}/{m.mes.slice(0, 4)}
                    </td>
                    <td className="num">{pesos(m.venta)}</td>
                    <td className="num">{pesos(m.pendiente)}</td>
                    <td className="num">{pesos(m.no_venta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tarjeta">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Pagador</th>
                  <th className="num">Importe</th>
                  <th>Clasificación</th>
                </tr>
              </thead>
              <tbody>
                {lista.slice(0, 300).map((m) => (
                  <tr key={m.id}>
                    <td>{fechaLegible(fechaArca(m.fecha))}</td>
                    <td>{TIPOS[m.tipo]}</td>
                    <td>
                      {m.tipo === 'cvu' ? (
                        <>
                          <Link href={`/clientes/${id}/cobros/${m.id}`}>No informado · ver datos</Link>
                          <div className="suave">
                            {retencionDe(m) > 0
                              ? `Con retención de ${pesos(retencionDe(m))}: no es de una cuenta propia`
                              : 'Sin retención: no se sabe'}
                          </div>
                        </>
                      ) : (
                        (m.pagadorNombre ?? m.pagadorDoc ?? m.pagadorEmail ?? '-')
                      )}
                    </td>
                    <td className="num">{pesos(Number(m.bruto))}</td>
                    <td>
                      <Estado m={m} />
                      {m.comprobanteId && facturas.get(m.comprobanteId) && (
                        <div>
                          <EtiquetaComprobante estado={facturas.get(m.comprobanteId)!.estado} />{' '}
                          <span className="suave">Factura C {facturas.get(m.comprobanteId)!.numero ?? 'sin número'}</span>
                        </div>
                      )}
                      {m.facturacionError && !m.comprobanteId && <div className="suave">Sin facturar: {m.facturacionError}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lista.length > 300 && <p className="suave">Se muestran los últimos 300 de {lista.length}.</p>}
          </div>
        </>
      )}
    </>
  );
}
