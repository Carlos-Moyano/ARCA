import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { crear, type Db } from '../lib/db/index';
import { auditoria, intentosLogin, sesiones, usuarios } from '../lib/db/schema';
import {
  cambiarActivo,
  cambiarClave,
  hashearClave,
  iniciarSesion,
  limpiarSesionesVencidas,
  restablecerClave,
  usuarioDeSesion,
} from '../lib/auth';
import { BLOQUEO_MS, DemasiadosIntentos, MAX_FALLOS, VENTANA_MS, anotarFallo, limpiarIntentosViejos } from '../lib/limite';

const CLAVE = 'una-clave-larga-y-correcta';
const T0 = new Date('2026-12-15T12:00:00Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

let db: Db;
let contadorId: number;

async function usuario(email: string, extra: Partial<typeof usuarios.$inferInsert> = {}) {
  const [u] = await db
    .insert(usuarios)
    .values({ email, nombre: email, rol: 'contador', hashClave: await hashearClave(CLAVE), ...extra })
    .returning();
  return u!;
}
const fallar = (email: string, ahora = T0) => iniciarSesion(db, email, 'clave-equivocada', ahora);

beforeEach(async () => {
  db = await crear('memory://');
  contadorId = (await usuario('contador@example.test')).id;
});

describe('límite de intentos de inicio de sesión', () => {
  it('después de varios fallos la cuenta se bloquea, aunque la clave sea la correcta', async () => {
    for (let i = 0; i < MAX_FALLOS; i++) expect(await fallar('contador@example.test')).toBeNull();
    await expect(iniciarSesion(db, 'contador@example.test', CLAVE, T0)).rejects.toBeInstanceOf(DemasiadosIntentos);
    expect(await db.select().from(sesiones)).toEqual([]);
    // El bloqueo queda en la auditoría.
    expect((await db.select().from(auditoria).where(eq(auditoria.accion, 'login.bloqueado'))).length).toBe(1);
  });

  it('pasado el bloqueo se puede volver a entrar', async () => {
    for (let i = 0; i < MAX_FALLOS; i++) await fallar('contador@example.test');
    await expect(iniciarSesion(db, 'contador@example.test', CLAVE, min(5))).rejects.toBeInstanceOf(DemasiadosIntentos);
    const token = await iniciarSesion(db, 'contador@example.test', CLAVE, new Date(T0.getTime() + BLOQUEO_MS + 1000));
    expect(token).toBeTruthy();
  });

  it('un inicio correcto borra los fallos anteriores', async () => {
    for (let i = 0; i < MAX_FALLOS - 1; i++) await fallar('contador@example.test');
    expect(await iniciarSesion(db, 'contador@example.test', CLAVE, T0)).toBeTruthy();
    for (let i = 0; i < MAX_FALLOS - 1; i++) await fallar('contador@example.test');
    expect(await iniciarSesion(db, 'contador@example.test', CLAVE, T0)).toBeTruthy();
  });

  it('los fallos de una ventana vencida no suman', async () => {
    for (let i = 0; i < MAX_FALLOS - 1; i++) await fallar('contador@example.test');
    await fallar('contador@example.test', new Date(T0.getTime() + VENTANA_MS + 1000));
    expect(await iniciarSesion(db, 'contador@example.test', CLAVE, new Date(T0.getTime() + VENTANA_MS + 2000))).toBeTruthy();
  });

  it('un email que no existe se cuenta y se bloquea igual: no se distingue de uno que sí existe', async () => {
    for (let i = 0; i < MAX_FALLOS; i++) expect(await fallar('nadie@example.test')).toBeNull();
    await expect(iniciarSesion(db, 'nadie@example.test', CLAVE, T0)).rejects.toBeInstanceOf(DemasiadosIntentos);
    await expect(iniciarSesion(db, 'NADIE@example.test ', CLAVE, T0)).rejects.toBeInstanceOf(DemasiadosIntentos); // mayúsculas y espacios
  });

  it('intentos a la vez no se cuentan de menos', async () => {
    await Promise.all(Array.from({ length: MAX_FALLOS + 2 }, () => anotarFallo(db, 'contador@example.test', T0)));
    await expect(iniciarSesion(db, 'contador@example.test', CLAVE, T0)).rejects.toBeInstanceOf(DemasiadosIntentos);
  });

  it('el bloqueo de una cuenta no afecta a las demás', async () => {
    await usuario('otro@example.test');
    for (let i = 0; i < MAX_FALLOS; i++) await fallar('contador@example.test');
    expect(await iniciarSesion(db, 'otro@example.test', CLAVE, T0)).toBeTruthy();
  });

  it('se limpia lo viejo', async () => {
    await anotarFallo(db, 'a@example.test', T0);
    for (let i = 0; i < MAX_FALLOS; i++) await anotarFallo(db, 'b@example.test', T0);
    await limpiarIntentosViejos(db, min(20)); // a: ventana vencida; b: bloqueada hasta el minuto 15, ya terminó
    expect(await db.select().from(intentosLogin)).toEqual([]);
    for (let i = 0; i < MAX_FALLOS; i++) await anotarFallo(db, 'b@example.test', min(30));
    await limpiarIntentosViejos(db, min(31)); // sigue bloqueada
    expect(await db.select().from(intentosLogin)).toHaveLength(1);
  });

  it('se borran las sesiones vencidas', async () => {
    const token = await iniciarSesion(db, 'contador@example.test', CLAVE, T0);
    expect(token).toBeTruthy();
    await limpiarSesionesVencidas(db, new Date(T0.getTime() + 40 * 86_400_000));
    expect(await db.select().from(sesiones)).toEqual([]);
  });
});

describe('cambiar la contraseña', () => {
  it('pide la actual, exige una nueva decente y cierra las otras sesiones', async () => {
    const a = (await iniciarSesion(db, 'contador@example.test', CLAVE, T0))!;
    const b = (await iniciarSesion(db, 'contador@example.test', CLAVE, T0))!;
    await expect(cambiarClave(db, contadorId, 'no-es-esta', 'otra-clave-larga-1', a)).rejects.toThrow('actual no es correcta');
    await expect(cambiarClave(db, contadorId, CLAVE, 'corta', a)).rejects.toThrow('al menos 10');
    await expect(cambiarClave(db, contadorId, CLAVE, CLAVE, a)).rejects.toThrow('distinta');

    await cambiarClave(db, contadorId, CLAVE, 'otra-clave-larga-1', a);
    expect(await usuarioDeSesion(db, a)).not.toBeNull();
    expect(await usuarioDeSesion(db, b)).toBeNull();
    expect(await iniciarSesion(db, 'contador@example.test', CLAVE, T0)).toBeNull();
    expect(await iniciarSesion(db, 'contador@example.test', 'otra-clave-larga-1', T0)).toBeTruthy();
  });

  it('al cambiarla se levanta la obligación de cambiarla', async () => {
    const u = await usuario('nuevo@example.test', { cambiarClave: true });
    const token = (await iniciarSesion(db, u.email, CLAVE, T0))!;
    expect((await usuarioDeSesion(db, token))!.cambiarClave).toBe(true);
    await cambiarClave(db, u.id, CLAVE, 'mi-clave-propia-1', token);
    expect((await usuarioDeSesion(db, token))!.cambiarClave).toBe(false);
  });
});

describe('restablecer y dar de baja', () => {
  it('restablecer genera otra clave, cierra las sesiones y obliga a cambiarla', async () => {
    const otro = await usuario('otro@example.test');
    const token = (await iniciarSesion(db, otro.email, CLAVE, T0))!;
    const nueva = await restablecerClave(db, otro.id, contadorId);
    expect(nueva.length).toBeGreaterThanOrEqual(10);
    expect(await usuarioDeSesion(db, token)).toBeNull();
    expect(await iniciarSesion(db, otro.email, CLAVE, T0)).toBeNull();
    const nuevo = (await iniciarSesion(db, otro.email, nueva, T0))!;
    expect((await usuarioDeSesion(db, nuevo))!.cambiarClave).toBe(true);
  });

  it('restablecer también levanta el bloqueo de esa cuenta', async () => {
    const otro = await usuario('otro@example.test');
    for (let i = 0; i < MAX_FALLOS; i++) await fallar(otro.email);
    const nueva = await restablecerClave(db, otro.id, contadorId);
    expect(await iniciarSesion(db, otro.email, nueva, T0)).toBeTruthy();
  });

  it('dar de baja cierra las sesiones y no deja entrar; no se puede dar de baja al último contador ni a uno mismo', async () => {
    const otro = await usuario('otro@example.test', { rol: 'colaborador' });
    const token = (await iniciarSesion(db, otro.email, CLAVE, T0))!;
    await cambiarActivo(db, otro.id, false, contadorId);
    expect(await usuarioDeSesion(db, token)).toBeNull();
    expect(await iniciarSesion(db, otro.email, CLAVE, T0)).toBeNull();
    await cambiarActivo(db, otro.id, true, contadorId);
    expect(await iniciarSesion(db, otro.email, CLAVE, T0)).toBeTruthy();

    await expect(cambiarActivo(db, contadorId, false, contadorId)).rejects.toThrow('tu propio usuario');
    const segundo = await usuario('segundo@example.test');
    await expect(cambiarActivo(db, contadorId, false, segundo.id)).resolves.toBeUndefined(); // queda el segundo
    await expect(cambiarActivo(db, segundo.id, false, contadorId)).rejects.toThrow('al menos un contador');
  });
});
