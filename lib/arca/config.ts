import { readFileSync } from 'node:fs';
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
  /** Carpeta donde se guardan los tickets de acceso del WSAA (valen 12 h). */
  carpetaTickets: string;
}

/**
 * Lee la configuración de variables de entorno.
 * Por defecto busca el certificado y la clave en .secrets/ (excluida de git).
 */
export function configDesdeEntorno(env: NodeJS.ProcessEnv = process.env): ConfigArca {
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
    certificadoPem: leer(certPath, 'certificado'),
    clavePrivadaPem: leer(keyPath, 'clave privada'),
    carpetaTickets: env.ARCA_TICKETS_DIR ?? '.secrets/tickets',
  };
}

function leer(path: string, que: string): string {
  try {
    return readFileSync(resolve(path), 'utf8');
  } catch {
    throw new Error(`No encuentro el ${que} en ${path}`);
  }
}
