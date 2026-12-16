import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../lib/db/index';
import { clientes } from '../../../lib/db/schema';
import { configMp, conexionDe, leerEstado } from '../../../lib/mercadopago/conexion';
import { iniciarConexionAccion } from './acciones';

export const dynamic = 'force-dynamic';

/** Página pública a la que lleva el enlace que se le manda al cliente. */
export default async function ConectarMercadoPago({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t = '' } = await searchParams;
  const config = configMp();
  const clienteId = config ? leerEstado(t, config.secreto) : null;
  const db = await obtenerDb();
  const [cliente] = clienteId === null ? [] : await db.select().from(clientes).where(eq(clientes.id, clienteId));

  if (!config || !cliente) {
    return (
      <div className="tarjeta">
        <h1>Este enlace ya no sirve</h1>
        <p>Pedile al estudio un enlace nuevo.</p>
      </div>
    );
  }
  if ((await conexionDe(db, cliente.id))?.estado === 'ok') {
    return (
      <div className="tarjeta">
        <h1>Ya está conectada</h1>
        <p>La cuenta de Mercado Pago de {cliente.nombre} ya está conectada. Si querés cambiarla, pedile al estudio que la desconecte primero.</p>
      </div>
    );
  }
  return (
    <>
      <h1>Conectar Mercado Pago</h1>
      <div className="tarjeta">
        <p>
          <strong>{cliente.nombre}</strong>: al conectar tu cuenta, el estudio puede ver tus cobros para preparar tus
          facturas. La app no mueve plata ni ve tu contraseña, y podés quitar el permiso cuando quieras.
        </p>
        <p>Entrá con la cuenta de Mercado Pago donde cobrás tus ventas.</p>
        <form action={iniciarConexionAccion.bind(null, t)}>
          <button type="submit">Continuar en Mercado Pago →</button>
        </form>
      </div>
    </>
  );
}
