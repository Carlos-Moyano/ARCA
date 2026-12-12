import { ENDPOINTS, SERVICIOS, type ConfigArca } from './config.js';
import { postSoap } from '../http.js';
import { obtenerTicket } from './wsaa.js';
import { cuerpoSoap, esc } from './xml.js';

export interface DatosContribuyente {
  cuit: string;
  nombre: string;
  tipoPersona: string;
  estadoClave: string;
  domicilioFiscal?: string;
  monotributo?: {
    categoria: string;
    descripcion: string;
    periodo: string;
    actividad?: string;
  };
  regimenGeneral: boolean;
  errores: string[];
  /** Respuesta completa, para explorar en la Fase 0. */
  crudo: unknown;
}

/**
 * Consulta la constancia de inscripción de cualquier CUIT (web service ws_sr_constancia_inscripcion).
 * No requiere delegación del consultado: usa el certificado del representante.
 */
export async function consultarPadron(config: ConfigArca, cuit: string): Promise<DatosContribuyente> {
  const ticket = await obtenerTicket(config, SERVICIOS.padron);
  const sobre =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:a5="http://a5.soap.ws.server.puc.sr/">' +
    '<soapenv:Header/><soapenv:Body><a5:getPersona_v2>' +
    `<token>${ticket.token}</token><sign>${ticket.sign}</sign>` +
    `<cuitRepresentada>${config.cuitRepresentante}</cuitRepresentada>` +
    `<idPersona>${esc(cuit.replace(/\D/g, ''))}</idPersona>` +
    '</a5:getPersona_v2></soapenv:Body></soapenv:Envelope>';
  const xml = await postSoap(ENDPOINTS[config.ambiente].padron, sobre);
  const p = cuerpoSoap(xml).getPersona_v2Response.personaReturn;

  const g = p.datosGenerales ?? {};
  const mono = p.datosMonotributo;
  const cat = mono?.categoriaMonotributo;
  const act = mono?.actividadMonotributista;
  const dom = g.domicilioFiscal;
  const errores = [p.errorConstancia?.error, p.errorMonotributo?.error, p.errorRegimenGeneral?.error]
    .flat()
    .filter(Boolean)
    .map(String);

  return {
    cuit: String(g.idPersona ?? cuit),
    nombre: g.razonSocial ? String(g.razonSocial) : [g.apellido, g.nombre].filter(Boolean).join(', '),
    tipoPersona: String(g.tipoPersona ?? ''),
    estadoClave: String(g.estadoClave ?? ''),
    domicilioFiscal: dom
      ? [dom.direccion, dom.localidad, dom.descripcionProvincia].filter(Boolean).join(', ')
      : undefined,
    monotributo: cat
      ? {
          categoria: String(cat.descripcionCategoria ?? '').trim().split(' ')[0] ?? '',
          descripcion: String(cat.descripcionCategoria ?? ''),
          periodo: String(cat.periodo ?? ''),
          actividad: act ? String(act.descripcionActividad ?? '') : undefined,
        }
      : undefined,
    regimenGeneral: Boolean(p.datosRegimenGeneral),
    errores,
    crudo: p,
  };
}
