/**
 * Cierre diario: factura lo que el cliente confirmó como venta, con la fecha del cobro, y avisa al contador de lo que
 * no se pudo facturar o está por vencer. Solo corre para los clientes con el cierre activado. Ver docs/mercadopago.md.
 */
import { and, desc, eq, gte, inArray, isNull, ne, or } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, comprobantes, movimientos, reglasCobros, usuarios, type Cliente, type Movimiento } from '../db/schema';
import { CONDICION_IVA, TIPO_CBTE, TIPO_DOC, fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { MAX_INTENTOS } from '../facturacion/emision';
import { crearComprobante } from '../facturacion/nuevo-comprobante';
import { fechaLegible } from '../facturacion/pdf';
import type { EnviarMail } from '../mail';
import { TIPOS_DE_VENTA_INICIALES } from './reglas';

/**
 * Cuántos días después del cobro se puede emitir con la fecha del cobro: ARCA acepta fechas hasta 5 días antes o
 * después de hoy para productos y hasta 10 para servicios.
 */
export const PLAZO_DE_FECHADO: Record<number, number> = { 1: 5, 2: 10, 3: 10 };
/** Cuántos días antes del vencimiento se avisa de lo que sigue sin confirmar. */
export const DIAS_DE_AVISO = 2;

const aIso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const aFecha = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)));

export function sumarDias(dia: string, dias: number): string {
  return new Date(aFecha(dia) + dias * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/** Días de `hasta` menos `desde`, ambos AAAAMMDD. */
export const diasEntre = (desde: string, hasta: string) => Math.round((aFecha(hasta) - aFecha(desde)) / 86_400_000);

/** Último día (AAAAMMDD) en que todavía se puede emitir con la fecha de un cobro. */
export const ultimoDiaParaFacturar = (fechaCobro: string, concepto: number) => sumarDias(fechaCobro, PLAZO_DE_FECHADO[concepto] ?? 5);

export function horaDeArgentina(ahora: Date): number {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }).format(ahora);
  return Number(h);
}

export type AjustesDeCierre = { cierre: 'apagado' | 'activo'; horaCierre: number; facturaGlobal: boolean; ultimoCierre: string | null };

export async function ajustesDeCierre(db: Db, clienteId: number): Promise<AjustesDeCierre> {
  const [fila] = await db.select().from(reglasCobros).where(eq(reglasCobros.clienteId, clienteId));
  return {
    cierre: fila?.cierre ?? 'apagado',
    horaCierre: fila?.horaCierre ?? 21,
    facturaGlobal: fila?.facturaGlobal ?? false,
    ultimoCierre: fila?.ultimoCierre ?? null,
  };
}

/** Activa, cambia o apaga el cierre de un cliente. Para activarlo hace falta poder emitir. */
export async function guardarCierre(
  db: Db,
  clienteId: number,
  ajustes: { cierre: 'apagado' | 'activo'; horaCierre: number; facturaGlobal: boolean },
  usuarioId: number | null,
) {
  if (!Number.isInteger(ajustes.horaCierre) || ajustes.horaCierre < 0 || ajustes.horaCierre > 23) throw new Error('La hora tiene que estar entre 0 y 23');
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  if (ajustes.cierre === 'activo') {
    if (!cliente.puntoVenta) throw new Error('El cliente no tiene punto de venta configurado');
    if (cliente.delegacionEstado !== 'ok') throw new Error('La delegación del cliente no está verificada');
  }
  const antes = await ajustesDeCierre(db, clienteId);
  const valores = { cierre: ajustes.cierre, horaCierre: ajustes.horaCierre, facturaGlobal: ajustes.facturaGlobal, actualizado: new Date() };
  await db
    .insert(reglasCobros)
    .values({ clienteId, tiposVenta: TIPOS_DE_VENTA_INICIALES, ...valores })
    .onConflictDoUpdate({ target: reglasCobros.clienteId, set: valores });
  await registrar(db, { usuarioId, accion: 'cierre.ajustes', entidad: 'cliente', entidadId: clienteId, detalle: { antes, despues: ajustes } });
}

export interface ResumenCierre {
  clientes: number;
  facturas: number;
  conProblemas: number;
  avisos: number;
}

type Novedades = { lineas: string[]; marcar: number[] };

const importeDe = (m: Pick<Movimiento, 'bruto' | 'devuelto'>) => Math.round((Number(m.bruto) - Number(m.devuelto)) * 100) / 100;
const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Crea el comprobante y vincula los cobros en un solo paso: si algo falla no queda una factura sin cobro. */
async function facturar(db: Db, cliente: Cliente, dia: string, cobros: Movimiento[]) {
  const importe = Math.round(cobros.reduce((s, m) => s + importeDe(m), 0) * 100) / 100;
  await db.transaction(async (tx) => {
    const c = await crearComprobante(
      tx as unknown as Db,
      {
        clienteId: cliente.id,
        tipo: TIPO_CBTE.facturaC,
        fecha: aIso(dia),
        concepto: cliente.concepto,
        docTipo: TIPO_DOC.consumidorFinal,
        docNro: '0',
        condicionIvaReceptor: CONDICION_IVA.consumidorFinal,
        importe,
        descripcion: 'Venta',
        ...(cliente.concepto !== 1 ? { servicioDesde: aIso(dia), servicioHasta: aIso(dia), vencimientoPago: aIso(dia) } : {}),
      },
      null,
      'mercadopago',
    );
    await tx
      .update(movimientos)
      .set({ comprobanteId: c.id, facturacionError: null, actualizado: new Date() })
      .where(inArray(movimientos.id, cobros.map((m) => m.id)));
  });
}

async function cerrarCliente(db: Db, cliente: Cliente, ajustes: AjustesDeCierre, hoy: string, res: ResumenCierre): Promise<Novedades> {
  const nov: Novedades = { lineas: [], marcar: [] };
  const avisar = (m: Movimiento, texto: string) => {
    if (m.escalado) return;
    nov.lineas.push(texto);
    nov.marcar.push(m.id);
  };

  if (!cliente.puntoVenta || cliente.delegacionEstado !== 'ok') {
    nov.lineas.push('No se pudo hacer el cierre: falta el punto de venta o la delegación no está verificada.');
    res.conProblemas++;
    return nov;
  }

  // 1. Lo confirmado como venta y todavía sin factura.
  const porFacturar = await db
    .select()
    .from(movimientos)
    .where(
      and(
        eq(movimientos.clienteId, cliente.id),
        eq(movimientos.estado, 'venta'),
        eq(movimientos.origen, 'manual'),
        eq(movimientos.estadoMp, 'approved'),
        isNull(movimientos.comprobanteId),
      ),
    )
    .orderBy(movimientos.fecha);
  // ARCA no deja emitir con una fecha anterior a la del último comprobante del mismo tipo y punto de venta (error 10016).
  const [ultimo] = await db
    .select({ fecha: comprobantes.fecha })
    .from(comprobantes)
    .where(
      and(
        eq(comprobantes.clienteId, cliente.id),
        eq(comprobantes.tipo, TIPO_CBTE.facturaC),
        eq(comprobantes.puntoVenta, cliente.puntoVenta),
        ne(comprobantes.estado, 'rechazado'),
      ),
    )
    .orderBy(desc(comprobantes.fecha))
    .limit(1);
  const alDia = new Map<string, Movimiento[]>();
  for (const m of porFacturar) {
    if (importeDe(m) <= 0) continue;
    const dia = fechaArca(m.fecha);
    const error =
      hoy > ultimoDiaParaFacturar(dia, cliente.concepto)
        ? 'Venció el plazo de ARCA para fechar la factura con el día del cobro'
        : ultimo && dia < ultimo.fecha
          ? `Ya hay una factura con fecha ${fechaLegible(ultimo.fecha)} y ARCA no deja emitir una con fecha anterior en el mismo punto de venta`
          : null;
    if (error) {
      await db.update(movimientos).set({ facturacionError: error }).where(eq(movimientos.id, m.id));
      avisar(m, `${fechaLegible(dia)}, ${pesos(importeDe(m))}: ${error}.`);
      res.conProblemas++;
      continue;
    }
    alDia.set(dia, [...(alDia.get(dia) ?? []), m]);
  }

  // 2. Una factura por cobro, o una por día si el cliente factura global.
  for (const [dia, cobros] of alDia) {
    const grupos = ajustes.facturaGlobal ? [cobros] : cobros.map((m) => [m]);
    for (const grupo of grupos) {
      try {
        await facturar(db, cliente, dia, grupo);
        res.facturas++;
      } catch (e) {
        const error = (e as Error).message;
        await db.update(movimientos).set({ facturacionError: error }).where(inArray(movimientos.id, grupo.map((m) => m.id)));
        for (const m of grupo) avisar(m, `${fechaLegible(dia)}, ${pesos(importeDe(m))}: no se pudo facturar (${error}).`);
        res.conProblemas += grupo.length;
      }
    }
  }

  // 3. Facturas que ARCA rechazó o que no se pudieron emitir.
  const caidos = await db
    .select({ m: movimientos })
    .from(movimientos)
    .innerJoin(comprobantes, eq(comprobantes.id, movimientos.comprobanteId))
    .where(
      and(
        eq(movimientos.clienteId, cliente.id),
        isNull(movimientos.escalado),
        or(eq(comprobantes.estado, 'rechazado'), and(eq(comprobantes.estado, 'error'), gte(comprobantes.intentos, MAX_INTENTOS))),
      ),
    );
  for (const { m } of caidos) {
    avisar(m, `${fechaLegible(fechaArca(m.fecha))}, ${pesos(importeDe(m))}: ARCA no emitió la factura. Revisá el comprobante.`);
    res.conProblemas++;
  }

  // 4. Lo que el cliente todavía no confirmó y está por vencer (o ya venció).
  const sinConfirmar = await db
    .select()
    .from(movimientos)
    .where(
      and(
        eq(movimientos.clienteId, cliente.id),
        eq(movimientos.origen, 'regla'),
        eq(movimientos.estadoMp, 'approved'),
        inArray(movimientos.estado, ['venta', 'pendiente']),
        isNull(movimientos.comprobanteId),
        isNull(movimientos.escalado),
      ),
    );
  const porVencer: Movimiento[] = [];
  const vencidos: Movimiento[] = [];
  for (const m of sinConfirmar) {
    const restan = diasEntre(hoy, ultimoDiaParaFacturar(fechaArca(m.fecha), cliente.concepto));
    if (restan < 0) vencidos.push(m);
    else if (restan <= DIAS_DE_AVISO) porVencer.push(m);
  }
  const grupo = (lista: Movimiento[], texto: (n: number, total: number) => string) => {
    if (!lista.length) return;
    nov.lineas.push(texto(lista.length, lista.reduce((s, m) => s + importeDe(m), 0)));
    nov.marcar.push(...lista.map((m) => m.id));
    res.avisos += lista.length;
  };
  grupo(porVencer, (n, total) => `${n} cobro(s) sin confirmar por ${pesos(total)}: el plazo para fecharlos con el día del cobro vence en ${DIAS_DE_AVISO} días o menos.`);
  grupo(vencidos, (n, total) => `${n} cobro(s) sin confirmar por ${pesos(total)}: ya venció el plazo para fecharlos con el día del cobro.`);
  return nov;
}

/**
 * Lo llama el cron. Una vez por día y por cliente, desde la hora configurada: factura lo confirmado y manda un solo mail
 * por contador con lo que hay que mirar. Si falta el envío de mails, lo avisado queda sin marcar y se vuelve a avisar.
 */
export async function cierreDiario(db: Db, enviar: EnviarMail | null, ahora = new Date()): Promise<ResumenCierre> {
  const resumen: ResumenCierre = { clientes: 0, facturas: 0, conProblemas: 0, avisos: 0 };
  const hoy = fechaArca(ahora);
  const hora = horaDeArgentina(ahora);
  const filas = await db
    .select({ cliente: clientes, ajustes: reglasCobros })
    .from(reglasCobros)
    .innerJoin(clientes, eq(clientes.id, reglasCobros.clienteId))
    .where(and(eq(reglasCobros.cierre, 'activo'), eq(clientes.activo, true)));

  const novedades: { cliente: Cliente; nov: Novedades }[] = [];
  for (const { cliente, ajustes } of filas) {
    if (ajustes.ultimoCierre === hoy || hora < ajustes.horaCierre) continue;
    try {
      const nov = await cerrarCliente(db, cliente, ajustes, hoy, resumen);
      if (nov.lineas.length) novedades.push({ cliente, nov });
      await db.update(reglasCobros).set({ ultimoCierre: hoy }).where(eq(reglasCobros.clienteId, cliente.id));
      resumen.clientes++;
    } catch (e) {
      // Sin marcar el día: el cron lo reintenta en la próxima pasada.
      console.error(`No se pudo hacer el cierre del cliente ${cliente.id}: ${(e as Error).message}`);
    }
  }
  if (!novedades.length || !enviar) return resumen;

  const contadores = await db
    .select({ email: usuarios.email })
    .from(usuarios)
    .where(and(eq(usuarios.rol, 'contador'), eq(usuarios.activo, true)));
  if (!contadores.length) return resumen;
  const texto = [
    `Cierre diario del ${fechaLegible(hoy)}: hay cobros para revisar.`,
    ...novedades.map(({ cliente, nov }) => `${cliente.nombre}\n${nov.lineas.map((l) => `- ${l}`).join('\n')}`),
    ...(process.env.RENDER_EXTERNAL_URL ? [`Ver la app: ${process.env.RENDER_EXTERNAL_URL}`] : []),
  ].join('\n\n');
  let enviados = 0;
  for (const { email } of contadores) {
    try {
      await enviar({ para: email, asunto: `Cierre diario: ${novedades.length} cliente(s) con cobros para revisar`, texto, claveIdempotencia: `cierre-${hoy}-${email}` });
      enviados++;
    } catch (e) {
      console.error(`No se pudo mandar el aviso del cierre a ${email}: ${(e as Error).message}`);
    }
  }
  // Se marca como avisado solo si le llegó a todos; si no, se vuelve a avisar en el cierre siguiente.
  const marcar = novedades.flatMap(({ nov }) => nov.marcar);
  if (enviados === contadores.length && marcar.length) {
    await db.update(movimientos).set({ escalado: new Date() }).where(inArray(movimientos.id, marcar));
  }
  return resumen;
}
