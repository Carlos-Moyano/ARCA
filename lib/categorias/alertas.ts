/**
 * Avisos por mail cuando un cliente llega al 75%, 90% o 100% del tope de su categoría.
 * Cada aviso sale una sola vez por cliente, categoría, escala y destinatario.
 */
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { alertas, configuracion, usuarios } from '../db/schema';
import { tableroClientes } from '../consultas';
import { fechaArca } from '../arca/wsfe';
import { registrar } from '../auditoria';
import { formatearCuit } from '../cuit';
import { pesos } from '../facturacion/pdf';
import type { EnviarMail, Mail } from '../mail';
import { escalaVigente, parametrosDe } from './escalas';

export const UMBRALES = [75, 90, 100] as const;
export type Umbral = (typeof UMBRALES)[number];

const CLAVE_ULTIMO_DIA = 'avisos.ultimo_dia';
/** Los mails salen a partir de esta hora de Argentina. */
const HORA_DE_ENVIO = 9;

export function esHoraDeEnviar(ahora: Date): boolean {
  const hora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }).format(ahora);
  return Number(hora) >= HORA_DE_ENVIO;
}

/** El umbral más alto alcanzado; null si está por debajo del 75%. */
export function umbralAlcanzado(porcentaje: number): Umbral | null {
  return UMBRALES.filter((u) => porcentaje >= u).at(-1) ?? null;
}

interface Situacion {
  nombre: string;
  cuit: string;
  categoria: string;
  tope: number;
  facturado: number;
  porcentaje: number;
}

const porciento = (n: number) => `${n.toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`;

function resumen(s: Situacion) {
  const resto = s.tope - s.facturado;
  return resto >= 0 ? `Quedan ${pesos(resto)}.` : `El tope está superado en ${pesos(-resto)}.`;
}

export function mailAlCliente(s: Situacion): Pick<Mail, 'asunto' | 'texto'> {
  const superado = s.facturado > s.tope;
  return {
    asunto: superado
      ? `Monotributo: superaste el tope de tu categoría ${s.categoria}`
      : `Monotributo: ya usaste el ${porciento(s.porcentaje)} del tope de tu categoría ${s.categoria}`,
    texto: [
      'Hola:',
      `En los últimos 12 meses tenés facturado ${pesos(s.facturado)}, el ${porciento(s.porcentaje)} del tope de la categoría ${s.categoria} (${pesos(s.tope)}). ${resumen(s)}`,
      superado
        ? 'Comunicate con el estudio para ver cómo seguir.'
        : 'Tenelo presente antes de tus próximas ventas. Si esperás facturar bastante más, avisale al estudio.',
      'Podés responder este mail.',
    ].join('\n\n'),
  };
}

export function mailAlContador(s: Situacion, emailCliente: string | null): Pick<Mail, 'asunto' | 'texto'> {
  return {
    asunto: `${s.nombre}: ${porciento(s.porcentaje)} del tope (categoría ${s.categoria})`,
    texto: [
      `${s.nombre} (CUIT ${formatearCuit(s.cuit)}) lleva facturado ${pesos(s.facturado)} en 12 meses: el ${porciento(s.porcentaje)} del tope de la categoría ${s.categoria} (${pesos(s.tope)}). ${resumen(s)}`,
      emailCliente
        ? `El aviso al cliente va a ${emailCliente}.`
        : 'El cliente no tiene mail cargado: no recibe el aviso.',
    ].join('\n\n'),
  };
}

export interface ResultadoAvisos {
  enviados: number;
  fallidos: number;
}

/** Revisa toda la cartera y manda los avisos que todavía no salieron. */
export async function revisarTopes(
  db: Db,
  enviar: EnviarMail,
  ahora = new Date(),
  pausaMs = 600, // Resend limita los pedidos por segundo
): Promise<ResultadoAvisos> {
  const escala = escalaVigente(ahora).vigenteDesde;
  const contadores = (
    await db
      .select({ email: usuarios.email })
      .from(usuarios)
      .where(and(eq(usuarios.rol, 'contador'), eq(usuarios.activo, true)))
  ).map((u) => u.email);
  const resultado = { enviados: 0, fallidos: 0 };

  for (const { cliente, facturado12m } of await tableroClientes(db, ahora)) {
    const parametros = parametrosDe(cliente.categoria, ahora);
    if (!parametros) continue;
    const porcentaje = (facturado12m / parametros.ingresosBrutos) * 100;
    const umbral = umbralAlcanzado(porcentaje);
    if (!umbral) continue;

    const situacion: Situacion = {
      nombre: cliente.nombre,
      cuit: cliente.cuit,
      categoria: parametros.categoria,
      tope: parametros.ingresosBrutos,
      facturado: facturado12m,
      porcentaje,
    };
    const previas = await db
      .select()
      .from(alertas)
      .where(and(eq(alertas.clienteId, cliente.id), eq(alertas.categoria, parametros.categoria), eq(alertas.escala, escala)));

    const envios = [
      ...contadores.map((para) => ({ para, ...mailAlContador(situacion, cliente.email), responderA: undefined })),
      ...(cliente.email && !contadores.includes(cliente.email) ? [{ para: cliente.email, ...mailAlCliente(situacion), responderA: contadores }] : []),
    ];
    for (const envio of envios) {
      // Si ya se le avisó este umbral o uno más alto, no se repite.
      if (previas.some((a) => a.destinatario === envio.para && a.umbral >= umbral)) continue;
      const huella = createHash('sha256').update(envio.para).digest('hex').slice(0, 16);
      try {
        await enviar({ ...envio, claveIdempotencia: `tope/${cliente.id}/${parametros.categoria}/${escala}/${umbral}/${huella}` });
      } catch (e) {
        resultado.fallidos++;
        console.error(`No se pudo mandar el aviso de tope del cliente ${cliente.id}: ${(e as Error).message}`);
        continue;
      }
      await db
        .insert(alertas)
        .values({ clienteId: cliente.id, umbral, categoria: parametros.categoria, escala, destinatario: envio.para })
        .onConflictDoNothing();
      await registrar(db, { accion: 'alerta.tope_enviada', entidad: 'cliente', entidadId: cliente.id, detalle: { umbral, destinatario: envio.para } });
      resultado.enviados++;
      if (pausaMs) await new Promise((r) => setTimeout(r, pausaMs));
    }
  }
  return resultado;
}

/**
 * Lo llama el cron cada 10 minutos; revisa los topes una sola vez por día, desde las 9.
 * null si hoy no toca. Lo que falla se vuelve a intentar al día siguiente.
 */
export async function avisosDelDia(db: Db, enviar: EnviarMail, ahora = new Date(), pausaMs?: number) {
  if (!esHoraDeEnviar(ahora)) return null;
  const hoy = fechaArca(ahora);
  const [ultimo] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_ULTIMO_DIA));
  // Se compara como texto: la columna es JSON y según el driver vuelve como número.
  if (String(ultimo?.valor) === hoy) return null;
  const resultado = await revisarTopes(db, enviar, ahora, pausaMs);
  await db
    .insert(configuracion)
    .values({ clave: CLAVE_ULTIMO_DIA, valor: hoy })
    .onConflictDoUpdate({ target: configuracion.clave, set: { valor: hoy, actualizado: new Date() } });
  return resultado;
}
