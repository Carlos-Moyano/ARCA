import { obtenerDb } from '../../lib/db/index';
import { clientes, usuarios } from '../../lib/db/schema';
import { exigirUsuario } from '../../lib/web/sesion';
import { limiteConsumidorFinal } from '../../lib/facturacion/nuevo-comprobante';
import { configArca, certificadoGuardado } from '../../lib/arca/servicio';
import { formatearCuit } from '../../lib/cuit';
import { Aviso } from '../componentes';
import {
  cargarCertificadoAccion,
  crearUsuarioAccion,
  generarPedidoAccion,
  guardarLimiteAccion,
  habilitarEmisionRealAccion,
  probarMailAccion,
} from './acciones';
import { emisionRealHabilitada } from '../../lib/mercadopago/cierre';
import { enviadorDeMail } from '../../lib/mail';

export const dynamic = 'force-dynamic';

export default async function Configuracion({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await exigirUsuario(['contador']);
  const { ok, error } = await searchParams;
  const db = await obtenerDb();
  const [limite, listaUsuarios, listaClientes] = await Promise.all([
    limiteConsumidorFinal(db),
    db.select().from(usuarios).orderBy(usuarios.nombre),
    db.select({ id: clientes.id, nombre: clientes.nombre }).from(clientes).orderBy(clientes.nombre),
  ]);
  const [arca, cert] = await Promise.all([configArca(db), certificadoGuardado(db)]);
  const pendiente = cert?.pendiente ?? (cert && !cert.certificadoPem ? cert : null);
  const sinSecreto = !process.env.APP_SECRET;
  const emisionReal = await emisionRealHabilitada(db);

  return (
    <>
      <h1>Configuración</h1>
      <Aviso ok={ok} error={error} />

      <section className="tarjeta">
        <h2>Certificado de ARCA</h2>
        {arca ? (
          <p>
            Activo: ambiente <strong>{arca.ambiente}</strong> · CUIT representante{' '}
            <strong>{formatearCuit(arca.cuitRepresentante)}</strong>
            {cert?.certificadoPem && cert.alias ? <> · alias <strong>{cert.alias}</strong></> : null}
            {cert?.vence ? <> · vence el {new Date(cert.vence).toLocaleDateString('es-AR')}</> : null}
          </p>
        ) : (
          <p className="aviso error">Todavía no hay certificado: sin él no se puede facturar.</p>
        )}
        {sinSecreto ? (
          <p className="aviso error">Falta la variable APP_SECRET en el servidor: hace falta para guardar la clave cifrada.</p>
        ) : pendiente ? (
          <>
            <p>
              <strong>Paso 2 de 2.</strong> En ARCA ({pendiente.ambiente === 'produccion' ? 'Administración de Certificados Digitales' : 'WSASS'}), creá
              el certificado con el alias <strong>{pendiente.alias}</strong> pegando este pedido. Después pegá acá el certificado que te devuelve.
            </p>
            <textarea readOnly rows={8} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} defaultValue={pendiente.csrPem} />
            <form action={cargarCertificadoAccion} style={{ marginTop: 12 }}>
              <label>
                Certificado devuelto por ARCA
                <textarea name="certificado" rows={8} required placeholder="-----BEGIN CERTIFICATE-----" style={{ fontFamily: 'monospace', fontSize: 12 }} />
              </label>
              <div style={{ marginTop: 12 }}>
                <button type="submit">Guardar certificado</button>
              </div>
            </form>
            <p className="suave" style={{ marginTop: 12 }}>
              Después, en ARCA autorizá el alias a los servicios <strong>wsfe</strong> y <strong>ws_sr_constancia_inscripcion</strong>.
            </p>
          </>
        ) : (
          <details>
            <summary>{arca ? 'Generar un certificado nuevo' : 'Paso 1 de 2: generar el pedido de certificado'}</summary>
            <form action={generarPedidoAccion} style={{ marginTop: 12 }}>
              <div className="grilla">
                <label>
                  Ambiente
                  <select name="ambiente" defaultValue="produccion">
                    <option value="produccion">Producción (facturas reales)</option>
                    <option value="homologacion">Homologación (pruebas)</option>
                  </select>
                </label>
                <label>
                  CUIT representante
                  <input name="cuit" required defaultValue={arca?.cuitRepresentante ?? ''} />
                </label>
                <label>
                  Nombre como figura en ARCA
                  <input name="nombre" required />
                </label>
                <label>
                  Alias
                  <input name="alias" required defaultValue="estudio-monotributo" pattern="[A-Za-z0-9-]+" />
                </label>
              </div>
              <p className="suave">La clave privada se genera y se guarda cifrada en el servidor: no sale de ahí.</p>
              <button type="submit">Generar pedido</button>
            </form>
          </details>
        )}
      </section>

      <section className="tarjeta">
        <h2>Emisión real desde los cobros de Mercado Pago</h2>
        <p className="suave">
          Seguro general del estudio. Mientras esté apagado, el cierre diario de ningún cliente emite facturas: aunque esté en
          &ldquo;activo&rdquo;, solo simula y anota lo que habría facturado. Se enciende cuando el producto esté listo para
          facturar de verdad; una factura emitida solo se anula con una nota de crédito.
        </p>
        <form action={habilitarEmisionRealAccion} className="fila">
          <label>
            <input type="checkbox" name="habilitada" defaultChecked={emisionReal} /> Permitir que el cierre diario emita facturas reales
          </label>
          <button type="submit">Guardar</button>
        </form>
        <p>
          <span className={`etiqueta ${emisionReal ? 'alerta' : 'ok'}`}>{emisionReal ? 'Habilitada' : 'Apagada: no se emite nada'}</span>
        </p>
      </section>

      <section className="tarjeta">
        <h2>Límite para consumidor final sin identificar</h2>
        <p className="suave">
          A partir de este importe hay que identificar al comprador con CUIT, CUIL o DNI. La RG 5700/2025 lo fijó en
          $10.000.000, sin actualización periódica: cambialo solo si sale una norma nueva.
        </p>
        <form action={guardarLimiteAccion} className="fila">
          <input name="limite" type="number" step="0.01" min="1" required defaultValue={limite} />
          <button type="submit">Guardar</button>
        </form>
      </section>

      <section className="tarjeta">
        <h2>Avisos por mail</h2>
        <p className="suave">
          Cuando un cliente llega al 75, 90 o 100% del tope de su categoría, sale un mail a los contadores y al cliente (si
          tiene mail cargado). Se revisa una vez por día, desde las 9. Además, cada lunes los contadores reciben un resumen
          de la cartera.
        </p>
        {enviadorDeMail() ? (
          <form action={probarMailAccion}>
            <button type="submit" className="secundario">
              Mandarme un mail de prueba
            </button>
          </form>
        ) : (
          <p className="aviso error">Sin configurar: no sale ningún aviso. Faltan RESEND_API_KEY y MAIL_REMITENTE en el servidor.</p>
        )}
      </section>

      <section className="tarjeta">
        <h2>Usuarios</h2>
        <table>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Email</th>
              <th>Rol</th>
            </tr>
          </thead>
          <tbody>
            {listaUsuarios.map((u) => (
              <tr key={u.id}>
                <td>{u.nombre}</td>
                <td>{u.email}</td>
                <td>{u.rol}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 style={{ marginTop: 20 }}>Nuevo usuario</h2>
        <form action={crearUsuarioAccion}>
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
                {listaClientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ marginTop: 16 }}>
            <button type="submit">Crear y generar contraseña</button>
          </div>
        </form>
      </section>
    </>
  );
}
