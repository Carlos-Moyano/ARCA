'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../../../lib/db/index';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { conexionDe, configMp, tokenDe } from '../../../../lib/mercadopago/conexion';
import { MercadoPago } from '../../../../lib/mercadopago/client';
import { importarMovimientos } from '../../../../lib/mercadopago/movimientos';

export async function actualizarCobrosAccion(clienteId: number) {
  await exigirUsuario(['contador', 'colaborador']);
  const db = await obtenerDb();
  const config = configMp();
  const conexion = await conexionDe(db, clienteId);
  const volver = (tipo: 'ok' | 'error', mensaje: string): never =>
    redirect(`/clientes/${clienteId}/cobros?${tipo}=${encodeURIComponent(mensaje)}`);
  if (!config || conexion?.estado !== 'ok') volver('error', 'Mercado Pago no está conectado');
  let nuevos = 0;
  try {
    ({ nuevos } = await importarMovimientos(db, clienteId, new MercadoPago(tokenDe(conexion!, config!))));
  } catch (e) {
    volver('error', `No se pudo consultar Mercado Pago: ${(e as Error).message}`);
  }
  revalidatePath(`/clientes/${clienteId}/cobros`);
  volver('ok', `${nuevos} cobros nuevos`);
}
