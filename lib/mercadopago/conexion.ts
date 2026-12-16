/**
 * Conexión de la cuenta de Mercado Pago de cada cliente (OAuth). El cliente autoriza en Mercado
 * Pago y los permisos se guardan cifrados. Ver docs/mercadopago.md.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, conexionesMp, configuracion, usuarios, type ConexionMp } from '../db/schema';
import { cifrar, descifrar, ErrorDeCifrado } from '../arca/certificado';
import { fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { pedirJson, ErrorHttp } from '../http';
import type { EnviarMail } from '../mail';

const AUTORIZACION = 'https://auth.mercadopago.com/authorization';
const API = 'https://api.mercadopago.com';
export const RUTA_RETORNO = '/api/mercadopago/callback';
export const DIAS_DEL_ENLACE = 7;
/** El permiso dura 180 días: se renueva con un mes de margen. */
const DIAS_ANTES_DE_RENOVAR = 30;
const DIA_MS = 86_400_000;

export interface ConfigMp {
  clientId: string;
  clientSecret: string;
  /** Clave para firmar los enlaces y cifrar los permisos. */
  secreto: string;
  /** Dirección pública de la app, sin barra final. */
  urlApp: string;
}

/** null si falta configurar: en ese caso no se ofrece conectar. */
export function configMp(env: NodeJS.ProcessEnv = process.env): ConfigMp | null {
  const clientId = env.MP_CLIENT_ID?.trim();
  const clientSecret = env.MP_CLIENT_SECRET?.trim();
  const secreto = env.APP_SECRET;
  const urlApp = (env.APP_URL || env.RENDER_EXTERNAL_URL)?.trim().replace(/\/+$/, '');
  if (!clientId || !clientSecret || !secreto || !urlApp) return null;
  return { clientId, clientSecret, secreto, urlApp };
}

/** Lo que se le pide a Mercado Pago (permite simularlo en los tests). */
export type PedirMp = <T>(url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => Promise<T>;

// --- Enlace firmado: identifica al cliente sin que tenga que iniciar sesión en la app ---

const firma = (datos: string, secreto: string) => createHmac('sha256', secreto).update(`mp.${datos}`).digest('base64url');

export function firmarEstado(clienteId: number, secreto: string, ahora = new Date()): string {
  const datos = `${clienteId}.${ahora.getTime() + DIAS_DEL_ENLACE * DIA_MS}`;
  return `${datos}.${firma(datos, secreto)}`;
}

/** El cliente del enlace; null si está vencido o no lo firmó la app. */
export function leerEstado(estado: string, secreto: string, ahora = new Date()): number | null {
  const [id, vence, recibida] = estado.split('.');
  if (!id || !vence || !recibida) return null;
  const esperada = Buffer.from(firma(`${id}.${vence}`, secreto));
  const otra = Buffer.from(recibida);
  if (esperada.length !== otra.length || !timingSafeEqual(esperada, otra)) return null;
  return Number(vence) > ahora.getTime() ? Number(id) : null;
}

// --- Autorización atada al navegador: el enlace de 7 días solo lleva a iniciar; lo que viaja a Mercado Pago es otro `state`,
// de corta vida, con un código al azar que además queda en una cookie de ese navegador. Sin esa cookie, la vuelta no conecta nada.

export const MINUTOS_DE_LA_AUTORIZACION = 30;
export const COOKIE_AUTORIZACION = 'mp_oauth';

const firmaOAuth = (datos: string, secreto: string) => createHmac('sha256', secreto).update(`mp-oauth.${datos}`).digest('base64url');

export function firmarSesionOAuth(clienteId: number, nonce: string, secreto: string, ahora = new Date()): string {
  const datos = `${clienteId}.${ahora.getTime() + MINUTOS_DE_LA_AUTORIZACION * 60_000}.${nonce}`;
  return `${datos}.${firmaOAuth(datos, secreto)}`;
}

export function leerSesionOAuth(estado: string, secreto: string, ahora = new Date()): { clienteId: number; nonce: string } | null {
  const [id, vence, nonce, recibida] = estado.split('.');
  if (!id || !vence || !nonce || !recibida) return null;
  const esperada = Buffer.from(firmaOAuth(`${id}.${vence}.${nonce}`, secreto));
  const otra = Buffer.from(recibida);
  if (esperada.length !== otra.length || !timingSafeEqual(esperada, otra)) return null;
  return Number(vence) > ahora.getTime() ? { clienteId: Number(id), nonce } : null;
}

/** Del enlace del cliente a la dirección de autorización de Mercado Pago, más el código que tiene que quedar en su navegador. */
export async function iniciarConexion(db: Db, config: ConfigMp, enlace: string, ahora = new Date()): Promise<{ url: string; nonce: string }> {
  const clienteId = leerEstado(enlace, config.secreto, ahora);
  if (clienteId === null) throw new Error('El enlace venció. Pedí uno nuevo al estudio.');
  if ((await conexionDe(db, clienteId))?.estado === 'ok') throw new Error(YA_CONECTADA);
  const nonce = randomBytes(16).toString('base64url');
  return { url: urlDeAutorizacion(config, firmarSesionOAuth(clienteId, nonce, config.secreto, ahora)), nonce };
}

const YA_CONECTADA = 'Esa cuenta ya está conectada. Para conectar otra, el estudio tiene que desconectar la actual primero.';

/** La vuelta de Mercado Pago: solo conecta si el navegador es el mismo que inició la autorización. */
export async function completarConexion(
  db: Db,
  config: ConfigMp,
  { estado, codigo, nonceDelNavegador }: { estado: string; codigo: string; nonceDelNavegador: string | undefined },
  pedir: PedirMp = pedirJson,
  ahora = new Date(),
): Promise<{ clienteId: number }> {
  const sesion = leerSesionOAuth(estado, config.secreto, ahora);
  if (!sesion) throw new Error('La autorización venció. Volvé a abrir el enlace del estudio.');
  const esperado = Buffer.from(sesion.nonce);
  const recibido = Buffer.from(nonceDelNavegador ?? '');
  if (esperado.length !== recibido.length || !timingSafeEqual(esperado, recibido)) {
    throw new Error('Tenés que autorizar desde el mismo navegador donde abriste el enlace. Volvé a abrirlo.');
  }
  await conectar(db, config, { clienteId: sesion.clienteId, codigo }, pedir, ahora);
  return { clienteId: sesion.clienteId };
}

export function urlDeAutorizacion(config: ConfigMp, estado: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    platform_id: 'mp',
    state: estado,
    redirect_uri: config.urlApp + RUTA_RETORNO,
  });
  return `${AUTORIZACION}?${params}`;
}

// --- Conectar ---

interface RespuestaToken {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  user_id: number | string;
}

interface Cuenta {
  id: number;
  nickname?: string;
  identification?: { type?: string; number?: string };
}

/** La cuenta tiene que estar a nombre del cliente: su CUIT o el DNI que lleva adentro. */
export function documentoCorresponde(documento: string | undefined, cuit: string): boolean | null {
  const numero = documento?.replace(/\D/g, '');
  if (!numero) return null;
  return numero === cuit || Number(numero) === Number(cuit.slice(2, 10));
}

export async function conectar(
  db: Db,
  config: ConfigMp,
  { clienteId, codigo }: { clienteId: number; codigo: string },
  pedir: PedirMp = pedirJson,
  ahora = new Date(),
): Promise<ConexionMp> {
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  // Una conexión viva no se pisa con otra cuenta: primero se desconecta.
  if ((await conexionDe(db, clienteId))?.estado === 'ok') throw new Error(YA_CONECTADA);
  const t = await pedir<RespuestaToken>(`${API}/oauth/token`, {
    method: 'POST',
    body: {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code: codigo,
      redirect_uri: config.urlApp + RUTA_RETORNO,
    },
  });
  if (!t.refresh_token) {
    throw new Error('Mercado Pago no entregó el permiso para renovar el acceso: falta "offline_access" en la aplicación');
  }
  const cuenta = await pedir<Cuenta>(`${API}/users/me`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  const documento = cuenta.identification?.number;
  if (documentoCorresponde(documento, cliente.cuit) === false) {
    throw new Error(
      `Esa cuenta de Mercado Pago está a nombre de otro documento. Cerrá sesión en Mercado Pago y entrá con la cuenta de ${cliente.nombre}.`,
    );
  }

  const valores = {
    mpUserId: String(t.user_id),
    nickname: cuenta.nickname ?? null,
    documentoVerificado: Boolean(documento),
    // Si Mercado Pago no informó el documento, la cuenta queda sin confirmar hasta que el contador la confirme.
    cuentaConfirmada: documento ? ahora : null,
    tokenCifrado: cifrar(t.access_token, config.secreto),
    refreshCifrado: cifrar(t.refresh_token, config.secreto),
    vence: new Date(ahora.getTime() + t.expires_in * 1000),
    estado: 'ok' as const,
    detalle: null,
    avisado: null,
    conectado: ahora,
  };
  const [fila] = await db
    .insert(conexionesMp)
    .values({ clienteId, ...valores })
    .onConflictDoUpdate({ target: conexionesMp.clienteId, set: valores })
    .returning();
  await registrar(db, { accion: 'mp.conectado', entidad: 'cliente', entidadId: clienteId, detalle: { mpUserId: valores.mpUserId } });
  return fila!;
}

export async function conexionDe(db: Db, clienteId: number): Promise<ConexionMp | null> {
  const [fila] = await db.select().from(conexionesMp).where(eq(conexionesMp.clienteId, clienteId));
  return fila ?? null;
}

/** La cuenta conectada es del cliente: Mercado Pago informó su documento, o el contador lo confirmó. */
export const cuentaVerificada = (c: Pick<ConexionMp, 'documentoVerificado' | 'cuentaConfirmada'>) => c.documentoVerificado || c.cuentaConfirmada !== null;

/** El contador confirma que la cuenta de Mercado Pago conectada es del cliente (cuando Mercado Pago no informó el documento). */
export async function confirmarCuenta(db: Db, clienteId: number, usuarioId: number | null) {
  const [fila] = await db.update(conexionesMp).set({ cuentaConfirmada: new Date() }).where(eq(conexionesMp.clienteId, clienteId)).returning();
  if (!fila) throw new Error('El cliente no tiene Mercado Pago conectado');
  await registrar(db, { usuarioId, accion: 'mp.cuenta_confirmada', entidad: 'cliente', entidadId: clienteId, detalle: { mpUserId: fila.mpUserId } });
}

export async function desconectar(db: Db, clienteId: number, usuarioId: number | null) {
  await db.delete(conexionesMp).where(eq(conexionesMp.clienteId, clienteId));
  await registrar(db, { usuarioId, accion: 'mp.desconectado', entidad: 'cliente', entidadId: clienteId });
}

export const tokenDe = (c: ConexionMp, config: ConfigMp) => descifrar(c.tokenCifrado, config.secreto);

// --- Mantener el permiso vivo ---

/** Un 4xx (salvo límite de pedidos) es una negativa; lo demás puede ser una falla pasajera. */
const esNegativa = (e: unknown) => e instanceof ErrorHttp && e.status >= 400 && e.status < 500 && e.status !== 429;

async function renovar(db: Db, config: ConfigMp, c: ConexionMp, pedir: PedirMp, ahora: Date) {
  const t = await pedir<RespuestaToken>(`${API}/oauth/token`, {
    method: 'POST',
    body: {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: descifrar(c.refreshCifrado, config.secreto),
    },
  });
  // El permiso de renovación también cambia en cada renovación: hay que guardar el nuevo.
  await db
    .update(conexionesMp)
    .set({
      tokenCifrado: cifrar(t.access_token, config.secreto),
      refreshCifrado: t.refresh_token ? cifrar(t.refresh_token, config.secreto) : c.refreshCifrado,
      vence: new Date(ahora.getTime() + t.expires_in * 1000),
    })
    .where(eq(conexionesMp.clienteId, c.clienteId));
}

/**
 * Comprueba que cada permiso siga sirviendo y renueva los que están por vencer.
 * Así se detecta también cuando el cliente lo quita desde Mercado Pago.
 */
export async function revisarConexiones(db: Db, config: ConfigMp, pedir: PedirMp = pedirJson, ahora = new Date()) {
  const resultado = { revisadas: 0, renovadas: 0, caidas: 0, sinRespuesta: 0 };
  for (const c of await db.select().from(conexionesMp).where(eq(conexionesMp.estado, 'ok'))) {
    resultado.revisadas++;
    try {
      let hayQueRenovar = c.vence.getTime() - ahora.getTime() < DIAS_ANTES_DE_RENOVAR * DIA_MS;
      if (!hayQueRenovar) {
        try {
          await pedir(`${API}/users/me`, { headers: { Authorization: `Bearer ${tokenDe(c, config)}` } });
        } catch (e) {
          if (!esNegativa(e)) throw e;
          hayQueRenovar = true;
        }
      }
      if (hayQueRenovar) {
        await renovar(db, config, c, pedir, ahora);
        resultado.renovadas++;
      }
    } catch (e) {
      // Si falta o cambió APP_SECRET no se puede leer el permiso, pero eso no quiere decir que Mercado Pago lo haya quitado:
      // no se lo marca como caído (el cliente tendría que reconectar sin necesidad).
      if (e instanceof ErrorDeCifrado) {
        resultado.sinRespuesta++;
        console.error(`No se pudo leer el permiso de Mercado Pago del cliente ${c.clienteId}: ${e.message}`);
        continue;
      }
      if (!esNegativa(e) && c.vence > ahora) {
        resultado.sinRespuesta++;
        continue;
      }
      resultado.caidas++;
      await db
        .update(conexionesMp)
        .set({ estado: 'caida', detalle: 'Mercado Pago ya no acepta el permiso: hay que volver a conectar la cuenta.' })
        .where(eq(conexionesMp.clienteId, c.clienteId));
      await registrar(db, { accion: 'mp.caida', entidad: 'cliente', entidadId: c.clienteId, detalle: { error: (e as Error).message } });
    }
  }
  return resultado;
}

/** Avisa una vez, al contador y al cliente, cada permiso que se cayó. */
export async function avisarCaidas(db: Db, config: ConfigMp, enviar: EnviarMail, ahora = new Date()) {
  const caidas = await db
    .select({ cliente: clientes })
    .from(conexionesMp)
    .innerJoin(clientes, eq(clientes.id, conexionesMp.clienteId))
    .where(and(eq(conexionesMp.estado, 'caida'), isNull(conexionesMp.avisado)));
  if (!caidas.length) return 0;
  const contadores = (
    await db.select({ email: usuarios.email }).from(usuarios).where(and(eq(usuarios.rol, 'contador'), eq(usuarios.activo, true)))
  ).map((u) => u.email);
  let avisadas = 0;
  for (const { cliente } of caidas) {
    const enlace = `${config.urlApp}/mp/conectar?t=${firmarEstado(cliente.id, config.secreto, ahora)}`;
    try {
      for (const para of contadores) {
        await enviar({
          para,
          asunto: `${cliente.nombre}: se cayó la conexión con Mercado Pago`,
          texto: `Mercado Pago ya no acepta el permiso de ${cliente.nombre}.\n\nEnlace para que vuelva a conectar (vale ${DIAS_DEL_ENLACE} días):\n${enlace}`,
        });
      }
      if (cliente.email && !contadores.includes(cliente.email)) {
        await enviar({
          para: cliente.email,
          asunto: 'Volvé a conectar tu Mercado Pago',
          texto: `Hola:\n\nSe cortó la conexión entre el estudio y tu cuenta de Mercado Pago. Para reconectarla, entrá a este enlace (vale ${DIAS_DEL_ENLACE} días):\n${enlace}`,
          responderA: contadores,
        });
      }
    } catch (e) {
      console.error(`No se pudo avisar la caída de Mercado Pago del cliente ${cliente.id}: ${(e as Error).message}`);
      continue;
    }
    await db.update(conexionesMp).set({ avisado: ahora }).where(eq(conexionesMp.clienteId, cliente.id));
    avisadas++;
  }
  return avisadas;
}

const CLAVE_ULTIMA_REVISION = 'mp.ultimo_dia';

/** Lo llama el cron; revisa los permisos una sola vez por día. */
export async function mantenimientoMp(db: Db, config: ConfigMp, enviar: EnviarMail | null, ahora = new Date(), pedir: PedirMp = pedirJson) {
  const hoy = fechaArca(ahora);
  const [ultimo] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_ULTIMA_REVISION));
  let revision = null;
  if (String(ultimo?.valor) !== hoy) {
    revision = await revisarConexiones(db, config, pedir, ahora);
    await db
      .insert(configuracion)
      .values({ clave: CLAVE_ULTIMA_REVISION, valor: hoy })
      .onConflictDoUpdate({ target: configuracion.clave, set: { valor: hoy, actualizado: new Date() } });
  }
  return { revision, avisadas: enviar ? await avisarCaidas(db, config, enviar, ahora) : 0 };
}
