'use client';

import { useActionState } from 'react';
import { iniciarSesionAccion } from './acciones';

export function FormularioLogin() {
  const [estado, accion, enviando] = useActionState(iniciarSesionAccion, { error: null, email: '' });
  return (
    <div className="tarjeta login">
      <h1>Ingresar</h1>
      {estado.error && <div className="aviso error">{estado.error}</div>}
      <form action={accion}>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required autoFocus defaultValue={estado.email} key={estado.email} />
        </label>
        <label>
          Contraseña
          <input name="clave" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" disabled={enviando}>
          {enviando ? 'Ingresando…' : 'Ingresar'}
        </button>
      </form>
    </div>
  );
}
