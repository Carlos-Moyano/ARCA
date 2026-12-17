'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z, ZodError } from 'zod';
import { obtenerDb } from '../../lib/db/index';
import { exigirAccesoCliente, exigirUsuario } from '../../lib/web/sesion';
import { actualizarCliente, crearCliente, verificarDelegacion } from '../../lib/clientes';
import { crearComprobante } from '../../lib/facturacion/nuevo-comprobante';
import { procesarCola } from '../../lib/facturacion/emision';
import { TIPO_CBTE } from '../../lib/arca/wsfe';
import { configArca, wsfeDeLaApp } from '../../lib/arca/servicio';
import { consultarPadron } from '../../lib/arca/padron';
import { enviarComprobante, enviarFacturasPendientes } from '../../lib/facturacion/envio';
import { sincronizarCliente } from '../../lib/facturacion/sincronizacion';
import { enviadorDeMail } from '../../lib/mail';

const SIN_ARCA = 'Falta el certificado de ARCA: cargalo en Configuración.';

function mensajeDe(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => i.message).join(' · ');
  return (e as Error)?.message ?? String(e);
}

function volver(ruta: string, tipo: 'ok' | 'error', mensaje: string): never {
  redirect(`${ruta}?${tipo}=${encodeURIComponent(mensaje)}`);
}

const datosDe = (form: FormData) => Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));

export async function crearClienteAccion(form: FormData) {
  const u = await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  let id: number;
  try {
    id = (await crearCliente(db, datosDe(form) as never, u.id)).id;
  } catch (e) {
    volver('/clientes/nuevo', 'error', mensajeDe(e));
  }
  redirect(`/clientes/${id}?ok=${encodeURIComponent('Cliente creado. Ahora pedile que delegue la facturación y verificala.')}`);
}

export async function actualizarClienteAccion(id: number, form: FormData) {
  const u = await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  try {
    await actualizarCliente(db, id, datosDe(form) as never, u.id);
  } catch (e) {
    volver(`/clientes/${id}`, 'error', mensajeDe(e));
  }
  revalidatePath(`/clientes/${id}`);
  volver(`/clientes/${id}`, 'ok', 'Datos actualizados');
}

/** Completa nombre, domicilio, categoría y actividad desde la constancia de inscripción. */
export async function completarDesdePadronAccion(id: number, cuit: string) {
  await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  const config = await configArca(db);
  if (!config) volver(`/clientes/${id}`, 'error', SIN_ARCA);
  try {
    const p = await consultarPadron(config, cuit);
    const { clientes } = await import('../../lib/db/schema');
    const { and, eq, isNull } = await import('drizzle-orm');
    await db
      .update(clientes)
      .set({
        nombre: p.nombre || undefined,
        domicilio: p.domicilioFiscal ?? undefined,
        categoria: p.monotributo?.categoria || undefined,
        actividad: p.monotributo?.actividad ?? undefined,
      })
      .where(eq(clientes.id, id));
    // El alta se completa solo si está vacía: una carga manual no se pisa.
    if (p.monotributo?.alta) {
      await db
        .update(clientes)
        .set({ altaMonotributo: p.monotributo.alta })
        .where(and(eq(clientes.id, id), isNull(clientes.altaMonotributo)));
    }
    if (!p.monotributo) volver(`/clientes/${id}`, 'error', 'Datos actualizados, pero el CUIT no figura como monotributista.');
  } catch (e) {
    if ((e as { digest?: string })?.digest?.startsWith('NEXT_REDIRECT')) throw e;
    volver(`/clientes/${id}`, 'error', `No se pudo consultar el padrón: ${mensajeDe(e)}`);
  }
  volver(`/clientes/${id}`, 'ok', 'Datos completados desde ARCA');
}

export async function verificarDelegacionAccion(id: number) {
  await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  if (!wsfe) volver(`/clientes/${id}`, 'error', SIN_ARCA);
  const r = await verificarDelegacion(db, wsfe, id);
  volver(`/clientes/${id}`, r.estado === 'ok' ? 'ok' : 'error', r.detalle);
}

export async function emitirAccion(clienteId: number, form: FormData) {
  const u = await exigirAccesoCliente(clienteId);
  // Anular una factura es una decisión del contador: el cliente y el colaborador no emiten notas de crédito.
  if (Number(form.get('tipo')) === TIPO_CBTE.notaCreditoC && u.rol !== 'contador') {
    volver(`/clientes/${clienteId}`, 'error', 'Las notas de crédito las emite el contador');
  }
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  if (!wsfe) volver(`/clientes/${clienteId}`, 'error', SIN_ARCA);
  let nuevo: Awaited<ReturnType<typeof crearComprobante>>;
  try {
    nuevo = await crearComprobante(db, { ...datosDe(form), clienteId } as never, u.id);
  } catch (e) {
    volver(`/clientes/${clienteId}`, 'error', mensajeDe(e));
  }
  // Solo la cola de este cliente: cada uno procesa lo suyo, y el resto lo hace el cron.
  const r = await procesarCola(db, wsfe, 50, clienteId);
  let envio = '';
  if (nuevo.receptorEmail) {
    const enviar = enviadorDeMail();
    if (!enviar) envio = '. El mail no salió: falta configurar los avisos por mail';
    else {
      const m = await enviarFacturasPendientes(db, enviar, { id: nuevo.id });
      if (m.enviados) envio = ' y enviado al comprador';
      else if (m.fallidos) envio = '. El mail al comprador falló: mirá el detalle en la lista';
    }
  }
  revalidatePath(`/clientes/${clienteId}`);
  if (r.emitidos > 0 || r.recuperados > 0) volver(`/clientes/${clienteId}`, 'ok', `Comprobante emitido${envio}`);
  if (r.ocupada) volver(`/clientes/${clienteId}`, 'ok', 'El comprobante quedó en la cola: hay otra emisión en marcha y sale en los próximos minutos.');
  volver(
    `/clientes/${clienteId}`,
    'error',
    'El comprobante quedó en la cola sin emitirse todavía. Mirá el detalle en la lista; si ARCA estaba caído, se reintenta solo.',
  );
}

export async function enviarComprobanteAccion(clienteId: number, comprobanteId: number, form: FormData) {
  const u = await exigirAccesoCliente(clienteId);
  const enviar = enviadorDeMail();
  if (!enviar) volver(`/clientes/${clienteId}`, 'error', 'Falta configurar los avisos por mail');
  const para = String(form.get('email') ?? '').trim();
  if (!z.email().safeParse(para).success) volver(`/clientes/${clienteId}`, 'error', 'El mail no es válido');
  const db = await obtenerDb();
  try {
    await enviarComprobante(db, enviar, { id: comprobanteId, clienteId, para, usuarioId: u.id });
  } catch (e) {
    volver(`/clientes/${clienteId}`, 'error', `No se pudo mandar: ${mensajeDe(e)}`);
  }
  revalidatePath(`/clientes/${clienteId}`);
  volver(`/clientes/${clienteId}`, 'ok', 'Comprobante enviado');
}

export async function sincronizarArcaAccion(clienteId: number) {
  await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  if (!wsfe) volver(`/clientes/${clienteId}`, 'error', SIN_ARCA);
  let r: Awaited<ReturnType<typeof sincronizarCliente>>;
  try {
    r = await sincronizarCliente(db, wsfe, clienteId);
  } catch (e) {
    volver(`/clientes/${clienteId}`, 'error', `No se pudo consultar ARCA: ${mensajeDe(e)}`);
  }
  revalidatePath(`/clientes/${clienteId}`);
  volver(
    `/clientes/${clienteId}`,
    'ok',
    `Se trajeron ${r.nuevos} comprobantes de ARCA.${r.completo ? '' : ' Quedan más: se completan solos en los próximos minutos.'}`,
  );
}

export async function reintentarColaAccion(clienteId: number) {
  await exigirAccesoCliente(clienteId);
  const db = await obtenerDb();
  const wsfe = await wsfeDeLaApp(db);
  if (!wsfe) volver(`/clientes/${clienteId}`, 'error', SIN_ARCA);
  const r = await procesarCola(db, wsfe, 50, clienteId);
  if (r.ocupada) volver(`/clientes/${clienteId}`, 'ok', 'Ya hay una pasada de la cola en marcha: probá de nuevo en unos minutos.');
  volver(`/clientes/${clienteId}`, 'ok', `Cola procesada: ${r.emitidos} emitidos, ${r.recuperados} recuperados, ${r.rechazados} rechazados, ${r.conError} con error.`);
}

/** Alta rápida: con el CUIT, trae los datos del padrón de ARCA y crea el cliente. */
export async function crearDesdePadronAccion(form: FormData) {
  const u = await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  const config = await configArca(db);
  if (!config) volver('/clientes/nuevo', 'error', SIN_ARCA);
  const cuit = String(form.get('cuit') ?? '').replace(/\D/g, '');
  let id: number;
  let aviso = 'Cliente creado con los datos de ARCA. Ahora pedile que delegue la facturación y verificala.';
  try {
    const p = await consultarPadron(config, cuit);
    if (!p.monotributo) aviso = 'Cliente creado, pero en ARCA no figura como monotributista: revisá los datos.';
    const nuevo = await crearCliente(
      db,
      {
        cuit,
        nombre: p.nombre || cuit,
        domicilio: p.domicilioFiscal ?? '',
        categoria: p.monotributo?.categoria ?? '',
        actividad: p.monotributo?.actividad ?? '',
        altaMonotributo: p.monotributo?.alta,
      },
      u.id,
    );
    id = nuevo.id;
  } catch (e) {
    volver('/clientes/nuevo', 'error', `No se pudo crear desde ARCA: ${mensajeDe(e)}. Podés cargarlo a mano abajo.`);
  }
  redirect(`/clientes/${id}?ok=${encodeURIComponent(aviso)}`);
}
