'use client';

import { useActionState } from 'react';
import { crearUsuarioAccion, restablecerClaveAccion, type EstadoUsuario } from './acciones';

const SIN_ESTADO: EstadoUsuario = {};

/** La contraseña generada se muestra acá, una sola vez; no viaja en la dirección de la página. */
function ClaveGenerada({ estado }: { estado: EstadoUsuario }) {
  if (estado.error) return <div className="aviso error">{estado.error}</div>;
  if (!estado.ok) return null;
  return (
    <div className="aviso ok">
      {estado.ok}
      {estado.clave && (
        <>
          {' '}
          Contraseña inicial de {estado.para}: <code>{estado.clave}</code>. Se muestra una sola vez: pasásela por un canal privado.
          Tiene que cambiarla al entrar.
        </>
      )}
    </div>
  );
}

export function FormularioNuevoUsuario({ clientes }: { clientes: { id: number; nombre: string }[] }) {
  const [estado, accion, enviando] = useActionState(crearUsuarioAccion, SIN_ESTADO);
  return (
    <form action={accion}>
      <ClaveGenerada estado={estado} />
      <div className="grilla">
        <label>
          Nombre
          <input name="nombre" required />
        </label>
        <label>
          Email
          <input name="email" type="email" required />
        </label>
        <label>
          Rol
          <select name="rol" defaultValue="cliente">
            <option value="cliente">Cliente</option>
            <option value="colaborador">Colaborador del estudio</option>
            <option value="contador">Contador</option>
          </select>
        </label>
        <label>
          Cliente (solo para rol cliente)
          <select name="clienteId" defaultValue="">
            <option value="">-</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div style={{ marginTop: 16 }}>
        <button type="submit" disabled={enviando}>
          Crear y generar contraseña
        </button>
      </div>
    </form>
  );
}

export function RestablecerClave({ usuarioId }: { usuarioId: number }) {
  const [estado, accion, enviando] = useActionState(restablecerClaveAccion.bind(null, usuarioId), SIN_ESTADO);
  return (
    <form action={accion}>
      <button type="submit" className="secundario" disabled={enviando}>
        Nueva contraseña
      </button>
      <ClaveGenerada estado={estado} />
    </form>
  );
}
