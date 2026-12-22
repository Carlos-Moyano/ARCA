import Link from 'next/link';
import type { ConexionMp } from '../../../lib/db/schema';
import { configMp, cuentaVerificada, firmarEstado, DIAS_DEL_ENLACE } from '../../../lib/mercadopago/conexion';
import { confirmarCuentaMpAccion, desconectarMpAccion } from './mercadopago/acciones';

export function TarjetaMercadoPago({ clienteId, conexion, estudio, sinConfirmar = 0 }: { clienteId: number; conexion: ConexionMp | null; estudio: boolean; sinConfirmar?: number }) {
  const config = configMp();
  if (!config) {
    return estudio ? (
      <section className="tarjeta">
        <h2>Mercado Pago</h2>
        <p className="suave">Sin configurar: faltan MP_CLIENT_ID y MP_CLIENT_SECRET en el servidor.</p>
      </section>
    ) : null;
  }
  const enlace = `${config.urlApp}/mp/conectar?t=${firmarEstado(clienteId, config.secreto)}`;
  const conectada = conexion?.estado === 'ok';
  return (
    <section className="tarjeta">
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h2>Mercado Pago</h2>
        <span className={`etiqueta ${conectada ? 'ok' : conexion ? 'error' : 'neutra'}`}>
          {conectada ? 'Conectado' : conexion ? 'Se cayó' : 'Sin conectar'}
        </span>
      </div>
      {conexion && (
        <p className="suave">
          Cuenta {conexion.nickname ?? conexion.mpUserId}
          {!conexion.documentoVerificado &&
            (conexion.cuentaConfirmada
              ? ' · Mercado Pago no informó el documento; el contador confirmó que es la cuenta del cliente.'
              : ' · Mercado Pago no informó el documento: comprobá que sea la del cliente. Sin esa confirmación no se emite nada desde sus cobros.')}
          {conexion.detalle && ` · ${conexion.detalle}`}
        </p>
      )}
      {!conectada &&
        (estudio ? (
          <label>
            Enlace para que el cliente conecte su cuenta (vale {DIAS_DEL_ENLACE} días). Mandáselo: si lo abrís vos, se
            conecta la cuenta que tengas abierta en este navegador.
            <input readOnly value={enlace} />
          </label>
        ) : (
          <p>
            <a href={enlace}>Conectar mi Mercado Pago →</a>
          </p>
        ))}
      {conexion && (
        <div className="fila" style={{ marginTop: 12 }}>
          <Link href={`/clientes/${clienteId}/bandeja`}>
            Cobros por confirmar{sinConfirmar > 0 ? ` (${sinConfirmar})` : ""}
          </Link>
          {estudio && <Link href={`/clientes/${clienteId}/cobros`}>Ver cobros</Link>}
          {estudio && <Link href={`/clientes/${clienteId}/cruce`}>Acreditado vs. facturado</Link>}
          {estudio && conectada && <Link href={`/clientes/${clienteId}/mercadopago`}>Probar lectura de movimientos</Link>}
          {estudio && conexion && !cuentaVerificada(conexion) && (
            <form action={confirmarCuentaMpAccion.bind(null, clienteId)}>
              <button type="submit" className="secundario">
                Confirmar que es la cuenta del cliente
              </button>
            </form>
          )}
          <form action={desconectarMpAccion.bind(null, clienteId)}>
            <button type="submit" className="secundario">
              Desconectar
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
