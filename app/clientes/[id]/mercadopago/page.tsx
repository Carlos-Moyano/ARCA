import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes } from '../../../../lib/db/schema';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { conexionDe, configMp, tokenDe } from '../../../../lib/mercadopago/conexion';
import { MercadoPago } from '../../../../lib/mercadopago/client';
import { agruparMovimientos, type GrupoDeMovimientos } from '../../../../lib/mercadopago/exploracion';
import { pesos } from '../../../../lib/facturacion/pdf';

export const dynamic = 'force-dynamic';

const DIAS = 30;

export default async function ProbarLectura({ params }: { params: Promise<{ id: string }> }) {
  await exigirUsuario(['contador', 'colaborador']);
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, id));
  const config = configMp();
  const conexion = await conexionDe(db, id);
  if (!cliente || !config || !conexion) notFound();

  let grupos: GrupoDeMovimientos[] = [];
  let error: string | null = null;
  try {
    const ahora = new Date();
    const pagos = await new MercadoPago(tokenDe(conexion, config)).buscarPagos(new Date(ahora.getTime() - DIAS * 86_400_000), ahora);
    grupos = agruparMovimientos(pagos, Number(conexion.mpUserId));
  } catch (e) {
    error = (e as Error).message;
  }

  return (
    <>
      <p className="suave">
        <Link href={`/clientes/${id}`}>← {cliente.nombre}</Link>
      </p>
      <h1>Movimientos de Mercado Pago, últimos {DIAS} días</h1>
      <p className="suave">Solo para comprobar qué se puede ver: no se guarda nada ni se factura.</p>
      {error ? (
        <div className="aviso error">No se pudieron leer: {error}</div>
      ) : grupos.length === 0 ? (
        <p>Sin movimientos en el período.</p>
      ) : (
        <div className="tarjeta">
          <table>
            <thead>
              <tr>
                <th>Dirección</th>
                <th>Estado</th>
                <th>Operación</th>
                <th>Medio</th>
                <th>Canal</th>
                <th className="num">Cantidad</th>
                <th className="num">Total bruto</th>
              </tr>
            </thead>
            <tbody>
              {grupos.map((g) => (
                <tr key={[g.direccion, g.estado, g.tipoOperacion, g.medio, g.canal].join('|')}>
                  <td>{g.direccion}</td>
                  <td>{g.estado}</td>
                  <td>{g.tipoOperacion}</td>
                  <td>{g.medio}</td>
                  <td>{g.canal}</td>
                  <td className="num">{g.cantidad}</td>
                  <td className="num">{pesos(g.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
