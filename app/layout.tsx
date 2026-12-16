import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';
import { usuarioActual, esEstudio } from '../lib/web/sesion';
import { cerrarSesionAccion } from './login/acciones';

export const metadata: Metadata = {
  title: 'Monotributo · Estudio',
  description: 'Facturación y control de monotributo de los clientes del estudio',
};

export default async function Layout({ children }: { children: React.ReactNode }) {
  const usuario = await usuarioActual();
  return (
    <html lang="es-AR">
      <body>
        {usuario && (
          <header className="barra">
            <Link href="/" className="marca">
              Monotributo
            </Link>
            <nav>
              {esEstudio(usuario) ? (
                <>
                  <Link href="/">Clientes</Link>
                  <Link href="/clientes/nuevo">Nuevo cliente</Link>
                  <Link href="/ayuda/delegacion">Instrucciones para clientes</Link>
                  {usuario.rol === 'contador' && <Link href="/configuracion">Configuración</Link>}
                </>
              ) : (
                usuario.clienteId && <Link href={`/clientes/${usuario.clienteId}`}>Mi facturación</Link>
              )}
            </nav>
            <div className="usuario">
              <Link href="/cuenta">{usuario.nombre}</Link>
              <form action={cerrarSesionAccion}>
                <button className="secundario" type="submit">
                  Salir
                </button>
              </form>
            </div>
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
