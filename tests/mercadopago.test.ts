import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { conexionesMp, usuarios } from '../lib/db/schema';
import { eq } from 'drizzle-orm';
import { crearCliente } from '../lib/clientes';
import {
  avisarCaidas,
  completarConexion,
  conectar,
  conexionDe,
  configMp,
  confirmarCuenta,
  cuentaVerificada,
  documentoCorresponde,
  firmarEstado,
  firmarSesionOAuth,
  iniciarConexion,
  leerEstado,
  leerSesionOAuth,
  revisarConexiones,
  tokenDe,
  urlDeAutorizacion,
  type PedirMp,
} from '../lib/mercadopago/conexion';
import { agruparMovimientos } from '../lib/mercadopago/exploracion';
import { ErrorHttp } from '../lib/http';
import type { Mail } from '../lib/mail';

const config = configMp({
  MP_CLIENT_ID: '123',
  MP_CLIENT_SECRET: 'secreto-de-prueba',
  APP_SECRET: 'clave-de-la-app-para-pruebas',
  APP_URL: 'https://app.example.test/',
} as unknown as NodeJS.ProcessEnv)!;

const DIA = 86_400_000;

/** Mercado Pago simulado. */
function mercadoPago(opciones: { documento?: string; rechaza?: boolean; caido?: boolean } = {}) {
  let version = 0;
  const pedidos: { url: string; body?: any }[] = [];
  const pedir = (async (url: string, init?: { body?: unknown }) => {
    pedidos.push({ url, body: init?.body });
    if (opciones.caido) throw new ErrorHttp('HTTP 500', 500, '');
    if (opciones.rechaza) throw new ErrorHttp('HTTP 401', 401, '');
    if (url.endsWith('/oauth/token')) {
      version++;
      return { access_token: `token-${version}`, refresh_token: `refresh-${version}`, expires_in: 180 * 86400, user_id: 555 };
    }
    return { id: 555, nickname: 'CUENTA', identification: opciones.documento ? { number: opciones.documento } : undefined };
  }) as PedirMp;
  return { pedir, pedidos };
}

let db: Db;
let clienteId: number;

beforeEach(async () => {
  db = await crear('memory://');
  const c = await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba', email: 'cliente@example.test' }, null);
  clienteId = c.id;
});

describe('enlace firmado', () => {
  it('identifica al cliente y vence a los 7 días', () => {
    const ahora = new Date();
    const estado = firmarEstado(7, config.secreto, ahora);
    expect(leerEstado(estado, config.secreto, ahora)).toBe(7);
    expect(leerEstado(estado, config.secreto, new Date(ahora.getTime() + 8 * DIA))).toBeNull();
    expect(leerEstado(estado.replace(/^7\./, '8.'), config.secreto, ahora)).toBeNull();
    expect(leerEstado(estado, 'otra-clave-de-la-app', ahora)).toBeNull();
    const url = new URL(urlDeAutorizacion(config, estado));
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.test/api/mercadopago/callback');
    expect(url.searchParams.get('state')).toBe(estado);
  });

  it('sin las variables no se ofrece conectar', () => {
    expect(configMp({} as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('conectar', () => {
  it('guarda los permisos cifrados', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '39861670' }).pedir);
    const c = (await conexionDe(db, clienteId))!;
    expect(c).toMatchObject({ estado: 'ok', mpUserId: '555', documentoVerificado: true });
    expect(c.tokenCifrado).not.toContain('token-1');
    expect(tokenDe(c, config)).toBe('token-1');
  });

  it('rechaza la cuenta de otra persona', async () => {
    expect(documentoCorresponde('20-39861670-8', '20398616708')).toBe(true);
    expect(documentoCorresponde(undefined, '20398616708')).toBeNull();
    await expect(conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '30111222' }).pedir)).rejects.toThrow(
      /otro documento/,
    );
    expect(await conexionDe(db, clienteId)).toBeNull();
  });
});

describe('mantener el permiso', () => {
  beforeEach(async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago().pedir);
  });

  it('renueva un mes antes de que venza y guarda el nuevo', async () => {
    const mp = mercadoPago();
    expect(await revisarConexiones(db, config, mp.pedir)).toMatchObject({ revisadas: 1, renovadas: 0 });
    const r = await revisarConexiones(db, config, mp.pedir, new Date(Date.now() + 160 * DIA));
    expect(r.renovadas).toBe(1);
    expect(mp.pedidos.at(-1)!.body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
  });

  it('una falla pasajera no la da por caída', async () => {
    expect(await revisarConexiones(db, config, mercadoPago({ caido: true }).pedir)).toMatchObject({ sinRespuesta: 1, caidas: 0 });
    expect((await conexionDe(db, clienteId))!.estado).toBe('ok');
  });

  it('si Mercado Pago la rechaza, avisa una sola vez', async () => {
    await db.insert(usuarios).values({ email: 'contador@example.test', nombre: 'Contador', rol: 'contador', hashClave: 'x' });
    expect(await revisarConexiones(db, config, mercadoPago({ rechaza: true }).pedir)).toMatchObject({ caidas: 1 });
    const mails: Mail[] = [];
    const enviar = async (m: Mail) => void mails.push(m);
    expect(await avisarCaidas(db, config, enviar)).toBe(1);
    expect(await avisarCaidas(db, config, enviar)).toBe(0);
    expect(mails.map((m) => m.para)).toEqual(['contador@example.test', 'cliente@example.test']);
    expect(mails[1]!.texto).toContain('https://app.example.test/mp/conectar?t=');
  });
});

describe('exploración de movimientos', () => {
  it('agrupa por tipo y dirección', () => {
    const venta = { collector_id: 555, payer: { id: '9' }, status: 'approved', operation_type: 'regular_payment', transaction_amount: 100 };
    const interno = { collector_id: 555, payer: { id: '555' }, status: 'approved', operation_type: 'partition_transfer', transaction_amount: 50 };
    const g = agruparMovimientos([venta, venta, interno], 555);
    expect(g.map((x) => [x.direccion, x.cantidad, x.total])).toEqual([
      ['entrante', 2, 200],
      ['interno', 1, 50],
    ]);
  });
});

describe('autorización atada al navegador', () => {
  const enlace = () => firmarEstado(clienteId, config.secreto);

  it('el enlace de 7 días solo sirve para iniciar: lo que viaja a Mercado Pago es otro código, de corta vida', async () => {
    const { url, nonce } = await iniciarConexion(db, config, enlace());
    const estado = new URL(url).searchParams.get('state')!;
    expect(estado).not.toBe(enlace());
    expect(leerSesionOAuth(estado, config.secreto)).toEqual({ clienteId, nonce });
    // Ninguno de los dos códigos vale como el otro.
    expect(leerSesionOAuth(enlace(), config.secreto)).toBeNull();
    expect(leerEstado(estado, config.secreto)).toBeNull();
    // Vive 30 minutos.
    expect(leerSesionOAuth(estado, config.secreto, new Date(Date.now() + 31 * 60_000))).toBeNull();
    expect(leerSesionOAuth(estado.replace(/^\d+\./, '99.'), config.secreto)).toBeNull();
  });

  it('solo conecta si el navegador de la vuelta es el que inició', async () => {
    const { url, nonce } = await iniciarConexion(db, config, enlace());
    const estado = new URL(url).searchParams.get('state')!;
    const mp = mercadoPago({ documento: '39861670' });
    const vuelta = (nonceDelNavegador: string | undefined, e = estado) =>
      completarConexion(db, config, { estado: e, codigo: 'abc', nonceDelNavegador }, mp.pedir);

    // Alguien que recibió el enlace de otro: no tiene la cookie.
    await expect(vuelta(undefined)).rejects.toThrow('mismo navegador');
    await expect(vuelta('otro-codigo-cualquiera')).rejects.toThrow('mismo navegador');
    await expect(vuelta(nonce, 'basura')).rejects.toThrow('venció');
    expect(await conexionDe(db, clienteId)).toBeNull();
    expect(mp.pedidos).toEqual([]); // ni siquiera se le pidió nada a Mercado Pago

    await expect(vuelta(nonce)).resolves.toEqual({ clienteId });
    expect(await conexionDe(db, clienteId)).toMatchObject({ estado: 'ok' });
  });

  it('una cuenta ya conectada no se pisa: ni se inicia otra autorización ni se acepta la vuelta', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '39861670' }).pedir);
    await expect(iniciarConexion(db, config, enlace())).rejects.toThrow('ya está conectada');
    const estado = firmarSesionOAuth(clienteId, 'n', config.secreto);
    await expect(completarConexion(db, config, { estado, codigo: 'x', nonceDelNavegador: 'n' }, mercadoPago().pedir)).rejects.toThrow('ya está conectada');
    expect(tokenDe((await conexionDe(db, clienteId))!, config)).toBe('token-1');
  });

  it('una conexión caída sí se puede volver a conectar', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '39861670' }).pedir);
    await db.update(conexionesMp).set({ estado: 'caida' });
    await expect(iniciarConexion(db, config, enlace())).resolves.toBeTruthy();
    await conectar(db, config, { clienteId, codigo: 'def' }, mercadoPago({ documento: '39861670' }).pedir);
    expect((await conexionDe(db, clienteId))!.estado).toBe('ok');
  });
});

describe('cuenta confirmada', () => {
  it('con documento informado queda verificada sola; sin documento hace falta que el contador la confirme', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '39861670' }).pedir);
    expect(cuentaVerificada((await conexionDe(db, clienteId))!)).toBe(true);

    await db.delete(conexionesMp).where(eq(conexionesMp.clienteId, clienteId));
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago().pedir);
    expect(cuentaVerificada((await conexionDe(db, clienteId))!)).toBe(false);
    await confirmarCuenta(db, clienteId, null);
    expect(cuentaVerificada((await conexionDe(db, clienteId))!)).toBe(true);
  });

  it('reconectar otra cuenta sin documento vuelve a pedir la confirmación', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago().pedir);
    await confirmarCuenta(db, clienteId, null);
    await db.delete(conexionesMp).where(eq(conexionesMp.clienteId, clienteId));
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago().pedir);
    expect(cuentaVerificada((await conexionDe(db, clienteId))!)).toBe(false);
  });

  it('confirmar sin conexión falla', async () => {
    await expect(confirmarCuenta(db, clienteId, null)).rejects.toThrow('no tiene Mercado Pago');
  });
});

describe('cambió o falta APP_SECRET', () => {
  it('no se da por caída una conexión que no se puede leer, ni aunque haya vencido', async () => {
    await conectar(db, config, { clienteId, codigo: 'abc' }, mercadoPago({ documento: '39861670' }).pedir);
    const otra = { ...config, secreto: 'otra-clave-de-la-app-distinta' };
    const r = await revisarConexiones(db, otra, mercadoPago().pedir, new Date(Date.now() + 200 * DIA));
    expect(r).toMatchObject({ revisadas: 1, caidas: 0, sinRespuesta: 1 });
    expect((await conexionDe(db, clienteId))!.estado).toBe('ok');
  });
});
