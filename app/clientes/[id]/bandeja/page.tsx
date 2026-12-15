import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes, type Movimiento } from '../../../../lib/db/schema';
import { esEstudio, exigirAccesoCliente } from '../../../../lib/web/sesion';
import { fechaArca } from '../../../../lib/arca/wsfe';
import { fechaLegible, pesos } from '../../../../lib/facturacion/pdf';
import { bandejaDe } from '../../../../lib/mercadopago/bandeja';
import { MOTIVOS, MOTIVOS_DE_REMITENTE } from '../../../../lib/mercadopago/reglas';
import { retencionDe } from '../../../../lib/mercadopago/totales';
import { Aviso } from '../../../componentes';
import { confirmarCobroAccion, confirmarPropuestasAccion } from './acciones';

export const dynamic = 'force-dynamic';

const TIPOS: Record<Movimiento['tipo'], string> = {
  qr: 'Cobro con QR',
  point: 'Cobro con Point',
  link: 'Link de pago',
  transferencia: 'Transferencia desde Mercado Pago',
  cvu: 'Transferencia bancaria',
  otro: 'Otro movimiento',
};

function Propuesta({ m }: { m: Movimiento }) {
  if (m.estado === 'venta') return <span className="etiqueta ok">Propuesta: venta</span>;
  if (m.estado === 'pendiente') return <span className="etiqueta alerta">Falta que lo marques</span>;
  return <span className="etiqueta neutra">Propuesta: no es venta ({(m.motivo && MOTIVOS[m.motivo]) || 'otro'})</span>;
}

function Pagador({ m }: { m: Movimiento }) {
  if (m.tipo === 'cvu') {
    return (
      <span className="suave">
        {retencionDe(m) > 0
          ? 'Se le retuvo Ingresos Brutos: no es una transferencia entre cuentas tuyas.'
          : 'Mercado Pago no informa quién la mandó.'}
      </span>
    );
  }
  const quien = m.pagadorNombre ?? m.pagadorDoc ?? m.pagadorEmail;
  return quien ? <span>De {quien}</span> : null;
}

export default async function Bandeja({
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
  const lista = await bandejaDe(db, id);
  const propuestas = lista.filter((m) => m.estado !== 'pendiente').length;

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}`}>← {cliente.nombre}</Link>
      </p>
      <h1>Cobros por confirmar</h1>
      <Aviso ok={ok} error={error} />
      <p className="suave">
        Lo que entró a tu Mercado Pago. Confirmá cada cobro como venta, o marcá que no lo es y por qué. Todavía no se factura
        nada desde acá.
        {esEstudio(usuario) && ' Lo que confirma el cliente, o el estudio por él, deja de depender de las reglas.'}
      </p>
      {lista.length === 0 ? (
        <div className="tarjeta">No hay cobros por confirmar.</div>
      ) : (
        <>
          {propuestas > 1 && (
            <form action={confirmarPropuestasAccion.bind(null, id)}>
              <button type="submit" className="secundario">
                Dar por buenas las {propuestas} propuestas
              </button>
              <p className="suave">Las que dicen &ldquo;falta que lo marques&rdquo; quedan para hacer una por una.</p>
            </form>
          )}
          {lista.map((m) => (
            <section key={m.id} className="tarjeta">
              <div className="fila" style={{ justifyContent: 'space-between' }}>
                <strong>{pesos(Number(m.bruto))}</strong>
                <span className="suave">{fechaLegible(fechaArca(m.fecha))}</span>
              </div>
              <div>{TIPOS[m.tipo]}</div>
              <div>
                <Pagador m={m} />
              </div>
              {m.descripcion && <div className="suave">{m.descripcion}</div>}
              <p>
                <Propuesta m={m} />
              </p>
              <form action={confirmarCobroAccion.bind(null, id, m.id)} className="fila">
                <button type="submit" name="decision" value="venta">
                  Es una venta
                </button>
                <select name="motivo" defaultValue={m.motivo && m.motivo in MOTIVOS_DE_REMITENTE ? m.motivo : 'otro'} aria-label="Motivo">
                  {Object.entries(MOTIVOS_DE_REMITENTE).map(([valor, texto]) => (
                    <option key={valor} value={valor}>
                      {texto}
                    </option>
                  ))}
                </select>
                <button type="submit" name="decision" value="no_venta" className="secundario">
                  No es una venta
                </button>
              </form>
            </section>
          ))}
        </>
      )}
    </>
  );
}
