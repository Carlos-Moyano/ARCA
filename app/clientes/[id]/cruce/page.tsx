import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes } from '../../../../lib/db/schema';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { pesos } from '../../../../lib/facturacion/pdf';
import { BRECHA_A_MIRAR, cargarCruce, type MesDelCruce } from '../../../../lib/mercadopago/cruce';
import { Aviso } from '../../../componentes';
import { traerUltimoAnioAccion } from './acciones';

export const dynamic = 'force-dynamic';

const mesLegible = (mes: string) => `${mes.slice(4)}/${mes.slice(0, 4)}`;

function Datos({ m }: { m: MesDelCruce }) {
  if (m.falta.length) {
    const que = m.falta.map((f) => (f === 'mercadopago' ? 'cobros' : 'facturas')).join(' y ');
    return <span className="etiqueta alerta">Faltan {que}</span>;
  }
  if (m.enCurso) return <span className="etiqueta neutra">En curso</span>;
  return <span className="etiqueta ok">Completo</span>;
}

export default async function AcreditadoVsFacturado({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  await exigirUsuario(['contador', 'colaborador']);
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const { ok, error } = await searchParams;
  const db = await obtenerDb();
  const [existe] = await db.select({ id: clientes.id }).from(clientes).where(eq(clientes.id, id));
  if (!existe) notFound();
  const { cliente, conexion, meses, total, hayBrecha, subio } = await cargarCruce(db, id);
  const pendiente = meses.reduce((s, m) => s + m.aConfirmar, 0);

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}`}>← {cliente.nombre}</Link>
      </p>
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h1>Acreditado vs. facturado</h1>
        {conexion?.estado === 'ok' && (
          <form action={traerUltimoAnioAccion.bind(null, id)}>
            <button type="submit" className="secundario">
              Traer el último año de Mercado Pago
            </button>
          </form>
        )}
      </div>
      <Aviso ok={ok} error={error} />
      <p className="suave">
        Lo que entró por ventas a Mercado Pago contra lo facturado (facturas menos notas de crédito), por mes. No incluye
        efectivo ni bancos: facturar más de lo que entró es normal.
      </p>
      {conexion?.estado !== 'ok' && <div className="aviso info">Mercado Pago no está conectado: los cobros no se actualizan.</div>}
      {pendiente > 0 && (
        <div className="aviso info">
          Hay {pesos(pendiente)} en cobros que las reglas no saben si son ventas, y no se cuentan hasta que se marquen:{' '}
          <Link href={`/clientes/${id}/bandeja`}>revisarlos</Link>.
        </div>
      )}
      {total ? (
        <div className={`aviso ${hayBrecha ? 'error' : 'ok'}`}>
          <strong>
            {total.meses} {total.meses === 1 ? 'mes completo' : 'meses completos'}:
          </strong>{' '}
          ventas cobradas {pesos(total.ventas)}, facturado {pesos(total.facturado)}.{' '}
          {total.sinFacturar > 0
            ? `Entraron ${pesos(total.sinFacturar)} más de lo que se facturó.`
            : `Se facturó ${pesos(Math.abs(total.sinFacturar))} más de lo que entró.`}
          {total.aConfirmar > 0 && ` En esos meses hay además ${pesos(total.aConfirmar)} a confirmar, sin contar.`}
          {hayBrecha && ` La diferencia supera el ${BRECHA_A_MIRAR * 100}% de las ventas.`}
          {subio && ' En el último mes completo quedó más sin facturar que en el anterior.'}
        </div>
      ) : (
        <div className="aviso info">
          Todavía no hay ningún mes cerrado con los dos datos completos. Para completar: traer el último año de Mercado Pago y
          subir el CSV de Mis Comprobantes desde la ficha.
        </div>
      )}
      <div className="tarjeta" style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>Mes</th>
              <th className="num">QR, Point y link</th>
              <th className="num">Transferencias</th>
              <th className="num">Ventas cobradas</th>
              <th className="num">Facturado</th>
              <th className="num">Sin facturar</th>
              <th className="num">A confirmar</th>
              <th>Datos</th>
            </tr>
          </thead>
          <tbody>
            {meses.map((m) => (
              <tr key={m.mes}>
                <td>{mesLegible(m.mes)}</td>
                <td className="num">{pesos(m.cobrosPresenciales)}</td>
                <td className="num">{pesos(m.transferencias)}</td>
                <td className="num">{pesos(m.ventas)}</td>
                <td className="num">{pesos(m.facturado)}</td>
                <td className="num">{m.falta.length ? <span className="suave">-</span> : pesos(m.sinFacturar)}</td>
                <td className="num">{pesos(m.aConfirmar)}</td>
                <td>
                  <Datos m={m} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="suave">
          Un mes está completo cuando se tienen todos sus cobros y el CSV de Mis Comprobantes se bajó después de terminado. Se
          supone que ese CSV cubre los últimos 12 meses. Lo facturado de un mes por ventas del anterior se compensa en el total.
        </p>
      </div>
    </>
  );
}
