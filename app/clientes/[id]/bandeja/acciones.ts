'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../../../lib/db/index';
import { exigirAccesoCliente } from '../../../../lib/web/sesion';
import { confirmar, confirmarPropuestas } from '../../../../lib/mercadopago/bandeja';

const volver = (clienteId: number, tipo: 'ok' | 'error', mensaje: string): never =>
  redirect(`/clientes/${clienteId}/bandeja?${tipo}=${encodeURIComponent(mensaje)}`);

/** El cliente (o el estudio) confirma un cobro como venta o lo descarta con su motivo. */
export async function confirmarCobroAccion(clienteId: number, movimientoId: number, datos: FormData) {
  const u = await exigirAccesoCliente(clienteId);
  const db = await obtenerDb();
  const decision = datos.get('decision');
  try {
    await confirmar(
      db,
      clienteId,
      movimientoId,
      decision === 'venta' ? { estado: 'venta' } : { estado: 'no_venta', motivo: String(datos.get('motivo') ?? '') },
      u.id,
    );
  } catch (e) {
    volver(clienteId, 'error', (e as Error).message);
  }
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath(`/clientes/${clienteId}/cobros`);
  redirect(`/clientes/${clienteId}/bandeja`);
}

export async function confirmarPropuestasAccion(clienteId: number) {
  const u = await exigirAccesoCliente(clienteId);
  const n = await confirmarPropuestas(await obtenerDb(), clienteId, u.id);
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver(clienteId, 'ok', n === 1 ? 'Confirmaste 1 cobro' : `Confirmaste ${n} cobros`);
}
