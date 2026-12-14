import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { clientes, comprobantes } from '../lib/db/schema';
import { crearCliente } from '../lib/clientes';
import { csvDelZip, cuitDelNombre, fechaDelNombre, importarArchivos } from '../lib/facturacion/archivos-arca';

const CSV = [
  '"Fecha de Emisión";"Tipo de Comprobante";"Punto de Venta";"Número Desde";"Cód. Autorización";"Tipo Doc. Receptor";"Nro. Doc. Receptor";"Imp. Total"',
  '2026-05-05;11;1;1;700;99;0;1000,50',
  '2026-05-06;13;1;1;701;99;0;100',
].join('\n');

/** Arma un .zip como el que entrega ARCA (la suma de control no se usa). */
function zip(nombre: string, texto: string) {
  const n = Buffer.from(nombre);
  const datos = deflateRawSync(Buffer.from(texto));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(datos.length, 18);
  local.writeUInt16LE(n.length, 26);
  const indice = Buffer.alloc(46);
  indice.writeUInt32LE(0x02014b50, 0);
  indice.writeUInt16LE(8, 10);
  indice.writeUInt32LE(datos.length, 20);
  indice.writeUInt16LE(n.length, 28);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(1, 8);
  fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(indice.length + n.length, 12);
  fin.writeUInt32LE(local.length + n.length + datos.length, 16);
  return Buffer.concat([local, n, datos, indice, n, fin]);
}

const nombre = (cuit: string, clase = 'emitidos') => `comprobantes_consulta_csv_${clase}_237380997_${cuit}_20261214-1918.zip`;
const archivo = (n: string) => ({ nombre: n, contenido: zip('datos (montos expresados en pesos).csv', CSV) });

let db: Db;
let clienteId: number;

beforeEach(async () => {
  db = await crear('memory://');
  clienteId = (await crearCliente(db, { cuit: '20-39861670-8', nombre: 'Cliente de prueba' }, null)).id;
});

describe('descargas de Mis Comprobantes', () => {
  it('lee el CSV de adentro del .zip y el CUIT y la fecha del nombre', () => {
    expect(csvDelZip(zip('a.csv', CSV))[0]!.contenido.toString('utf8')).toBe(CSV);
    expect(cuitDelNombre(nombre('20398616708'))).toBe('20398616708');
    expect(fechaDelNombre(nombre('20398616708'))!.toISOString()).toBe('2026-12-14T22:18:00.000Z');
  });

  it('manda cada archivo a su cliente y anota hasta cuándo cubre', async () => {
    const [r] = await importarArchivos(db, [archivo(nombre('20398616708'))], { usuarioId: null });
    expect(r).toMatchObject({ ok: true });
    expect(r!.mensaje).toContain('2 comprobantes nuevos (0 ya estaban), del 05/05/2026 al 06/05/2026');
    expect((await db.select().from(comprobantes)).length).toBe(2);
    expect((await db.select().from(clientes))[0]!.csvImportado!.toISOString()).toBe('2026-12-14T22:18:00.000Z');
  });

  it('rechaza recibidos, CUIT sin cliente y el archivo de otro cliente', async () => {
    const otro = (await crearCliente(db, { cuit: '20111111112', nombre: 'Otro' }, null)).id;
    const r = await importarArchivos(db, [archivo(nombre('20398616708', 'recibidos')), archivo(nombre('27222222228'))], {
      usuarioId: null,
    });
    expect(r.map((x) => x.ok)).toEqual([false, false]);
    const [ajeno] = await importarArchivos(db, [archivo(nombre('20398616708'))], { usuarioId: null, clienteId: otro });
    expect(ajeno!.ok).toBe(false);
    expect((await db.select().from(comprobantes)).length).toBe(0);
    const [propio] = await importarArchivos(db, [archivo(nombre('20398616708'))], { usuarioId: null, clienteId });
    expect(propio!.ok).toBe(true);
  });
});
