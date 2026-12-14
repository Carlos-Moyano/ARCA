'use client';

import { useActionState } from 'react';
import { subirHistorialAccion } from './acciones';

/** Sube las descargas de Mis Comprobantes. Sin cliente, cada archivo va al que indica su CUIT. */
export function SubirHistorial({ clienteId }: { clienteId: number | null }) {
  const [resultados, accion, enviando] = useActionState(subirHistorialAccion.bind(null, clienteId), null);
  return (
    <form action={accion}>
      <div className="fila">
        <input type="file" name="archivos" accept=".zip,.csv" multiple required />
        <button type="submit" className="secundario" disabled={enviando}>
          {enviando ? 'Importando…' : 'Importar'}
        </button>
      </div>
      {resultados?.map((r, i) => (
        <div key={i} className={`aviso ${r.ok ? 'ok' : 'error'}`} style={{ marginTop: 8 }}>
          {r.mensaje}
          {!r.ok && r.archivo && <div style={{ fontSize: 12 }}>{r.archivo}</div>}
        </div>
      ))}
    </form>
  );
}
