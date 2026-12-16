import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../../lib/db/index';
import { clientes, type TipoCobro } from '../../../../../lib/db/schema';
import { exigirUsuario } from '../../../../../lib/web/sesion';
import { sugerenciasDeReglas } from '../../../../../lib/mercadopago/bandeja';
import { MOTIVOS_DE_REMITENTE, reglasDe, remitentesDe } from '../../../../../lib/mercadopago/reglas';
import { fechaLegible } from '../../../../../lib/facturacion/pdf';
import { Aviso } from '../../../../componentes';
import { ajustesDeCierre, emisionRealHabilitada, simuladosSinFacturar } from '../../../../../lib/mercadopago/cierre';
import { agregarRemitenteAccion, guardarAjustesAccion, guardarCierreAccion, quitarRemitenteAccion } from './acciones';

export const dynamic = 'force-dynamic';

const TIPOS: { tipo: TipoCobro; nombre: string }[] = [
  { tipo: 'qr', nombre: 'QR' },
  { tipo: 'point', nombre: 'Point' },
  { tipo: 'link', nombre: 'Link de pago' },
  { tipo: 'transferencia', nombre: 'Transferencia desde otra cuenta de Mercado Pago' },
  { tipo: 'cvu', nombre: 'Transferencia bancaria (no informa quién la mandó)' },
  { tipo: 'otro', nombre: 'Otros' },
];

export default async function Reglas({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  await exigirUsuario(['contador']);
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const { ok, error } = await searchParams;
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, id));
  if (!cliente) notFound();
  const reglas = await reglasDe(db, id);
  const remitentes = await remitentesDe(db, id);
  const sugerencias = await sugerenciasDeReglas(db, id);
  const cierre = await ajustesDeCierre(db, id);
  const simulados = cierre.cierre === 'activo' ? { cobros: 0, importe: 0 } : await simuladosSinFacturar(db, id);
  const emisionReal = await emisionRealHabilitada(db);
  const diasEnModo = cierre.modoDesde ? Math.floor((Date.now() - cierre.modoDesde.getTime()) / 86_400_000) : 0;

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}/cobros`}>← Cobros de {cliente.nombre}</Link>
      </p>
      <h1>Reglas de clasificación</h1>
      <Aviso ok={ok} error={error} />
      <p className="suave">
        Con estas reglas se propone si cada cobro es una venta. Al cambiarlas se rehace la propuesta de los cobros que nadie
        corrigió a mano. Siempre rige primero &ldquo;cuenta propia&rdquo; (el pagador tiene el documento del cliente), después los
        remitentes excluidos, el monto mínimo y por último el tipo de cobro.
      </p>

      {sugerencias.length > 0 && (
        <section className="tarjeta">
          <h2>Reglas sugeridas</h2>
          <p className="suave">Remitentes que el cliente ya descartó más de una vez. Si los agregás, no hace falta marcarlos de nuevo.</p>
          {sugerencias.map((x) => (
            <form key={x.documento ?? x.nombre} action={agregarRemitenteAccion.bind(null, id)} className="fila">
              <input type="hidden" name="documento" value={x.documento ?? ''} />
              <input type="hidden" name="nombre" value={x.nombre ?? ''} />
              <input type="hidden" name="motivo" value={x.motivo} />
              <span>
                ¿Excluir siempre a {x.nombre ?? x.documento}
                {x.nombre && x.documento ? ` (${x.documento})` : ''}? Lo descartó {x.veces} veces ({MOTIVOS_DE_REMITENTE[x.motivo] ?? x.motivo}).
              </span>
              <button type="submit">Agregar regla</button>
            </form>
          ))}
        </section>
      )}

      <form action={guardarAjustesAccion.bind(null, id)} className="tarjeta">
        <h2>Qué se propone como venta</h2>
        <fieldset style={{ border: 0, padding: 0 }}>
          {TIPOS.map((t) => (
            <label key={t.tipo} style={{ display: 'block' }}>
              <input type="checkbox" name={`tipo_${t.tipo}`} defaultChecked={reglas.tiposVenta.includes(t.tipo)} /> {t.nombre}
            </label>
          ))}
        </fieldset>
        <p className="suave">Lo que no se marca queda a confirmar. Se factura siempre el importe bruto.</p>
        <label>
          Monto mínimo (en pesos, vacío = sin mínimo)
          <input name="montoMinimo" inputMode="decimal" defaultValue={reglas.montoMinimo ?? ''} />
        </label>
        <p className="suave">Los cobros por menos de este importe quedan como no venta.</p>
        <button type="submit">Guardar</button>
      </form>

      <form action={guardarCierreAccion.bind(null, id)} className="tarjeta">
        <h2>Cierre diario</h2>
        <p className="suave">
          Cada día, desde la hora elegida, el cierre arma una factura C a consumidor final por cada cobro que el cliente
          confirmó como venta, con la fecha del cobro y por el importe bruto. Lo que no se confirmó no se factura: se avisa al
          contador cuando falta poco para que venza el plazo de ARCA (5 días para productos, 10 para servicios).
        </p>
        <p className="aviso info">
          <strong>Simulación:</strong> hace todo igual pero no emite nada; anota lo que habría facturado y se ve en Cobros.
          Conviene tenerla un par de semanas con cada cliente antes de pasar a activo.
          {cierre.cierre === 'simulacion' && ` Este cliente lleva ${diasEnModo} día(s) simulando.`}
        </p>
        {!emisionReal && (
          <p className="aviso info">
            La emisión real está apagada para todo el estudio (Configuración): aunque se elija &ldquo;Activo&rdquo;, no se emite nada.
          </p>
        )}
        <label>
          Estado
          <select name="cierre" defaultValue={cierre.cierre}>
            <option value="apagado">Apagado: no hace nada</option>
            <option value="simulacion">Simulación: anota lo que facturaría, sin emitir</option>
            <option value="activo" disabled={!emisionReal}>
              Activo: emite facturas reales{emisionReal ? '' : ' (no habilitado)'}
            </option>
          </select>
        </label>
        <label>
          Hora de Argentina (0 a 23)
          <input name="hora" type="number" min={0} max={23} defaultValue={cierre.horaCierre} />
        </label>
        {simulados.cobros > 0 && (
          <label>
            Si lo pasás a &ldquo;Activo&rdquo;: hay {simulados.cobros} cobro(s) simulados por{' '}
            {simulados.importe.toLocaleString('es-AR', { minimumFractionDigits: 2 })} que nunca se facturaron de verdad
            <select name="simulados" defaultValue="">
              <option value="">Elegí qué hacer con ellos…</option>
              <option value="descartar">Dejarlos sin facturar: el cliente ya los facturó por fuera</option>
              <option value="emitir">Emitirlos con la fecha de su cobro (si el plazo de ARCA lo permite)</option>
            </select>
          </label>
        )}
        <label style={{ display: "block" }}>
          <input type="checkbox" name="global" defaultChecked={cierre.facturaGlobal} /> Una sola factura por día con el total, en vez de una por cobro
        </label>
        <label style={{ display: "block" }}>
          <input type="checkbox" name="enviar" defaultChecked={cierre.enviarFactura} /> Mandar cada factura por mail al comprador, cuando
          Mercado Pago informa su mail
        </label>
        <p className="suave">
          Sale con la factura en PDF, a nombre del cliente. No se manda en la factura global ni en las transferencias bancarias
          (Mercado Pago no dice quién las mandó). Si se devuelve el cobro, la nota de crédito va al mismo mail.
        </p>
        {cierre.ultimoCierre && <p className="suave">Último cierre: {fechaLegible(cierre.ultimoCierre)}.</p>}
        <button type="submit">Guardar</button>
      </form>

      <section className="tarjeta">
        <h2>Remitentes que no son venta</h2>
        <p className="suave">
          Sirve para transferencias desde otra cuenta de Mercado Pago, donde se informa quién pagó. En las transferencias
          bancarias Mercado Pago no dice quién las mandó, así que no se pueden reconocer por remitente.
        </p>
        {remitentes.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Documento</th>
                <th>Nombre</th>
                <th>Motivo</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {remitentes.map((r) => (
                <tr key={r.id}>
                  <td>{r.documento ?? '-'}</td>
                  <td>{r.nombre ?? '-'}</td>
                  <td>{MOTIVOS_DE_REMITENTE[r.motivo] ?? r.motivo}</td>
                  <td>
                    <form action={quitarRemitenteAccion.bind(null, id, r.id)}>
                      <button type="submit" className="secundario">
                        Quitar
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form action={agregarRemitenteAccion.bind(null, id)} className="fila" style={{ alignItems: 'flex-end', marginTop: 12 }}>
          <label>
            Documento (DNI o CUIT)
            <input name="documento" inputMode="numeric" />
          </label>
          <label>
            Nombre (si no hay documento)
            <input name="nombre" />
          </label>
          <label>
            Motivo
            <select name="motivo" defaultValue="familiar">
              {Object.entries(MOTIVOS_DE_REMITENTE).map(([valor, texto]) => (
                <option key={valor} value={valor}>
                  {texto}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Agregar</button>
        </form>
      </section>
    </>
  );
}
