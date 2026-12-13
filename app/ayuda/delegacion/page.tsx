import { formatearCuit } from '../../../lib/cuit';
import { obtenerDb } from '../../../lib/db/index';
import { certificadoGuardado, configArca } from '../../../lib/arca/servicio';

export const dynamic = 'force-dynamic';

/**
 * Instrucciones para que el cliente delegue la facturación al estudio.
 * Es pública (sin login) para poder mandarle el enlace al cliente: solo muestra el CUIT del estudio.
 */
export default async function AyudaDelegacion() {
  const db = await obtenerDb();
  const [arca, cert] = await Promise.all([configArca(db), certificadoGuardado(db)]);
  const alias = cert?.certificadoPem ? cert.alias : null;
  const cuit = arca ? formatearCuit(arca.cuitRepresentante) : '(CUIT del estudio)';
  return (
    <>
      <h1>Cómo habilitar la facturación desde el estudio</h1>
      <div className="tarjeta">
        <p>
          Son dos trámites cortos en la web de ARCA, con tu clave fiscal (nivel 3). No hace falta compartir la clave con
          nadie.
        </p>
        <h2>1. Autorizar al estudio a facturar por vos</h2>
        <ol className="pasos">
          <li>
            Entrá a <strong>arca.gob.ar</strong> con tu CUIT y clave fiscal.
          </li>
          <li>
            Abrí <strong>Administrador de Relaciones de Clave Fiscal</strong> y tocá <strong>Nueva Relación</strong>.
          </li>
          <li>
            En <strong>Servicio</strong>, tocá <strong>Buscar</strong> → <strong>ARCA</strong> →{' '}
            <strong>WebServices</strong> → <strong>Facturación Electrónica</strong>.
          </li>
          <li>
            En <strong>Representante</strong>, tocá <strong>Buscar</strong> y poné el CUIT <strong>{cuit}</strong>. Si
            te pide elegir un "computador fiscal", elegí {alias ? <strong>{alias}</strong> : 'el que aparece'}.
          </li>
          <li>
            Tocá <strong>Confirmar</strong>. Listo: queda registrada la autorización.
          </li>
        </ol>
        <h2>2. Crear un punto de venta para la facturación del estudio</h2>
        <ol className="pasos">
          <li>
            En la web de ARCA, entrá a <strong>Administración de puntos de venta y domicilios</strong>.
          </li>
          <li>
            Elegí tu nombre → <strong>A/B/M de puntos de venta</strong> → <strong>Agregar</strong>.
          </li>
          <li>
            Poné un número que no uses (por ejemplo, el siguiente al último), un nombre como "Estudio" y en{' '}
            <strong>Sistema</strong> elegí <strong>"Factura Electrónica - Monotributo - Web Services"</strong> (puede
            figurar como "RECE para aplicativo y web services").
          </li>
          <li>Elegí tu domicilio y aceptá.</li>
        </ol>
        <p className="suave">Cuando termines, avisanos y lo verificamos desde el estudio en un minuto.</p>
      </div>
    </>
  );
}
