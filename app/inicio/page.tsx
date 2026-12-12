import { redirect } from 'next/navigation';
import { obtenerDb } from '../../lib/db/index';
import { usuarios } from '../../lib/db/schema';
import { FormularioInicio } from './formulario';

export const dynamic = 'force-dynamic';

/** Primera vez: si no hay usuarios, se crea el del contador. Después esta página no hace nada. */
export default async function Inicio() {
  const db = await obtenerDb();
  const [alguno] = await db.select({ id: usuarios.id }).from(usuarios).limit(1);
  if (alguno) redirect('/login');
  return (
    <div className="tarjeta login">
      <h1>Bienvenido</h1>
      <p className="suave">Es la primera vez que se abre la app. Creá tu usuario de contador.</p>
      <FormularioInicio />
    </div>
  );
}
