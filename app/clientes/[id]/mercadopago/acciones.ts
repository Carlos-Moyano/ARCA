'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../../../lib/db/index';
import { exigirAccesoCliente, exigirUsuario } from '../../../../lib/web/sesion';
import { confirmarCuenta, desconectar } from '../../../../lib/mercadopago/conexion';

export async function desconectarMpAccion(clienteId: number) {
  const u = await exigirAccesoCliente(clienteId);
  await desconectar(await obtenerDb(), clienteId, u.id);
  revalidatePath(`/clientes/${clienteId}`);
  redirect(`/clientes/${clienteId}?ok=${encodeURIComponent('Mercado Pago desconectado')}`);
}

/** El contador confirma que la cuenta conectada es del cliente (Mercado Pago no informó su documento). */
export async function confirmarCuentaMpAccion(clienteId: number) {
  const u = await exigirUsuario(['contador']);
  await confirmarCuenta(await obtenerDb(), clienteId, u.id);
  revalidatePath(`/clientes/${clienteId}`);
  redirect(`/clientes/${clienteId}?ok=${encodeURIComponent('Cuenta de Mercado Pago confirmada')}`);
}
