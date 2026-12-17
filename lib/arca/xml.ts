import { XMLParser } from 'fast-xml-parser';

/** Nodos que ARCA puede devolver como uno o varios: siempre los tratamos como lista. */
const LISTAS = new Set([
  'Err',
  'Evt',
  'Obs',
  'FECAEDetResponse',
  'PtoVenta',
  'CondicionIvaReceptor',
  'actividad',
  'impuesto',
  'categoria',
]);

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false, // CUIT, CAE y números de comprobante quedan como texto
  trimValues: true,
  htmlEntities: true, // el padrón manda la Ñ como &#209;
  isArray: (nombre) => LISTAS.has(nombre),
});

export function parsearXml(xml: string): any {
  return parser.parse(xml);
}

/** Escapa texto para insertarlo dentro de un elemento XML. */
export function esc(valor: string | number): string {
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Extrae el contenido del Body de un sobre SOAP, o lanza el Fault. */
export function cuerpoSoap(xml: string): any {
  const doc = parsearXml(xml);
  const body = doc?.Envelope?.Body;
  if (!body) throw new Error(`Respuesta SOAP inesperada: ${xml.slice(0, 500)}`);
  if (body.Fault) {
    const f = body.Fault;
    throw new ErrorArca(`SOAP Fault: ${f.faultstring ?? JSON.stringify(f)}`, [
      { codigo: String(f.faultcode ?? ''), mensaje: String(f.faultstring ?? '') },
    ]);
  }
  return body;
}

export interface MensajeArca {
  codigo: string;
  mensaje: string;
}

export class ErrorArca extends Error {
  constructor(
    message: string,
    readonly errores: MensajeArca[],
  ) {
    super(message);
  }
}

/** Convierte un nodo Errors/Events/Observaciones de ARCA en una lista plana. */
export function mensajes(nodo: any, hijo: 'Err' | 'Evt' | 'Obs'): MensajeArca[] {
  const lista: any[] = nodo?.[hijo] ?? [];
  return lista.map((m) => ({ codigo: String(m.Code), mensaje: String(m.Msg) }));
}
