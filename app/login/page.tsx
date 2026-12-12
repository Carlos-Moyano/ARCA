import { redirect } from 'next/navigation';
import { obtenerDb } from '../../lib/db/index';
import { usuarios } from '../../lib/db/schema';
import { FormularioLogin } from './formulario';

export const dynamic = 'force-dynamic';

export default async function Login() {
  const db = await obtenerDb();
  const [alguno] = await db.select({ id: usuarios.id }).from(usuarios).limit(1);
  if (!alguno) redirect('/inicio');
  return <FormularioLogin />;
}
