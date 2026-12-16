import { eq } from 'drizzle-orm';
import { obtenerDb } from '../../../../lib/db/index';
import { clientes, comprobantes } from '../../../../lib/db/schema';
import { usuarioActual } from '../../../../lib/web/sesion';
import { generarPdf, numeroCompleto } from '../../../../lib/facturacion/pdf';

const NOMBRES: Record<number, string> = { 11: 'Factura-C', 12: 'Nota-de-debito-C', 13: 'Nota-de-credito-C' };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const usuario = await usuarioActual();
  if (!usuario) return new Response('No autorizado', { status: 401 });
  const db = await obtenerDb();
  const [fila] = await db
    .select({ c: comprobantes, cliente: clientes })
    .from(comprobantes)
    .innerJoin(clientes, eq(clientes.id, comprobantes.clienteId))
    .where(eq(comprobantes.id, Number((await params).id)));
  if (!fila) return new Response('No existe', { status: 404 });
  if (usuario.rol === 'cliente' && usuario.clienteId !== fila.cliente.id) return new Response('No autorizado', { status: 403 });
  try {
    const pdf = await generarPdf(fila.c, fila.cliente);
    return new Response(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${NOMBRES[fila.c.tipo] ?? 'Comprobante'}-${numeroCompleto(fila.c)}.pdf"`,
      },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 409 });
  }
}
