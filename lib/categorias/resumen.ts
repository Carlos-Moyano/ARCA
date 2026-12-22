/** Resumen semanal de la cartera, por mail a los contadores. */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { conexionesMp, configuracion, usuarios } from '../db/schema';
import { fechaArca } from '../arca/wsfe';
import { fechaLegible, pesos } from '../facturacion/pdf';
import type { EnviarMail, Mail } from '../mail';
import { cargarCruce } from '../mercadopago/cruce';
import { esHoraDeEnviar } from './alertas';
import { proximaRecategorizacion } from './ficha';
import { cargarCartera, filtrar, ordenar } from './tablero';

const CLAVE_RESUMEN = 'resumen.semanal';

type Cartera = Awaited<ReturnType<typeof cargarCartera>>;

/** El lunes (AAAAMMDD) de la semana de una fecha AAAAMMDD. */
export function lunesDe(dia: string): string {
  const d = new Date(Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(4, 6)) - 1, Number(dia.slice(6, 8))));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function seccion(titulo: string, lineas: string[]): string[] {
  return lineas.length ? [`${titulo} (${lineas.length})\n${lineas.map((l) => `- ${l}`).join('\n')}`] : [];
}

/** Los clientes con Mercado Pago a los que les entró bastante más de lo que facturaron. */
export async function brechasDeCartera(db: Db, cartera: Cartera, ahora = new Date()): Promise<string[]> {
  const conectados = new Set((await db.select({ id: conexionesMp.clienteId }).from(conexionesMp)).map((c) => c.id));
  const lineas: string[] = [];
  for (const { cliente } of cartera) {
    if (!conectados.has(cliente.id)) continue;
    const { total, hayBrecha, subio } = await cargarCruce(db, cliente.id, ahora);
    if (!hayBrecha) continue;
    lineas.push(
      `${cliente.nombre}: ${pesos(total!.sinFacturar)} más que lo facturado en ${total!.meses} mes(es) completo(s)${subio ? ', en aumento' : ''}`,
    );
  }
  return lineas;
}

export function armarResumen(cartera: Cartera, hoy: string, direccionApp?: string, brechas: string[] = []): Pick<Mail, 'asunto' | 'texto'> {
  const filas = ordenar(cartera, 'riesgo');
  const conMotivos = (f: Cartera[number]) =>
    `${f.cliente.nombre} (categoría ${f.cliente.categoria ?? '-'}): ${f.riesgo.motivos.join(' · ')}`;
  const deNivel = (nivel: string) => filas.filter((f) => f.riesgo.nivel === nivel);
  const altos = deNivel('rojo');
  const medios = deNivel('amarillo');

  const partes = [
    `Cartera al ${fechaLegible(hoy)}: ${filas.length} cliente(s) activo(s).`,
    ...seccion('Riesgo alto', altos.map(conMotivos)),
    ...seccion('Riesgo medio', medios.map(conMotivos)),
    ...seccion(
      `Cambian de categoría (vence el ${fechaLegible(proximaRecategorizacion(hoy).limite)})`,
      filtrar(filas, 'recategorizan').map((f) => `${f.cliente.nombre}: ${f.cliente.categoria} → ${f.riesgo.nuevaCategoria}`),
    ),
    ...seccion('Entró a Mercado Pago más de lo facturado', brechas),
    ...seccion('Falta subir el CSV de Mis Comprobantes', filtrar(filas, 'historial').map((f) => f.cliente.nombre)),
    ...seccion('Sin delegación verificada', filtrar(filas, 'delegacion').map((f) => f.cliente.nombre)),
    ...seccion(
      'Comprobantes a revisar',
      filas
        .filter((f) => f.problemas > 0 || f.pendientes > 0)
        .map((f) => `${f.cliente.nombre}: ${f.problemas} con error, ${f.pendientes} en cola`),
    ),
    ...seccion('Sin categoría cargada', filas.filter((f) => !f.cliente.categoria).map((f) => f.cliente.nombre)),
  ];
  if (partes.length === 1) partes.push('Sin novedades.');
  if (direccionApp) partes.push(`Ver el tablero: ${direccionApp}`);

  return {
    asunto: `Resumen de cartera al ${fechaLegible(hoy)}: ${altos.length} en riesgo alto, ${medios.length} en riesgo medio`,
    texto: partes.join('\n\n'),
  };
}

interface Marca {
  semana: string;
  enviados: string[];
  intento: string;
}

/**
 * Lo llama el cron. Manda el resumen una vez por semana, desde el lunes a las 9, a cada contador.
 * A quien le falló se le reintenta al día siguiente. null si no hay nada para mandar.
 */
export async function resumenDeLaSemana(db: Db, enviar: EnviarMail, ahora = new Date()) {
  if (!esHoraDeEnviar(ahora)) return null;
  const hoy = fechaArca(ahora);
  const semana = lunesDe(hoy);
  const [fila] = await db.select().from(configuracion).where(eq(configuracion.clave, CLAVE_RESUMEN));
  const anterior = fila?.valor as Marca | undefined;
  const marca: Marca = anterior && anterior.semana === semana ? anterior : { semana, enviados: [], intento: '' };
  if (marca.intento === hoy) return null;

  const contadores = await db
    .select({ email: usuarios.email })
    .from(usuarios)
    .where(and(eq(usuarios.rol, 'contador'), eq(usuarios.activo, true)));
  const faltan = contadores.map((u) => u.email).filter((e) => !marca.enviados.includes(e));
  if (!faltan.length) return null;

  const cartera = await cargarCartera(db, hoy);
  if (!cartera.length) return null;
  const mail = armarResumen(cartera, hoy, process.env.RENDER_EXTERNAL_URL, await brechasDeCartera(db, cartera, ahora));
  const resultado = { enviados: 0, fallidos: 0 };
  const enviados = [...marca.enviados];
  for (const para of faltan) {
    try {
      await enviar({ ...mail, para });
      enviados.push(para);
      resultado.enviados++;
    } catch (e) {
      resultado.fallidos++;
      console.error(`No se pudo mandar el resumen semanal: ${(e as Error).message}`);
    }
  }
  const valor: Marca = { semana, enviados, intento: hoy };
  await db
    .insert(configuracion)
    .values({ clave: CLAVE_RESUMEN, valor })
    .onConflictDoUpdate({ target: configuracion.clave, set: { valor, actualizado: new Date() } });
  return resultado;
}
