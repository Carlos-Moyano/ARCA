/**
 * Cierre diario: factura lo que el cliente confirmó como venta, con la fecha del cobro, y avisa al contador de lo que
 * no se pudo facturar o está por vencer. Solo corre para los clientes con el cierre en simulación o activo.
 * En simulación hace todo igual pero sin emitir nada: deja registrado qué habría facturado. Emitir de verdad exige
 * además que el seguro general (CLAVE_EMISION_REAL) esté habilitado. Ver docs/mercadopago.md.
 */
import { z } from 'zod';
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, comprobantes, facturasSimuladas, movimientos, reglasCobros, usuarios, type Cliente, type Movimiento } from '../db/schema';
import { CONDICION_IVA, TIPO_CBTE, TIPO_DOC, fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { conBloqueo } from '../bloqueo';
import { MAX_INTENTOS } from '../facturacion/emision';
import { crearComprobante, validarComprobante } from '../facturacion/nuevo-comprobante';
import { fechaLegible } from '../facturacion/pdf';
import type { EnviarMail } from '../mail';
import { conexionDe, cuentaVerificada } from './conexion';
import { devolucionesPendientes, reabrirDevolucion } from './devoluciones';
import { TIPOS_DE_VENTA_INICIALES } from './reglas';
import { CLAVE_EMISION_REAL, emisionRealHabilitada, habilitarEmisionReal } from './seguro';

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

export type ModoDeCierre = 'apagado' | 'simulacion' | 'activo';
export type AjustesDeCierre = {
  cierre: ModoDeCierre;
  horaCierre: number;
  facturaGlobal: boolean;
  enviarFactura: boolean;
  ultimoCierre: string | null;
  modoDesde: Date | null;
};

export async function ajustesDeCierre(db: Db, clienteId: number): Promise<AjustesDeCierre> {
  const [fila] = await db.select().from(reglasCobros).where(eq(reglasCobros.clienteId, clienteId));
  return {
    cierre: fila?.cierre ?? 'apagado',
    horaCierre: fila?.horaCierre ?? 21,
    facturaGlobal: fila?.facturaGlobal ?? false,
    enviarFactura: fila?.enviarFactura ?? false,
    ultimoCierre: fila?.ultimoCierre ?? null,
    modoDesde: fila?.modoDesde ?? null,
  };
}

export { CLAVE_EMISION_REAL, emisionRealHabilitada, habilitarEmisionReal };

/** Cobros que la simulación dejó anotados como "se habría facturado" y que nunca se facturaron de verdad. */
export async function simuladosSinFacturar(db: Db, clienteId: number): Promise<{ cobros: number; importe: number }> {
  const filas = await db
    .select()
    .from(movimientos)
    .where(and(eq(movimientos.clienteId, clienteId), isNotNull(movimientos.simuladaId), isNull(movimientos.comprobanteId), eq(movimientos.estadoMp, 'approved')));
  return { cobros: filas.length, importe: Math.round(filas.reduce((t, m) => t + importeDe(m), 0) * 100) / 100 };
}

/**
 * Cambia el modo del cierre de un cliente: apagado, simulación (no emite nada) o activo (emite, si el seguro general lo permite).
 * Al pasar a activo con cobros simulados sin facturar, hay que elegir qué hacer con ellos: 'emitir' los emite con la fecha de
 * su cobro (si el plazo de ARCA lo permite) y 'descartar' los deja sin facturar, porque el cliente ya los facturó por fuera.
 */
export async function guardarCierre(
  db: Db,
  clienteId: number,
  ajustes: { cierre: ModoDeCierre; horaCierre: number; facturaGlobal: boolean; enviarFactura?: boolean; simulados?: 'emitir' | 'descartar' },
  usuarioId: number | null,
) {
  if (!Number.isInteger(ajustes.horaCierre) || ajustes.horaCierre < 0 || ajustes.horaCierre > 23) throw new Error('La hora tiene que estar entre 0 y 23');
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  if (ajustes.cierre !== 'apagado' && !cliente.puntoVenta) throw new Error('El cliente no tiene punto de venta configurado');
  if (ajustes.cierre === 'activo') {
    if (!(await emisionRealHabilitada(db))) throw new Error('La emisión real desde los cobros no está habilitada: en Configuración se habilita para todo el estudio');
    if (cliente.delegacionEstado !== 'ok') throw new Error('La delegación del cliente no está verificada');
    const conexion = await conexionDe(db, clienteId);
    if (conexion && !cuentaVerificada(conexion)) throw new Error(CUENTA_SIN_VERIFICAR);
  }
  const antes = await ajustesDeCierre(db, clienteId);
  let pendientes = { cobros: 0, importe: 0 };
  if (ajustes.cierre === 'activo' && antes.cierre !== 'activo') {
    pendientes = await simuladosSinFacturar(db, clienteId);
    if (pendientes.cobros > 0 && ajustes.simulados !== 'emitir' && ajustes.simulados !== 'descartar') {
      throw new Error(
        `Hay ${pendientes.cobros} cobro(s) simulados por ${pesos(pendientes.importe)} que nunca se facturaron. Elegí qué hacer con ellos: emitirlos ahora, o dejarlos sin facturar si el cliente ya los facturó por fuera`,
      );
    }
  }
  const valores = {
    cierre: ajustes.cierre,
    horaCierre: ajustes.horaCierre,
    facturaGlobal: ajustes.facturaGlobal,
    enviarFactura: ajustes.enviarFactura ?? antes.enviarFactura,
    ...(antes.cierre !== ajustes.cierre ? { modoDesde: new Date() } : {}),
    actualizado: new Date(),
  };
  await db.transaction(async (tx) => {
    if (pendientes.cobros > 0 && ajustes.simulados === 'emitir') {
      // Pasan a ser cobros comunes sin facturar: el próximo cierre los emite, con los mismos controles de plazo y de fechas.
      await tx
        .update(movimientos)
        .set({ simuladaId: null, actualizado: new Date() })
        .where(and(eq(movimientos.clienteId, clienteId), isNotNull(movimientos.simuladaId), isNull(movimientos.comprobanteId)));
    }
    await tx
      .insert(reglasCobros)
      .values({ clienteId, tiposVenta: TIPOS_DE_VENTA_INICIALES, ...valores })
      .onConflictDoUpdate({ target: reglasCobros.clienteId, set: valores });
  });
  await registrar(db, {
    usuarioId,
    accion: 'cierre.ajustes',
    entidad: 'cliente',
    entidadId: clienteId,
    detalle: { antes, despues: ajustes, ...(pendientes.cobros > 0 ? { simulados: ajustes.simulados, cobrosSimulados: pendientes.cobros } : {}) },
  });
}

export interface ResumenCierre {
  clientes: number;
  facturas: number;
  /** Facturas que se habrían emitido, en los clientes en simulación. */
  simuladas: number;
  conProblemas: number;
  avisos: number;
  /** Había otro cierre en marcha: este no hizo nada. */
  ocupado?: boolean;
}

type Novedades = { lineas: string[]; marcar: number[]; devoluciones: { id: number; hasta: number }[] };

const importeDe = (m: Pick<Movimiento, 'bruto' | 'devuelto'>) => Math.round((Number(m.bruto) - Number(m.devuelto)) * 100) / 100;
const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** La factura que se emitiría por estos cobros: C a consumidor final, con la fecha del cobro. */
/**
 * A quién mandarle la factura: al mail con el que pagó, si el cliente lo habilitó, es una factura por un solo cobro y el
 * mail es válido. Las transferencias bancarias no traen quién pagó y la factura global junta a varios compradores.
 */
export function mailDelComprador(cobros: Movimiento[], enviarFactura: boolean): string | undefined {
  const mail = cobros.length === 1 ? cobros[0]!.pagadorEmail?.trim() : undefined;
  return enviarFactura && mail && z.email().safeParse(mail).success ? mail : undefined;
}

function datosDeFactura(cliente: Cliente, dia: string, cobros: Movimiento[], enviarFactura: boolean) {
  return {
    receptorEmail: mailDelComprador(cobros, enviarFactura),
    clienteId: cliente.id,
    tipo: TIPO_CBTE.facturaC,
    fecha: aIso(dia),
    concepto: cliente.concepto,
    docTipo: TIPO_DOC.consumidorFinal,
    docNro: '0',
    condicionIvaReceptor: CONDICION_IVA.consumidorFinal,
    importe: Math.round(cobros.reduce((s, m) => s + importeDe(m), 0) * 100) / 100,
    descripcion: 'Venta',
    ...(cliente.concepto !== 1 ? { servicioDesde: aIso(dia), servicioHasta: aIso(dia), vencimientoPago: aIso(dia) } : {}),
  };
}

/** Crea el comprobante y vincula los cobros en un solo paso: si algo falla no queda una factura sin cobro. */
async function facturar(db: Db, cliente: Cliente, dia: string, cobros: Movimiento[], enviarFactura: boolean) {
  await db.transaction(async (tx) => {
    const c = await crearComprobante(tx as unknown as Db, datosDeFactura(cliente, dia, cobros, enviarFactura), null, 'mercadopago');
    const ids = cobros.map((m) => m.id);
    // Solo cobros todavía libres: si otra corrida ya los facturó, este paso falla y se deshace todo (incluida la factura).
    const tomados = await tx
      .update(movimientos)
      .set({ comprobanteId: c.id, facturacionError: null, actualizado: new Date() })
      .where(and(inArray(movimientos.id, ids), isNull(movimientos.comprobanteId), isNull(movimientos.simuladaId)))
      .returning({ id: movimientos.id });
    if (tomados.length !== ids.length) throw new Error(COBRO_YA_TOMADO);
  });
}

const CUENTA_SIN_VERIFICAR =
  'Mercado Pago no informó el documento de la cuenta conectada: confirmá en la ficha del cliente que es la suya antes de emitir';

const COBRO_YA_TOMADO = 'Otra corrida del cierre ya tomó alguno de estos cobros';

/** Lo mismo con los mismos controles, pero solo deja anotado qué se habría emitido: no crea ningún comprobante. */
async function simular(db: Db, cliente: Cliente, dia: string, cobros: Movimiento[]) {
  const datos = datosDeFactura(cliente, dia, cobros, false);
  await validarComprobante(db, datos);
  await db.transaction(async (tx) => {
    const [s] = await tx
      .insert(facturasSimuladas)
      .values({ clienteId: cliente.id, fecha: dia, importe: datos.importe.toFixed(2), cobros: cobros.length })
      .returning();
    const ids = cobros.map((m) => m.id);
    const tomados = await tx
      .update(movimientos)
      .set({ simuladaId: s!.id, facturacionError: null, actualizado: new Date() })
      .where(and(inArray(movimientos.id, ids), isNull(movimientos.comprobanteId), isNull(movimientos.simuladaId)))
      .returning({ id: movimientos.id });
    if (tomados.length !== ids.length) throw new Error(COBRO_YA_TOMADO);
  });
}

async function cerrarCliente(
  db: Db,
  cliente: Cliente,
  ajustes: AjustesDeCierre,
  hoy: string,
  res: ResumenCierre,
  real: boolean,
): Promise<Novedades> {
  const nov: Novedades = { lineas: [], marcar: [], devoluciones: [] };
  const avisar = (m: Movimiento, texto: string) => {
    if (m.escalado) return;
    nov.lineas.push(texto);
    nov.marcar.push(m.id);
  };

  // Para simular alcanza con el punto de venta; emitir de verdad pide además la delegación verificada.
  if (!cliente.puntoVenta || (real && cliente.delegacionEstado !== 'ok')) {
    nov.lineas.push('No se pudo hacer el cierre: falta el punto de venta o la delegación no está verificada.');
    res.conProblemas++;
    return nov;
  }

  // Emitir de verdad solo con una cuenta que se sabe que es del cliente.
  if (real) {
    const conexion = await conexionDe(db, cliente.id);
    if (conexion && !cuentaVerificada(conexion)) {
      nov.lineas.push(`No se emitió nada: ${CUENTA_SIN_VERIFICAR.charAt(0).toLowerCase()}${CUENTA_SIN_VERIFICAR.slice(1)}.`);
      res.conProblemas++;
      return nov;
    }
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
        // Lo ya simulado no se vuelve a tocar: ni se simula de nuevo ni se emite solo. Al pasar a activo, el contador decide.
        isNull(movimientos.simuladaId),
      ),
    )
    .orderBy(movimientos.fecha);
  // ARCA no deja emitir con una fecha anterior a la del último comprobante del mismo tipo y punto de venta (error 10016).
  const [ultimoReal] = await db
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
  // En simulación también cuenta lo simulado: así se ve lo que pasaría si de verdad se hubiera emitido.
  const [ultimoSimulado] = real
    ? []
    : await db
        .select({ fecha: facturasSimuladas.fecha })
        .from(facturasSimuladas)
        .where(eq(facturasSimuladas.clienteId, cliente.id))
        .orderBy(desc(facturasSimuladas.fecha))
        .limit(1);
  const ultimo = [ultimoReal, ultimoSimulado].filter((x) => x !== undefined).sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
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
        if (real) {
          // En la factura global, aunque ese día haya un solo cobro, no se manda: es una factura del día, no de un comprador.
          await facturar(db, cliente, dia, grupo, ajustes.enviarFactura && !ajustes.facturaGlobal);
          res.facturas++;
        } else {
          await simular(db, cliente, dia, grupo);
          res.simuladas++;
        }
      } catch (e) {
        const error = (e as Error).message;
        await db
          .update(movimientos)
          .set({ facturacionError: error })
          .where(and(inArray(movimientos.id, grupo.map((m) => m.id)), isNull(movimientos.comprobanteId), isNull(movimientos.simuladaId)));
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

  // 3b. Notas de crédito por devoluciones que ARCA rechazó o que no se pudieron emitir.
  const notasCaidas = await db
    .select({ m: movimientos, nota: comprobantes })
    .from(comprobantes)
    .innerJoin(movimientos, eq(movimientos.id, comprobantes.movimientoId))
    .where(
      and(
        eq(comprobantes.clienteId, cliente.id),
        eq(comprobantes.tipo, TIPO_CBTE.notaCreditoC),
        or(eq(comprobantes.estado, 'rechazado'), and(eq(comprobantes.estado, 'error'), gte(comprobantes.intentos, MAX_INTENTOS))),
      ),
    );
  for (const { m, nota } of notasCaidas) {
    if (nota.estado === 'rechazado') {
      await reabrirDevolucion(db, nota.id);
      // Mientras la devolución siga sin acreditar, se avisa; una vez rehecha la nota, ya no.
      const [vigente] = await db.select().from(movimientos).where(eq(movimientos.id, m.id));
      if (!vigente || Number(vigente.devuelto) <= Number(vigente.devolucionAcreditada)) continue;
    }
    const cobro = `${fechaLegible(fechaArca(m.fecha))}, ${pesos(Number(nota.importe))}`;
    avisar(
      m,
      nota.estado === 'rechazado'
        ? `${cobro}: ARCA rechazó la nota de crédito por esa devolución. Volvió a Devoluciones para revisar: revisá el motivo y emitila de nuevo.`
        : `${cobro}: no se pudo emitir la nota de crédito por esa devolución. Revisá el comprobante.`,
    );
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

  // 5. Cobros ya facturados que se devolvieron en Mercado Pago: corresponde una nota de crédito.
  for (const d of await devolucionesPendientes(db, cliente.id)) {
    const devuelto = Number(d.movimiento.devuelto);
    if (devuelto <= Number(d.movimiento.devolucionAvisada)) continue;
    const cobro = `${fechaLegible(fechaArca(d.movimiento.fecha))}, ${pesos(importeDe({ bruto: d.movimiento.bruto, devuelto: '0' }))}`;
    nov.lineas.push(
      d.factura
        ? `${cobro}: se devolvieron ${pesos(d.importe)} en Mercado Pago. Corresponde una nota de crédito sobre la factura ${d.factura.numero ?? 'sin número'}; se emite desde Ver cobros.`
        : `${cobro}: se devolvieron ${pesos(d.importe)} en Mercado Pago. Con el cierre activo correspondería una nota de crédito.`,
    );
    nov.devoluciones.push({ id: d.movimiento.id, hasta: devuelto });
  }
  return nov;
}

/**
 * Lo llama el cron. Una vez por día y por cliente, desde la hora configurada: factura lo confirmado y manda un solo mail
 * por contador con lo que hay que mirar. Si falta el envío de mails, lo avisado queda sin marcar y se vuelve a avisar.
 */
export async function cierreDiario(
  db: Db,
  enviar: EnviarMail | null,
  ahora = new Date(),
  antesDeCerrar?: (cliente: Cliente) => Promise<void>,
): Promise<ResumenCierre> {
  // Dos cierres a la vez (cron solapado, o cron más una corrida manual) facturarían dos veces lo mismo.
  const r = await conBloqueo(db, 'cierre-diario', DIEZ_MINUTOS, () => hacerElCierre(db, enviar, ahora, antesDeCerrar));
  return r.ocupado ? { clientes: 0, facturas: 0, simuladas: 0, conProblemas: 0, avisos: 0, ocupado: true } : r.valor;
}

const DIEZ_MINUTOS = 10 * 60_000;

/** Solo para las pruebas: el cierre sin el bloqueo, para comprobar que los controles de abajo también frenan una superposición. */
export const cierreSinBloqueo = (db: Db, enviar: EnviarMail | null, ahora: Date) => hacerElCierre(db, enviar, ahora);

async function hacerElCierre(
  db: Db,
  enviar: EnviarMail | null,
  ahora: Date,
  antesDeCerrar?: (cliente: Cliente) => Promise<void>,
): Promise<ResumenCierre> {
  const resumen: ResumenCierre = { clientes: 0, facturas: 0, simuladas: 0, conProblemas: 0, avisos: 0 };
  const hoy = fechaArca(ahora);
  const hora = horaDeArgentina(ahora);
  const filas = await db
    .select({ cliente: clientes, ajustes: reglasCobros })
    .from(reglasCobros)
    .innerJoin(clientes, eq(clientes.id, reglasCobros.clienteId))
    .where(and(inArray(reglasCobros.cierre, ['simulacion', 'activo']), eq(clientes.activo, true)));
  // Sin el seguro general, un cliente "activo" solo simula.
  const emiteDeVerdad = filas.some((f) => f.ajustes.cierre === 'activo') && (await emisionRealHabilitada(db));

  const novedades: { cliente: Cliente; nov: Novedades; real: boolean }[] = [];
  for (const { cliente, ajustes } of filas) {
    if (ajustes.ultimoCierre === hoy || hora < ajustes.horaCierre) continue;
    try {
      const real = ajustes.cierre === 'activo' && emiteDeVerdad;
      // Con los cobros al día: una devolución de la última hora tiene que verse antes de facturar.
      await antesDeCerrar?.(cliente);
      const nov = await cerrarCliente(db, cliente, ajustes, hoy, resumen, real);
      if (nov.lineas.length) novedades.push({ cliente, nov, real });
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
    ...novedades.map(({ cliente, nov, real }) => `${cliente.nombre}${real ? '' : ' (simulación: no se emitió nada)'}\n${nov.lineas.map((l) => `- ${l}`).join('\n')}`),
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
  if (enviados === contadores.length) {
    if (marcar.length) await db.update(movimientos).set({ escalado: new Date() }).where(inArray(movimientos.id, marcar));
    for (const { id, hasta } of novedades.flatMap(({ nov }) => nov.devoluciones)) {
      await db.update(movimientos).set({ devolucionAvisada: hasta.toFixed(2) }).where(eq(movimientos.id, id));
    }
  }
  return resumen;
}
