import { Agent, ProxyAgent, fetch, type Dispatcher } from 'undici';

/**
 * Los servidores de ARCA usan parámetros TLS viejos (claves DH chicas) que
 * OpenSSL 3 rechaza por defecto. Bajamos el nivel de seguridad solo para
 * estas conexiones. Si hay proxy HTTPS (HTTPS_PROXY), se usa.
 */
const tlsArca = { ciphers: 'DEFAULT@SECLEVEL=1' };

let dispatcher: Dispatcher | undefined;

function obtenerDispatcher(): Dispatcher {
  if (!dispatcher) {
    const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
    dispatcher = proxy
      ? new ProxyAgent({ uri: proxy, requestTls: tlsArca })
      : new Agent({ connect: tlsArca });
  }
  return dispatcher;
}

export class ErrorHttp extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly cuerpo: string,
  ) {
    super(message);
  }
}

/** Envía un sobre SOAP 1.1 y devuelve el XML de respuesta como texto. */
export async function postSoap(url: string, sobre: string, soapAction = ''): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: `"${soapAction}"`,
    },
    body: sobre,
    dispatcher: obtenerDispatcher(),
    signal: AbortSignal.timeout(60_000),
  });
  const texto = await res.text();
  // Un SOAP Fault viene con HTTP 500: lo devolvemos para que el llamador lo interprete.
  if (!res.ok && !texto.includes('Fault')) {
    throw new ErrorHttp(`HTTP ${res.status} en ${url}`, res.status, texto.slice(0, 2000));
  }
  return texto;
}

/** GET/POST JSON genérico (Mercado Pago). */
export async function pedirJson<T>(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    dispatcher: obtenerDispatcher(),
    signal: AbortSignal.timeout(60_000),
  });
  const texto = await res.text();
  if (!res.ok) {
    throw new ErrorHttp(`HTTP ${res.status} en ${url}`, res.status, texto.slice(0, 2000));
  }
  return (texto ? JSON.parse(texto) : undefined) as T;
}

/** Descarga un archivo como texto (reportes CSV de Mercado Pago). */
export async function descargarTexto(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(url, { headers, dispatcher: obtenerDispatcher(), signal: AbortSignal.timeout(120_000) });
  const texto = await res.text();
  if (!res.ok) throw new ErrorHttp(`HTTP ${res.status} en ${url}`, res.status, texto.slice(0, 2000));
  return texto;
}
