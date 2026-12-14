import { ENDPOINTS, SERVICIOS, type ConfigArca } from './config';
import { postSoap } from '../http';
import { obtenerTicket } from './wsaa';
import { cuerpoSoap, ErrorArca, esc, mensajes, type MensajeArca } from './xml';

const NS = 'http://ar.gov.afip.dif.FEV1/';

/** Tipos de comprobante clase C (monotributo). */
export const TIPO_CBTE = { facturaC: 11, notaDebitoC: 12, notaCreditoC: 13 } as const;

/** Tipos de documento del receptor. */
export const TIPO_DOC = { cuit: 80, cuil: 86, dni: 96, consumidorFinal: 99 } as const;

/** Condición frente al IVA del receptor (obligatoria desde 2025). */
export const CONDICION_IVA = {
  responsableInscripto: 1,
  exento: 4,
  consumidorFinal: 5,
  monotributo: 6,
} as const;

/** 1 = productos, 2 = servicios, 3 = productos y servicios. */
export type Concepto = 1 | 2 | 3;

export interface DetalleComprobante {
  concepto: Concepto;
  docTipo: number;
  docNro: string;
  numero: number;
  /** Fecha del comprobante (Date o 'YYYYMMDD'). */
  fecha: Date | string;
  importeTotal: number;
  condicionIvaReceptor: number;
  /** Obligatorias si el concepto incluye servicios. */
  servicioDesde?: Date | string;
  servicioHasta?: Date | string;
  vencimientoPago?: Date | string;
  /** Para notas de crédito/débito: comprobante que se ajusta. */
  asociado?: { tipo: number; ptoVta: number; numero: number; cuit: string; fecha: Date | string };
}

export interface ResultadoDetalle {
  numero: number;
  resultado: 'A' | 'R' | string; // A = aprobado, R = rechazado
  cae?: string;
  vencimientoCae?: string;
  observaciones: MensajeArca[];
}

export interface ResultadoCAE {
  resultado: 'A' | 'R' | 'P' | string; // P = parcial (lote con aprobados y rechazados)
  detalles: ResultadoDetalle[];
  errores: MensajeArca[];
  eventos: MensajeArca[];
}

/** Cliente del web service de facturación electrónica (WSFEv1). */
export class Wsfe {
  constructor(private readonly config: ConfigArca) {}

  /** Estado de los servidores de ARCA (no requiere autenticación). */
  async estado(): Promise<{ app: string; db: string; auth: string }> {
    const r = await this.llamar('FEDummy', '');
    const d = r.FEDummyResponse.FEDummyResult;
    return { app: d.AppServer, db: d.DbServer, auth: d.AuthServer };
  }

  /**
   * Vencimiento del pase (ticket del WSAA) guardado. Las delegaciones que ve la app son las
   * que había cuando se emitió: una nueva recién aparece con el pase siguiente.
   */
  async paseVence(): Promise<Date | null> {
    const { ambiente, cuitRepresentante: cuit, tickets } = this.config;
    const t = await tickets.leer({ ambiente, cuit, servicio: 'wsfe' });
    return t ? new Date(t.expiracion) : null;
  }

  /** Puntos de venta habilitados para web services del CUIT representado. */
  async puntosDeVenta(cuit: string) {
    const r = await this.llamarAutenticado('FEParamGetPtosVenta', cuit, '');
    const res = r.FEParamGetPtosVentaResponse.FEParamGetPtosVentaResult;
    this.verificarErrores(res, { ignorar: ['602'] }); // 602 = sin resultados
    const lista: any[] = res.ResultGet?.PtoVenta ?? [];
    return lista.map((p) => ({
      numero: Number(p.Nro),
      tipoEmision: String(p.EmisionTipo),
      bloqueado: p.Bloqueado === 'S',
      fechaBaja: p.FchBaja && p.FchBaja !== 'NULL' ? String(p.FchBaja) : null,
    }));
  }

  /** Último número autorizado para un punto de venta y tipo de comprobante. */
  async ultimoAutorizado(cuit: string, ptoVta: number, tipo: number): Promise<number> {
    const r = await this.llamarAutenticado(
      'FECompUltimoAutorizado',
      cuit,
      `<ar:PtoVta>${ptoVta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo>`,
    );
    const res = r.FECompUltimoAutorizadoResponse.FECompUltimoAutorizadoResult;
    this.verificarErrores(res);
    return Number(res.CbteNro);
  }

  /** Consulta un comprobante ya emitido (para verificar antes de reintentar). */
  async consultar(cuit: string, ptoVta: number, tipo: number, numero: number) {
    const r = await this.llamarAutenticado(
      'FECompConsultar',
      cuit,
      `<ar:FeCompConsReq><ar:CbteTipo>${tipo}</ar:CbteTipo><ar:CbteNro>${numero}</ar:CbteNro>` +
        `<ar:PtoVta>${ptoVta}</ar:PtoVta></ar:FeCompConsReq>`,
    );
    const res = r.FECompConsultarResponse.FECompConsultarResult;
    const errores = mensajes(res.Errors, 'Err');
    if (errores.some((e) => e.codigo === '602')) return null; // no existe
    this.verificarErrores(res);
    const g = res.ResultGet;
    return {
      numero: Number(g.CbteDesde),
      fecha: String(g.CbteFch),
      importeTotal: Number(g.ImpTotal),
      docTipo: Number(g.DocTipo),
      docNro: String(g.DocNro),
      cae: String(g.CodAutorizacion),
      vencimientoCae: String(g.FchVto),
      resultado: String(g.Resultado),
    };
  }

  /** Condiciones de IVA del receptor válidas para comprobantes clase C. */
  async condicionesIvaReceptor(cuit: string) {
    const r = await this.llamarAutenticado(
      'FEParamGetCondicionIvaReceptor',
      cuit,
      '<ar:ClaseCmp>C</ar:ClaseCmp>',
    );
    const res = r.FEParamGetCondicionIvaReceptorResponse.FEParamGetCondicionIvaReceptorResult;
    this.verificarErrores(res);
    const lista: any[] = res.ResultGet?.CondicionIvaReceptor ?? [];
    return lista.map((c) => ({ id: Number(c.Id), descripcion: String(c.Desc) }));
  }

  /**
   * Solicita CAE para uno o varios comprobantes consecutivos (lote).
   * Los números los asigna quien llama, a partir de ultimoAutorizado() + 1.
   */
  async solicitarCAE(
    cuit: string,
    ptoVta: number,
    tipo: number,
    detalles: DetalleComprobante[],
  ): Promise<ResultadoCAE> {
    const r = await this.llamarAutenticado('FECAESolicitar', cuit, armarFeCAEReq(ptoVta, tipo, detalles));
    const res = r.FECAESolicitarResponse.FECAESolicitarResult;
    const errores = mensajes(res.Errors, 'Err');
    const dets: any[] = res.FeDetResp?.FECAEDetResponse ?? [];
    return {
      resultado: String(res.FeCabResp?.Resultado ?? 'R'),
      errores,
      eventos: mensajes(res.Events, 'Evt'),
      detalles: dets.map((d) => ({
        numero: Number(d.CbteDesde),
        resultado: String(d.Resultado),
        cae: d.CAE ? String(d.CAE) : undefined,
        vencimientoCae: d.CAEFchVto ? String(d.CAEFchVto) : undefined,
        observaciones: mensajes(d.Observaciones, 'Obs'),
      })),
    };
  }

  // --- internos ---

  private async llamarAutenticado(metodo: string, cuit: string, cuerpo: string) {
    const ticket = await obtenerTicket(this.config, SERVICIOS.facturacion);
    const auth =
      `<ar:Auth><ar:Token>${ticket.token}</ar:Token><ar:Sign>${ticket.sign}</ar:Sign>` +
      `<ar:Cuit>${esc(cuit)}</ar:Cuit></ar:Auth>`;
    return this.llamar(metodo, auth + cuerpo);
  }

  private async llamar(metodo: string, cuerpo: string) {
    const sobre =
      `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}">` +
      `<soap:Header/><soap:Body><ar:${metodo}>${cuerpo}</ar:${metodo}></soap:Body></soap:Envelope>`;
    const xml = await postSoap(ENDPOINTS[this.config.ambiente].wsfe, sobre, NS + metodo);
    return cuerpoSoap(xml);
  }

  private verificarErrores(res: any, { ignorar = [] as string[] } = {}) {
    const errores = mensajes(res?.Errors, 'Err').filter((e) => !ignorar.includes(e.codigo));
    if (errores.length) {
      throw new ErrorArca(errores.map((e) => `[${e.codigo}] ${e.mensaje}`).join(' | '), errores);
    }
  }
}

/** Arma el nodo FeCAEReq. Exportado para poder testearlo. El orden de los elementos lo exige el XSD. */
export function armarFeCAEReq(ptoVta: number, tipo: number, detalles: DetalleComprobante[]): string {
  if (!detalles.length) throw new Error('El lote no tiene comprobantes');
  const dets = detalles.map((d) => {
    const importe = monto(d.importeTotal);
    const conServicios = d.concepto === 2 || d.concepto === 3;
    if (conServicios && (!d.servicioDesde || !d.servicioHasta || !d.vencimientoPago)) {
      throw new Error(`Comprobante ${d.numero}: con servicios hacen falta período y vencimiento de pago`);
    }
    return (
      '<ar:FECAEDetRequest>' +
      `<ar:Concepto>${d.concepto}</ar:Concepto>` +
      `<ar:DocTipo>${d.docTipo}</ar:DocTipo>` +
      `<ar:DocNro>${esc(d.docNro)}</ar:DocNro>` +
      `<ar:CbteDesde>${d.numero}</ar:CbteDesde>` +
      `<ar:CbteHasta>${d.numero}</ar:CbteHasta>` +
      `<ar:CbteFch>${fechaArca(d.fecha)}</ar:CbteFch>` +
      `<ar:ImpTotal>${importe}</ar:ImpTotal>` +
      '<ar:ImpTotConc>0</ar:ImpTotConc>' +
      `<ar:ImpNeto>${importe}</ar:ImpNeto>` +
      '<ar:ImpOpEx>0</ar:ImpOpEx>' +
      '<ar:ImpTrib>0</ar:ImpTrib>' +
      '<ar:ImpIVA>0</ar:ImpIVA>' +
      (conServicios
        ? `<ar:FchServDesde>${fechaArca(d.servicioDesde!)}</ar:FchServDesde>` +
          `<ar:FchServHasta>${fechaArca(d.servicioHasta!)}</ar:FchServHasta>` +
          `<ar:FchVtoPago>${fechaArca(d.vencimientoPago!)}</ar:FchVtoPago>`
        : '') +
      '<ar:MonId>PES</ar:MonId>' +
      '<ar:MonCotiz>1</ar:MonCotiz>' +
      `<ar:CondicionIVAReceptorId>${d.condicionIvaReceptor}</ar:CondicionIVAReceptorId>` +
      (d.asociado
        ? '<ar:CbtesAsoc><ar:CbteAsoc>' +
          `<ar:Tipo>${d.asociado.tipo}</ar:Tipo>` +
          `<ar:PtoVta>${d.asociado.ptoVta}</ar:PtoVta>` +
          `<ar:Nro>${d.asociado.numero}</ar:Nro>` +
          `<ar:Cuit>${esc(d.asociado.cuit)}</ar:Cuit>` +
          `<ar:CbteFch>${fechaArca(d.asociado.fecha)}</ar:CbteFch>` +
          '</ar:CbteAsoc></ar:CbtesAsoc>'
        : '') +
      '</ar:FECAEDetRequest>'
    );
  });
  return (
    '<ar:FeCAEReq>' +
    '<ar:FeCabReq>' +
    `<ar:CantReg>${detalles.length}</ar:CantReg>` +
    `<ar:PtoVta>${ptoVta}</ar:PtoVta>` +
    `<ar:CbteTipo>${tipo}</ar:CbteTipo>` +
    '</ar:FeCabReq>' +
    `<ar:FeDetReq>${dets.join('')}</ar:FeDetReq>` +
    '</ar:FeCAEReq>'
  );
}

/** Formatea un importe con 2 decimales, sin errores de redondeo binario. */
export function monto(valor: number): string {
  if (!Number.isFinite(valor) || valor <= 0) throw new Error(`Importe inválido: ${valor}`);
  return (Math.round(valor * 100) / 100).toFixed(2);
}

/** Convierte una fecha a AAAAMMDD en hora de Argentina. */
export function fechaArca(fecha: Date | string): string {
  if (typeof fecha === 'string') {
    if (!/^\d{8}$/.test(fecha)) throw new Error(`Fecha inválida (se espera AAAAMMDD): ${fecha}`);
    return fecha;
  }
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha); // AAAA-MM-DD
  return partes.replace(/-/g, '');
}
