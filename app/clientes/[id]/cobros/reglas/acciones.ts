'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../../lib/db/index';
import { clientes, type TipoCobro } from '../../../../../lib/db/schema';
import { registrar } from '../../../../../lib/auditoria';
import { exigirUsuario } from '../../../../../lib/web/sesion';
import { guardarCierre } from '../../../../../lib/mercadopago/cierre';
import { agregarRemitente, guardarAjustes, quitarRemitente, reaplicar } from '../../../../../lib/mercadopago/reglas';

const TIPOS: TipoCobro[] = ['qr', 'point', 'link', 'transferencia', 'cvu', 'otro'];

/** Solo el contador cambia las reglas de un cliente. */
async function preparar(clienteId: number) {
  const u = await exigirUsuario(['contador']);
  const db = await obtenerDb();
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) redirect('/');
  const volver = (tipo: 'ok' | 'error', mensaje: string): never =>
    redirect(`/clientes/${clienteId}/cobros/reglas?${tipo}=${encodeURIComponent(mensaje)}`);
  return { u, db, cliente, volver };
}

/** Corre el cambio; si falla, vuelve a la pantalla con el motivo. */
async function intentar(cambio: Promise<unknown>, volver: (t: 'ok' | 'error', m: string) => never) {
  try {
    await cambio;
  } catch (e) {
    volver('error', (e as Error).message);
  }
}

export async function guardarAjustesAccion(clienteId: number, datos: FormData) {
  const { u, db, cliente, volver } = await preparar(clienteId);
  const minimo = String(datos.get('montoMinimo') ?? '').trim().replace(/\./g, '').replace(',', '.');
  const montoMinimo = minimo === '' ? null : Number(minimo);
  if (montoMinimo !== null && (!Number.isFinite(montoMinimo) || montoMinimo < 0)) volver('error', 'El monto mínimo tiene que ser un número');
  const tiposVenta = TIPOS.filter((t) => datos.get(`tipo_${t}`) === 'on');
  await intentar(guardarAjustes(db, clienteId, { montoMinimo, tiposVenta }), volver);
  await registrar(db, { usuarioId: u.id, accion: 'reglas_cobros.ajustes', entidad: 'cliente', entidadId: clienteId, detalle: { montoMinimo, tiposVenta } });
  const cambiados = await reaplicar(db, clienteId, cliente.cuit);
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver('ok', `Ajustes guardados. ${cambiados} cobros cambiaron de clasificación.`);
}

export async function agregarRemitenteAccion(clienteId: number, datos: FormData) {
  const { u, db, cliente, volver } = await preparar(clienteId);
  const r = {
    documento: String(datos.get('documento') ?? ''),
    nombre: String(datos.get('nombre') ?? ''),
    motivo: String(datos.get('motivo') ?? ''),
  };
  await intentar(agregarRemitente(db, clienteId, r), volver);
  await registrar(db, { usuarioId: u.id, accion: 'reglas_cobros.remitente_agregado', entidad: 'cliente', entidadId: clienteId, detalle: r });
  const cambiados = await reaplicar(db, clienteId, cliente.cuit);
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver('ok', `Remitente agregado. ${cambiados} cobros cambiaron de clasificación.`);
}

export async function quitarRemitenteAccion(clienteId: number, remitenteId: number) {
  const { u, db, cliente, volver } = await preparar(clienteId);
  await quitarRemitente(db, clienteId, remitenteId);
  await registrar(db, { usuarioId: u.id, accion: 'reglas_cobros.remitente_quitado', entidad: 'cliente', entidadId: clienteId, detalle: { remitenteId } });
  const cambiados = await reaplicar(db, clienteId, cliente.cuit);
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver('ok', `Remitente quitado. ${cambiados} cobros cambiaron de clasificación.`);
}

export async function guardarCierreAccion(clienteId: number, datos: FormData) {
  const { db, u, volver } = await preparar(clienteId);
  const modoElegido = String(datos.get("cierre"));
  const cierre = modoElegido === "activo" || modoElegido === "simulacion" ? modoElegido : "apagado";
  await intentar(
    guardarCierre(db, clienteId, { cierre, horaCierre: Number(datos.get("hora")), facturaGlobal: datos.get("global") === "on", enviarFactura: datos.get("enviar") === "on", simulados: datos.get("simulados") === "emitir" ? "emitir" : datos.get("simulados") === "descartar" ? "descartar" : undefined }, u.id),
    volver,
  );
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver(
    "ok",
    cierre === "activo"
      ? "Cierre diario activado: desde la hora elegida se factura lo que el cliente confirme."
      : cierre === "simulacion"
        ? "Simulación activada: cada día se anota lo que se habría facturado, sin emitir nada."
        : "Cierre diario apagado: no se factura nada solo.",
  );
}
