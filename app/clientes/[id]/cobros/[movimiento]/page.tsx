import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../../lib/db/index';
import { movimientos } from '../../../../../lib/db/schema';
import { exigirUsuario } from '../../../../../lib/web/sesion';
import { conexionDe, configMp, tokenDe } from '../../../../../lib/mercadopago/conexion';
import { MercadoPago } from '../../../../../lib/mercadopago/client';
import { datosDelPago } from '../../../../../lib/mercadopago/exploracion';

export const dynamic = 'force-dynamic';

export default async function DatosDelCobro({ params }: { params: Promise<{ id: string; movimiento: string }> }) {
  await exigirUsuario(['contador', 'colaborador']);
  const p = await params;
  const id = Number(p.id);
  const movimientoId = Number(p.movimiento);
  if (!Number.isInteger(id) || !Number.isInteger(movimientoId)) notFound();
  const db = await obtenerDb();
  const [movimiento] = await db
    .select()
    .from(movimientos)
    .where(and(eq(movimientos.id, movimientoId), eq(movimientos.clienteId, id)));
  if (!movimiento) notFound();

  let datos: { campo: string; valor: string }[] = [];
  let error: string | null = null;
  const config = configMp();
  const conexion = await conexionDe(db, id);
  if (!config || !conexion) {
    error = 'Mercado Pago no está conectado';
  } else {
    try {
      datos = datosDelPago(await new MercadoPago(tokenDe(conexion, config)).pago(movimiento.mpId));
    } catch (e) {
      error = (e as Error).message;
    }
  }

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}/cobros`}>← Cobros</Link>
      </p>
      <h1>Datos que manda Mercado Pago</h1>
      <p className="suave">Los números largos y los mails se muestran tapados.</p>
      {error ? (
        <div className="aviso error">No se pudieron leer: {error}</div>
      ) : (
        <div className="tarjeta">
          <table>
            <thead>
              <tr>
                <th>Campo</th>
                <th>Valor</th>
              </tr>
            </thead>
            <tbody>
              {datos.map((d) => (
                <tr key={d.campo}>
                  <td>{d.campo}</td>
                  <td style={{ wordBreak: 'break-all' }}>{d.valor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
