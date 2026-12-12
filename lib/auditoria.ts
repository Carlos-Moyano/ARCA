import type { Db } from './db/index.js';
import { auditoria } from './db/schema.js';

export async function registrar(
  db: Db,
  e: { usuarioId?: number | null; accion: string; entidad: string; entidadId?: string | number | null; detalle?: unknown },
) {
  await db.insert(auditoria).values({
    usuarioId: e.usuarioId ?? null,
    accion: e.accion,
    entidad: e.entidad,
    entidadId: e.entidadId === undefined || e.entidadId === null ? null : String(e.entidadId),
    detalle: (e.detalle ?? null) as never,
  });
}
