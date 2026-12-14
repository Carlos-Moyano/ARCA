/**
 * Trae de ARCA lo que se facturó por fuera de la app con otro sistema por web services.
 * El web service no ve lo hecho en Comprobantes en línea: eso entra por el CSV de Mis Comprobantes.
 */
import { and, asc, eq, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, comprobantes } from '../db/schema';
import { TIPO_CBTE, fechaArca, type Wsfe } from '../arca/wsfe';
import { sumarMeses } from '../categorias/ficha';
import { registrar } from '../auditoria';

export type ServicioConsulta = Pick<Wsfe, 'ultimoAutorizado' | 'consultar'> & {
  puntosDeVenta(cuit: string): Promise<{ numero: number }[]>;
};

export interface ResultadoSincronizacion {
  nuevos: number;
  consultas: number;
  /** false si se llegó al límite de consultas: la próxima pasada sigue desde ahí. */
  completo: boolean;
}

/**
 * Recorre cada punto de venta desde el último número hacia atrás, hasta salir de los 12 meses.
 * Lo que ya está en la base no se vuelve a consultar.
 */
export async function sincronizarCliente(
  db: Db,
  arca: ServicioConsulta,
  clienteId: number,
  { maxConsultas = 150, ahora = new Date() } = {},
): Promise<ResultadoSincronizacion> {
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  const desde = `${sumarMeses(fechaArca(ahora).slice(0, 6), -12)}01`;
  const puntos = new Set((await arca.puntosDeVenta(cliente.cuit)).map((p) => p.numero));
  if (cliente.puntoVenta) puntos.add(cliente.puntoVenta);

  const r: ResultadoSincronizacion = { nuevos: 0, consultas: 0, completo: true };
  recorrido: for (const puntoVenta of puntos) {
    for (const tipo of [TIPO_CBTE.facturaC, TIPO_CBTE.notaDebitoC, TIPO_CBTE.notaCreditoC]) {
      const ultimo = await arca.ultimoAutorizado(cliente.cuit, puntoVenta, tipo);
      const guardados = new Set(
        (
          await db
            .select({ numero: comprobantes.numero })
            .from(comprobantes)
            .where(and(eq(comprobantes.clienteId, clienteId), eq(comprobantes.tipo, tipo), eq(comprobantes.puntoVenta, puntoVenta)))
        ).map((c) => c.numero),
      );
      for (let numero = ultimo; numero >= 1; numero--) {
        if (guardados.has(numero)) continue;
        if (r.consultas >= maxConsultas) {
          r.completo = false;
          break recorrido;
        }
        const c = await arca.consultar(cliente.cuit, puntoVenta, tipo, numero);
        r.consultas++;
        if (!c || c.resultado !== 'A') continue;
        if (c.fecha < desde) break;
        const insertados = await db
          .insert(comprobantes)
          .values({
            clienteId,
            tipo,
            puntoVenta,
            numero,
            fecha: c.fecha,
            concepto: 2,
            docTipo: c.docTipo,
            docNro: c.docNro,
            condicionIvaReceptor: c.docTipo === 99 ? 5 : 0,
            importe: c.importeTotal.toFixed(2),
            origen: 'importado',
            estado: 'emitido',
            cae: c.cae,
            caeVencimiento: c.vencimientoCae,
          })
          .onConflictDoNothing()
          .returning({ id: comprobantes.id });
        r.nuevos += insertados.length;
      }
    }
  }

  if (r.completo) await db.update(clientes).set({ arcaRevisado: ahora }).where(eq(clientes.id, clienteId));
  if (r.nuevos) {
    await registrar(db, { accion: 'cliente.sincronizado_arca', entidad: 'cliente', entidadId: clienteId, detalle: r });
  }
  return r;
}

/**
 * Lo llama el cron: cada cliente con delegación se revisa una vez por día. El presupuesto de
 * consultas reparte la carga inicial en varias pasadas.
 */
export async function sincronizarPendientes(db: Db, arca: ServicioConsulta, { presupuesto = 100, ahora = new Date() } = {}) {
  const ayer = new Date(ahora.getTime() - 20 * 3_600_000);
  const pendientes = await db
    .select({ id: clientes.id })
    .from(clientes)
    .where(
      and(
        eq(clientes.activo, true),
        eq(clientes.delegacionEstado, 'ok'),
        or(isNull(clientes.arcaRevisado), lt(clientes.arcaRevisado, ayer)),
      ),
    )
    .orderBy(asc(clientes.id));

  const resultado = { clientes: 0, nuevos: 0, fallidos: 0 };
  let resto = presupuesto;
  for (const { id } of pendientes) {
    if (resto <= 0) break;
    try {
      const r = await sincronizarCliente(db, arca, id, { maxConsultas: resto, ahora });
      resto -= r.consultas;
      resultado.clientes++;
      resultado.nuevos += r.nuevos;
    } catch (e) {
      // Se reintenta al día siguiente, para no trabar a los demás.
      resultado.fallidos++;
      console.error(`No se pudo traer de ARCA lo del cliente ${id}: ${(e as Error).message}`);
      await db.update(clientes).set({ arcaRevisado: ahora }).where(eq(clientes.id, id));
    }
  }
  return resultado;
}
