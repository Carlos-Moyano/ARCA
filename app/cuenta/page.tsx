import { redirect } from 'next/navigation';
import { usuarioActual } from '../../lib/web/sesion';
import { FormularioClave } from './formulario';

export const dynamic = 'force-dynamic';

/** La cuenta del propio usuario. Si le generaron la contraseña, es lo único que puede hacer hasta cambiarla. */
export default async function Cuenta() {
  const u = await usuarioActual();
  if (!u) redirect('/login');
  return (
    <>
      <h1>Mi cuenta</h1>
      <section className="tarjeta">
        <p className="suave">
          {u.nombre} · {u.email}
        </p>
        {u.cambiarClave && (
          <div className="aviso info">
            Tu contraseña la generó el estudio: antes de seguir, elegí una propia. Solo la sabés vos.
          </div>
        )}
        <h2>Cambiar la contraseña</h2>
        <FormularioClave />
      </section>
    </>
  );
}
