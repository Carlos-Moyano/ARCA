'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../lib/db/index';
import { configuracion, usuarios, ROLES, type Rol } from '../../lib/db/schema';
import { exigirUsuario } from '../../lib/web/sesion';
import { generarClave, hashearClave } from '../../lib/auth';
import { CLAVE_LIMITE_CF } from '../../lib/facturacion/nuevo-comprobante';
import { registrar } from '../../lib/auditoria';
import { habilitarEmisionReal } from '../../lib/mercadopago/cierre';
import { enviadorDeMail } from '../../lib/mail';
import { validarCuit } from '../../lib/cuit';
import { CLAVE_CONFIG_CERTIFICADO, generarPedido, incorporarCertificado } from '../../lib/arca/certificado';
import { certificadoGuardado } from '../../lib/arca/servicio';

function volver(tipo: 'ok' | 'error', msg: string): never {
  redirect(`/configuracion?${tipo}=${encodeURIComponent(msg)}`);
}

export async function guardarLimiteAccion(form: FormData) {
  const u = await exigirUsuario(['contador']);
  const valor = Number(form.get('limite'));
  if (!Number.isFinite(valor) || valor <= 0) volver('error', 'Importe inválido');
  const db = await obtenerDb();
  await db
    .insert(configuracion)
    .values({ clave: CLAVE_LIMITE_CF, valor })
    .onConflictDoUpdate({ target: configuracion.clave, set: { valor, actualizado: new Date() } });
  await registrar(db, { usuarioId: u.id, accion: 'configuracion.limite_cf', entidad: 'configuracion', detalle: { valor } });
  volver('ok', 'Límite guardado');
}

export async function crearUsuarioAccion(form: FormData) {
  const u = await exigirUsuario(['contador']);
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const nombre = String(form.get('nombre') ?? '').trim();
  const rol = String(form.get('rol')) as Rol;
  const clienteId = form.get('clienteId') ? Number(form.get('clienteId')) : null;
  if (!email || !nombre || !ROLES.includes(rol)) volver('error', 'Completá nombre, email y rol');
  if (rol === 'cliente' && !clienteId) volver('error', 'Un usuario cliente tiene que estar asociado a un cliente');
  const db = await obtenerDb();
  const [existe] = await db.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.email, email));
  if (existe) volver('error', 'Ya existe un usuario con ese email');
  const clave = generarClave();
  const [nuevo] = await db
    .insert(usuarios)
    .values({ email, nombre, rol, clienteId: rol === 'cliente' ? clienteId : null, hashClave: await hashearClave(clave) })
    .returning();
  await registrar(db, { usuarioId: u.id, accion: 'usuario.creado', entidad: 'usuario', entidadId: nuevo!.id, detalle: { email, rol } });
  volver('ok', `Usuario creado. Contraseña inicial: ${clave} (se muestra una sola vez; pasásela por un canal privado).`);
}

export async function generarPedidoAccion(form: FormData) {
  const u = await exigirUsuario(['contador']);
  const secreto = process.env.APP_SECRET;
  if (!secreto) volver('error', 'Falta APP_SECRET en el servidor');
  const cuit = String(form.get('cuit') ?? '').replace(/\D/g, '');
  const nombre = String(form.get('nombre') ?? '').trim();
  const alias = String(form.get('alias') ?? '').trim();
  const ambiente = form.get('ambiente') === 'homologacion' ? 'homologacion' : 'produccion';
  if (!validarCuit(cuit)) volver('error', 'CUIT inválido');
  if (!nombre || !/^[A-Za-z0-9-]+$/.test(alias)) volver('error', 'Completá el nombre y un alias sin espacios');
  const pedido = generarPedido({ ambiente, cuit, nombre, alias }, secreto);
  const db = await obtenerDb();
  const anterior = await certificadoGuardado(db);
  // Si ya había un certificado activo, se conserva hasta que se cargue el nuevo.
  const valor = anterior?.certificadoPem ? { ...anterior, pendiente: pedido } : pedido;
  await guardarCertificado(db, valor);
  await registrar(db, { usuarioId: u.id, accion: 'arca.pedido_generado', entidad: 'configuracion', detalle: { ambiente, cuit, alias } });
  volver('ok', 'Pedido generado: copialo en ARCA y pegá acá el certificado que te devuelve.');
}

export async function cargarCertificadoAccion(form: FormData) {
  const u = await exigirUsuario(['contador']);
  const secreto = process.env.APP_SECRET;
  if (!secreto) volver('error', 'Falta APP_SECRET en el servidor');
  const db = await obtenerDb();
  const actual = await certificadoGuardado(db);
  const pedido = actual?.pendiente ?? actual;
  if (!pedido || pedido.certificadoPem) volver('error', 'No hay un pedido pendiente: generá uno primero');
  let nuevo: ReturnType<typeof incorporarCertificado>;
  try {
    nuevo = incorporarCertificado(pedido, String(form.get('certificado') ?? ''), secreto);
  } catch (e) {
    volver('error', (e as Error).message);
  }
  await guardarCertificado(db, nuevo);
  await registrar(db, { usuarioId: u.id, accion: 'arca.certificado_cargado', entidad: 'configuracion', detalle: { alias: nuevo.alias, ambiente: nuevo.ambiente, vence: nuevo.vence } });
  volver('ok', 'Certificado guardado. Recordá autorizar el alias a los servicios en ARCA.');
}

export async function probarMailAccion() {
  const u = await exigirUsuario(['contador']);
  const enviar = enviadorDeMail();
  if (!enviar) volver('error', 'Falta configurar RESEND_API_KEY y MAIL_REMITENTE en el servidor');
  try {
    await enviar({ para: u.email, asunto: 'Prueba de avisos', texto: 'Si te llegó este mail, los avisos de la app están bien configurados.' });
  } catch (e) {
    volver('error', (e as Error).message);
  }
  volver('ok', `Mail de prueba enviado a ${u.email}`);
}

async function guardarCertificado(db: Awaited<ReturnType<typeof obtenerDb>>, valor: object) {
  await db
    .insert(configuracion)
    .values({ clave: CLAVE_CONFIG_CERTIFICADO, valor })
    .onConflictDoUpdate({ target: configuracion.clave, set: { valor, actualizado: new Date() } });
}

export async function habilitarEmisionRealAccion(form: FormData) {
  const u = await exigirUsuario(['contador']);
  const habilitada = form.get('habilitada') === 'on';
  await habilitarEmisionReal(await obtenerDb(), habilitada, u.id);
  volver('ok', habilitada ? 'Emisión real desde los cobros habilitada.' : 'Emisión real desde los cobros deshabilitada: los clientes en "activo" solo simulan.');
}
