import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../lib/db/index';
import { clientes } from '../../../lib/db/schema';
import { configMp, leerEstado, urlDeAutorizacion } from '../../../lib/mercadopago/conexion';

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
  return (
    <>
      <h1>Conectar Mercado Pago</h1>
      <div className="tarjeta">
        <p>
          <strong>{cliente.nombre}</strong>: al conectar tu cuenta, el estudio puede ver tus cobros para preparar tus
          facturas. La app no mueve plata ni ve tu contraseña, y podés quitar el permiso cuando quieras.
        </p>
        <p>Entrá con la cuenta de Mercado Pago donde cobrás tus ventas.</p>
        <p>
          <a href={urlDeAutorizacion(config, t)}>Continuar en Mercado Pago →</a>
        </p>
      </div>
    </>
  );
}
