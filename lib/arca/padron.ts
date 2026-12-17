import { ENDPOINTS, SERVICIOS, type ConfigArca } from './config';
import { postSoap } from '../http';
import { obtenerTicket } from './wsaa';
import { cuerpoSoap, esc } from './xml';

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
    /** Mes (AAAAMM) del período del impuesto Monotributo: coincidió con el alta en el primer caso real, falta contrastarlo. */
    alta?: string;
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
/** El período más antiguo del impuesto Monotributo (el de la categoría, si ARCA lo indica); undefined si no hay uno válido. */
export function altaDesdeImpuestos(impuestos: unknown, idImpuestoCategoria?: unknown): string | undefined {
  const lista = (Array.isArray(impuestos) ? impuestos : impuestos ? [impuestos] : []) as any[];
  const del = idImpuestoCategoria === undefined ? lista : lista.filter((i) => String(i.idImpuesto) === String(idImpuestoCategoria));
  const periodos = (del.length ? del : lista).map((i) => String(i.periodo ?? '')).filter((p) => /^\d{4}(0[1-9]|1[0-2])$/.test(p));
  return periodos.sort()[0];
}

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
          alta: altaDesdeImpuestos(mono?.impuesto, cat.idImpuesto),
        }
      : undefined,
    regimenGeneral: Boolean(p.datosRegimenGeneral),
    errores,
    crudo: p,
  };
}

// ---------------------------------------------------------------------------
// Detalle completo de la constancia, para que el contador vea todo lo que trae ARCA.
// ---------------------------------------------------------------------------

export interface FilaConstancia {
  id?: string;
  descripcion: string;
  /** Período tal como lo devuelve ARCA (AAAAMM o AAAAMMDD), si lo trae. */
  periodo?: string;
  estado?: string;
  motivo?: string;
  extra?: string;
}

export interface DetalleConstancia {
  datosGenerales: [string, string][];
  /** Categoría del monotributo y desde cuándo rige. */
  categoria?: FilaConstancia;
  actividadesMonotributo: FilaConstancia[];
  impuestosMonotributo: FilaConstancia[];
  componenteDeSociedad: boolean;
  actividadesRegimenGeneral: FilaConstancia[];
  impuestosRegimenGeneral: FilaConstancia[];
  regimenes: FilaConstancia[];
  caracterizaciones: FilaConstancia[];
  /** Fechas que podrían ser el alta en el monotributo. Hipótesis: hay que contrastarlas con un caso conocido. */
  candidatasDeAlta: { fuente: string; periodo: string }[];
}

const aLista = (x: unknown): any[] => (x === undefined || x === null || x === '' ? [] : Array.isArray(x) ? x : [x]);
const texto = (x: unknown): string | undefined => (x === undefined || x === null || x === '' ? undefined : String(x));

/** "202403" → "03/2024"; "20240315" → "15/03/2024"; otra cosa, tal cual. */
export function periodoLegible(p: string | undefined): string {
  if (!p) return '-';
  if (/^\d{6}$/.test(p)) return `${p.slice(4)}/${p.slice(0, 4)}`;
  if (/^\d{8}$/.test(p)) return `${p.slice(6)}/${p.slice(4, 6)}/${p.slice(0, 4)}`;
  return p;
}

const filaDeActividad = (a: any): FilaConstancia => ({
  id: texto(a.idActividad),
  descripcion: texto(a.descripcionActividad) ?? '',
  periodo: texto(a.periodo),
  extra: [a.nomenclador !== undefined && `nomenclador ${a.nomenclador}`, a.orden !== undefined && `orden ${a.orden}`]
    .filter(Boolean)
    .join(', ') || undefined,
});

const filaDeImpuesto = (i: any): FilaConstancia => ({
  id: texto(i.idImpuesto),
  descripcion: texto(i.descripcionImpuesto) ?? '',
  periodo: texto(i.periodo),
  estado: texto(i.estadoImpuesto),
  motivo: texto(i.motivo),
});

/** Ordena la respuesta cruda del padrón (getPersona_v2) en tablas legibles. No inventa nada: solo reordena. */
export function detalleConstancia(p: any): DetalleConstancia {
  const g = p?.datosGenerales ?? {};
  const dom = g.domicilioFiscal;
  const dep = g.dependencia;
  const mono = p?.datosMonotributo;
  const rg = p?.datosRegimenGeneral;
  const cat = mono?.categoriaMonotributo;

  const datosGenerales = (
    [
      ['CUIT', g.idPersona],
      ['Tipo de clave', g.tipoClave],
      ['Tipo de persona', g.tipoPersona],
      ['Estado de la clave', g.estadoClave],
      ['Es sucesión', g.esSucesion],
      ['Mes de cierre', g.mesCierre],
      ['Fecha de contrato social', g.fechaContratoSocial],
      ['Fecha de fallecimiento', g.fechaFallecimiento],
      ['Domicilio fiscal', dom && [dom.direccion, dom.localidad, dom.descripcionProvincia, dom.codPostal].filter(Boolean).join(', ')],
      ['Dependencia', dep && [dep.descripcionDependencia, dep.direccion].filter(Boolean).join(', ')],
      ['Consulta hecha', p?.metadata?.fechaHora],
    ] as [string, unknown][]
  )
    .filter(([, v]) => texto(v) !== undefined)
    .map(([k, v]) => [k, String(v)] as [string, string]);

  const impuestosMonotributo = aLista(mono?.impuesto).map(filaDeImpuesto);
  const actividadesMonotributo = [...aLista(mono?.actividadMonotributista), ...aLista(mono?.actividad)].map(filaDeActividad);

  const candidatasDeAlta: DetalleConstancia['candidatasDeAlta'] = [];
  for (const i of impuestosMonotributo) {
    if (i.periodo) candidatasDeAlta.push({ fuente: `Período del impuesto «${i.descripcion}»${i.estado ? ` (estado ${i.estado})` : ''}`, periodo: i.periodo });
  }
  for (const a of actividadesMonotributo) {
    if (a.periodo) candidatasDeAlta.push({ fuente: `Período de la actividad «${a.descripcion}»`, periodo: a.periodo });
  }
  for (const c of aLista(p?.datosGenerales?.caracterizacion)) {
    if (c.periodo) candidatasDeAlta.push({ fuente: `Período de la caracterización «${c.descripcionCaracterizacion ?? ''}»`, periodo: String(c.periodo) });
  }

  return {
    datosGenerales,
    categoria: cat
      ? { id: texto(cat.idCategoria), descripcion: texto(cat.descripcionCategoria) ?? '', periodo: texto(cat.periodo) }
      : undefined,
    actividadesMonotributo,
    impuestosMonotributo,
    componenteDeSociedad: Boolean(mono?.componenteDeSociedad),
    actividadesRegimenGeneral: aLista(rg?.actividad).map(filaDeActividad),
    impuestosRegimenGeneral: aLista(rg?.impuesto).map(filaDeImpuesto),
    regimenes: aLista(rg?.regimen).map((r) => ({
      id: texto(r.idRegimen),
      descripcion: texto(r.descripcionRegimen) ?? '',
      periodo: texto(r.periodo),
      extra: texto(r.tipoRegimen),
    })),
    caracterizaciones: aLista(g.caracterizacion).map((c) => ({
      id: texto(c.idCaracterizacion),
      descripcion: texto(c.descripcionCaracterizacion) ?? '',
      periodo: texto(c.periodo),
      extra: c.fechaSolicitud !== undefined ? `solicitada ${periodoLegible(String(c.fechaSolicitud))}` : undefined,
    })),
    candidatasDeAlta,
  };
}
