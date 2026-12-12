import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type Ambiente = 'homologacion' | 'produccion';

/** Endpoints de los web services de ARCA (siguen bajo el dominio afip.gov.ar). */
export const ENDPOINTS: Record<Ambiente, { wsaa: string; wsfe: string; padron: string }> = {
  homologacion: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
    padron: 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5',
  },
  produccion: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
    padron: 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5',
  },
};

/** Nombres de servicio que se piden al WSAA. */
export const SERVICIOS = {
  facturacion: 'wsfe',
  padron: 'ws_sr_constancia_inscripcion',
} as const;

export type Servicio = (typeof SERVICIOS)[keyof typeof SERVICIOS];

export interface ConfigArca {
  ambiente: Ambiente;
  /** CUIT dueño del certificado: el que recibe las delegaciones de los clientes. */
  cuitRepresentante: string;
  certificadoPem: string;
  clavePrivadaPem: string;
  /** Dónde se guardan los tickets de acceso del WSAA (valen 12 h). */
  tickets: AlmacenTickets;
}

export interface TicketAcceso {
  token: string;
  sign: string;
  expiracion: string; // ISO
}

/** Guarda los tickets del WSAA: en archivos (scripts) o en la base (app). */
export interface AlmacenTickets {
  leer(clave: ClaveTicket): Promise<TicketAcceso | undefined>;
  guardar(clave: ClaveTicket, ticket: TicketAcceso): Promise<void>;
}

export interface ClaveTicket {
  ambiente: Ambiente;
  servicio: Servicio;
  cuit: string;
}

/** Almacén en archivos JSON dentro de una carpeta (para los scripts). */
export function almacenEnArchivos(carpeta: string): AlmacenTickets {
  const ruta = (c: ClaveTicket) => resolve(carpeta, `${c.ambiente}-${c.servicio}-${c.cuit}.json`);
  return {
    async leer(c) {
      try {
        return JSON.parse(readFileSync(ruta(c), 'utf8')) as TicketAcceso;
      } catch {
        return undefined;
      }
    },
    async guardar(c, t) {
      mkdirSync(carpeta, { recursive: true });
      writeFileSync(ruta(c), JSON.stringify(t), { mode: 0o600 });
    },
  };
}

/**
 * Lee la configuración de variables de entorno.
 * El certificado y la clave pueden venir como contenido (ARCA_CERT_PEM / ARCA_KEY_PEM,
 * para el hosting) o como ruta a archivo (por defecto .secrets/, excluida de git).
 */
export function configDesdeEntorno(
  env: NodeJS.ProcessEnv = process.env,
  tickets?: AlmacenTickets,
): ConfigArca {
  const ambiente = (env.ARCA_AMBIENTE ?? 'homologacion') as Ambiente;
  if (ambiente !== 'homologacion' && ambiente !== 'produccion') {
    throw new Error(`ARCA_AMBIENTE inválido: ${ambiente}`);
  }
  const cuitRepresentante = (env.ARCA_CUIT ?? '').replace(/\D/g, '');
  if (cuitRepresentante.length !== 11) {
    throw new Error('Falta ARCA_CUIT (11 dígitos) en el archivo .env');
  }
  const certPath = env.ARCA_CERT_PATH ?? `.secrets/arca-${ambiente}.crt`;
  const keyPath = env.ARCA_KEY_PATH ?? `.secrets/arca-${ambiente}.key`;
  return {
    ambiente,
    cuitRepresentante,
    certificadoPem: pem(env.ARCA_CERT_PEM) ?? leer(certPath, 'certificado'),
    clavePrivadaPem: pem(env.ARCA_KEY_PEM) ?? leer(keyPath, 'clave privada'),
    tickets: tickets ?? almacenEnArchivos(env.ARCA_TICKETS_DIR ?? '.secrets/tickets'),
  };
}

/** Acepta el PEM con saltos de línea reales o escritos como \n. */
function pem(valor: string | undefined): string | undefined {
  return valor?.trim() ? valor.replace(/\\n/g, '\n') : undefined;
}

function leer(path: string, que: string): string {
  try {
    return readFileSync(resolve(path), 'utf8');
  } catch {
    throw new Error(`No encuentro el ${que} en ${path}`);
  }
}
