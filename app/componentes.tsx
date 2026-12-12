import type { EstadoComprobante } from '../lib/db/schema';

export function EtiquetaDelegacion({ estado }: { estado: string }) {
  if (estado === 'ok') return <span className="etiqueta ok">Verificada</span>;
  if (estado === 'error') return <span className="etiqueta error">Con problema</span>;
  return <span className="etiqueta neutra">Sin verificar</span>;
}

const ESTADOS: Record<EstadoComprobante, [string, string]> = {
  pendiente: ['En cola', 'alerta'],
  emitiendo: ['Emitiendo', 'alerta'],
  emitido: ['Emitido', 'ok'],
  rechazado: ['Rechazado', 'error'],
  error: ['Error', 'error'],
};

export function EtiquetaComprobante({ estado }: { estado: EstadoComprobante }) {
  const [texto, clase] = ESTADOS[estado] ?? [estado, 'neutra'];
  return <span className={`etiqueta ${clase}`}>{texto}</span>;
}

export function Aviso({ ok, error, info }: { ok?: string; error?: string; info?: string }) {
  if (error) return <div className="aviso error">{error}</div>;
  if (ok) return <div className="aviso ok">{ok}</div>;
  if (info) return <div className="aviso info">{info}</div>;
  return null;
}
