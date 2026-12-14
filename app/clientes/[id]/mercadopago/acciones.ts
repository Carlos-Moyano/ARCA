'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../../../lib/db/index';
import { exigirAccesoCliente } from '../../../../lib/web/sesion';
import { desconectar } from '../../../../lib/mercadopago/conexion';

export async function desconectarMpAccion(clienteId: number) {
  const u = await exigirAccesoCliente(clienteId);
  await desconectar(await obtenerDb(), clienteId, u.id);
  revalidatePath(`/clientes/${clienteId}`);
  redirect(`/clientes/${clienteId}?ok=${encodeURIComponent('Mercado Pago desconectado')}`);
}
