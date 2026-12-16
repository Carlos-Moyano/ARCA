'use client';

import { useActionState } from 'react';
import { cambiarClaveAccion, type EstadoClave } from './acciones';

const SIN_ESTADO: EstadoClave = {};

export function FormularioClave() {
  const [estado, accion, enviando] = useActionState(cambiarClaveAccion, SIN_ESTADO);
  return (
    <form action={accion}>
      {estado.error && <div className="aviso error">{estado.error}</div>}
      {estado.ok && <div className="aviso ok">{estado.ok}</div>}
      <label>
        Contraseña actual
        <input name="actual" type="password" autoComplete="current-password" required />
      </label>
      <label>
        Contraseña nueva (al menos 10 caracteres)
        <input name="nueva" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <label>
        Repetí la contraseña nueva
        <input name="repetir" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <button type="submit" disabled={enviando}>
        Cambiar contraseña
      </button>
    </form>
  );
}
