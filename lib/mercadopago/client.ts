import { descargarTexto, pedirJson } from '../http';

const API = 'https://api.mercadopago.com';

/** Cliente mínimo de la API de Mercado Pago, con el token de una cuenta. */
export class MercadoPago {
  constructor(private readonly accessToken: string) {}

  private get headers() {
    return { Authorization: `Bearer ${this.accessToken}` };
  }

  /** Datos de la cuenta dueña del token. */
  async yo(): Promise<{ id: number; nickname?: string; site_id?: string }> {
    return pedirJson(`${API}/users/me`, { headers: this.headers });
  }

  /**
   * Pagos de la cuenta entre dos fechas (por fecha de creación), paginados.
   * Devuelve los objetos tal cual los entrega la API.
   */
  async buscarPagos(
    desde: Date,
    hasta: Date,
    maximo = 5000,
    campo: 'date_created' | 'date_last_updated' = 'date_created',
  ): Promise<any[]> {
    const resultados: any[] = [];
    const limite = 100;
    // Se avanza por lo que llegó y no por lo pedido: si Mercado Pago devuelve páginas más chicas, no se saltea nada.
    for (let offset = 0; offset < maximo; ) {
      const params = new URLSearchParams({
        sort: 'date_created',
        criteria: 'desc',
        range: campo,
        begin_date: desde.toISOString(),
        end_date: hasta.toISOString(),
        limit: String(limite),
        offset: String(offset),
      });
      const pagina = await pedirJson<{ results: any[]; paging: { total: number } }>(
        `${API}/v1/payments/search?${params}`,
        { headers: this.headers },
      );
      resultados.push(...pagina.results);
      offset += pagina.results.length;
      if (offset >= pagina.paging.total || pagina.results.length === 0) break;
    }
    return resultados;
  }

  /** Detalle de un pago. */
  async pago(id: string | number): Promise<any> {
    return pedirJson(`${API}/v1/payments/${id}`, { headers: this.headers });
  }

  // --- Reportes de cuenta (respaldo del webhook y fuente de movimientos que no son "pagos") ---

  /** Pide la generación de un reporte. tipo: 'release_report' (liberaciones) o 'settlement_report' (dinero en cuenta). */
  async crearReporte(tipo: TipoReporte, desde: Date, hasta: Date): Promise<any> {
    return pedirJson(`${API}/v1/account/${tipo}`, {
      method: 'POST',
      headers: this.headers,
      body: { begin_date: desde.toISOString(), end_date: hasta.toISOString() },
    });
  }

  async listarReportes(tipo: TipoReporte): Promise<any[]> {
    return pedirJson(`${API}/v1/account/${tipo}/list`, { headers: this.headers });
  }

  async descargarReporte(tipo: TipoReporte, archivo: string): Promise<string> {
    return descargarTexto(`${API}/v1/account/${tipo}/${encodeURIComponent(archivo)}`, this.headers);
  }
}

export type TipoReporte = 'release_report' | 'settlement_report';

/** Resumen de un pago con los campos que importan para clasificar ventas. */
export function resumirPago(p: any, miId?: number) {
  const comisiones = (p.fee_details ?? []).reduce((s: number, f: any) => s + Number(f.amount ?? 0), 0);
  return {
    id: p.id,
    fecha: p.date_approved ?? p.date_created,
    estado: p.status,
    detalleEstado: p.status_detail,
    direccion: direccion(p, miId),
    tipoOperacion: p.operation_type,
    tipoPago: p.payment_type_id,
    medioPago: p.payment_method_id,
    canal: p.point_of_interaction?.type,
    subcanal: p.point_of_interaction?.sub_type,
    bruto: p.transaction_amount,
    neto: p.transaction_details?.net_received_amount,
    comisiones,
    reintegrado: p.transaction_amount_refunded,
    descripcion: p.description,
    referenciaExterna: p.external_reference,
    pagadorTipoDoc: p.payer?.identification?.type,
    // El documento y el email del pagador se enmascaran en las salidas por consola
    pagadorDoc: enmascarar(p.payer?.identification?.number),
    pagadorEmail: enmascarar(p.payer?.email),
  };
}

/**
 * Entrante si la cuenta es la cobradora; saliente si cobró otro.
 * Ojo: payer.id puede venir como texto. Si cobrador y pagador son la misma cuenta,
 * es un movimiento interno (por ejemplo partition_transfer entre "reservas").
 */
export function direccion(p: any, miId?: number): 'entrante' | 'saliente' | 'interno' | '?' {
  if (miId === undefined) return '?';
  const cobrador = Number(p.collector_id ?? p.collector?.id);
  const pagador = Number(p.payer?.id);
  // Lo recibido por CVU desde un banco u otra billetera figura con la propia cuenta como pagadora.
  if (cobrador === miId && p.operation_type === 'account_fund' && p.payment_type_id === 'bank_transfer') return 'entrante';
  if (cobrador === miId && pagador === miId) return 'interno';
  if (cobrador === miId) return 'entrante';
  if (Number.isFinite(cobrador)) return 'saliente';
  return '?';
}

export function enmascarar(valor: unknown): string | undefined {
  if (valor === undefined || valor === null || valor === '') return undefined;
  const s = String(valor);
  return s.length <= 4 ? '****' : `${s.slice(0, 2)}***${s.slice(-2)}`;
}
