import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { usuarios } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import {
  avisarCaidas,
  conectar,
  conexionDe,
  configMp,
  documentoCorresponde,
  firmarEstado,
  leerEstado,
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
