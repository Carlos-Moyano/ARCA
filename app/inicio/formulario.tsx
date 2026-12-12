'use client';

import { useActionState } from 'react';
import { crearPrimerUsuarioAccion } from './acciones';

export function FormularioInicio() {
  const [error, accion, enviando] = useActionState(crearPrimerUsuarioAccion, null);
  return (
    <form action={accion}>
      {error && <div className="aviso error">{error}</div>}
      <label>
        Tu nombre
        <input name="nombre" required />
      </label>
      <label>
        Email
        <input name="email" type="email" required />
      </label>
      <label>
        Contraseña (mínimo 10 caracteres)
        <input name="clave" type="password" minLength={10} required autoComplete="new-password" />
      </label>
      <button type="submit" disabled={enviando}>
        Crear y entrar
      </button>
    </form>
  );
}
