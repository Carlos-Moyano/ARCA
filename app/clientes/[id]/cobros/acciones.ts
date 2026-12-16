'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { obtenerDb } from '../../../../lib/db/index';
import { exigirUsuario } from '../../../../lib/web/sesion';
import { conexionDe, configMp, tokenDe } from '../../../../lib/mercadopago/conexion';
import { MercadoPago } from '../../../../lib/mercadopago/client';
import { importarMovimientos } from '../../../../lib/mercadopago/movimientos';
import { emitirNotaDeCredito } from '../../../../lib/mercadopago/devoluciones';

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

/** El contador emite la nota de crédito que la app propuso por una devolución. */
export async function emitirNotaDeCreditoAccion(clienteId: number, movimientoId: number) {
  const u = await exigirUsuario(['contador']);
  const volver = (tipo: 'ok' | 'error', mensaje: string): never =>
    redirect(`/clientes/${clienteId}/cobros?${tipo}=${encodeURIComponent(mensaje)}`);
  try {
    const { importe } = await emitirNotaDeCredito(await obtenerDb(), clienteId, movimientoId, u.id);
    revalidatePath(`/clientes/${clienteId}/cobros`);
    volver('ok', `Nota de crédito por ${importe.toLocaleString('es-AR', { minimumFractionDigits: 2 })} en cola: sale en la próxima pasada de emisión.`);
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith('NEXT_REDIRECT')) throw e;
    volver('error', (e as Error).message);
  }
}
