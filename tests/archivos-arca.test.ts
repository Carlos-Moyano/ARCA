import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { crear, type Db } from '../lib/db/index';
import { clientes, comprobantes } from '../lib/db/schema';
import { crearCliente, importarHistorial } from '../lib/clientes';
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

/** Un .zip con varias entradas. */
function zipConVarios(entradas: [string, string][]) {
  const cuerpos: Buffer[] = [];
  const indices: Buffer[] = [];
  let posicion = 0;
  for (const [nombre, texto] of entradas) {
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
    indice.writeUInt32LE(posicion, 42);
    cuerpos.push(local, n, datos);
    indices.push(indice, n);
    posicion += local.length + n.length + datos.length;
  }
  const indice = Buffer.concat(indices);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(indice.length, 12);
  fin.writeUInt32LE(posicion, 16);
  return Buffer.concat([...cuerpos, indice, fin]);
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

describe('.zip dañados o enormes', () => {
  const buenos = zip('a.csv', CSV);

  it('un .zip cortado o con el índice apuntando afuera da un error claro, no un fallo interno', () => {
    expect(() => csvDelZip(buenos.subarray(0, 20))).toThrow('dañado');
    // El índice termina el archivo: si se corta el cuerpo, las posiciones quedan fuera.
    const cortado = Buffer.concat([buenos.subarray(0, 10), buenos.subarray(buenos.length - 22)]);
    expect(() => csvDelZip(cortado)).toThrow('dañado');
    // Posición del índice central inventada.
    const roto = Buffer.from(buenos);
    roto.writeUInt32LE(0xfffffff0, roto.length - 22 + 16);
    expect(() => csvDelZip(roto)).toThrow('dañado');
    // Largo del nombre inventado.
    const nombreLargo = Buffer.from(buenos);
    const central = buenos.readUInt32LE(buenos.length - 22 + 16);
    nombreLargo.writeUInt16LE(0xffff, central + 28);
    expect(() => csvDelZip(nombreLargo)).toThrow('dañado');
  });

  it('el tope de lo descomprimido vale para todo el .zip, no por cada CSV', () => {
    const grande = 'x'.repeat(6_000_000);
    expect(() => csvDelZip(zipConVarios([['a.csv', grande], ['b.csv', grande]]))).toThrow('demasiado grande');
    expect(csvDelZip(zipConVarios([['a.csv', grande]]))[0]!.contenido.length).toBe(6_000_000);
    // Y un solo CSV enorme tampoco.
    expect(() => csvDelZip(zipConVarios([['a.csv', 'x'.repeat(11_000_000)]]))).toThrow('demasiado grande');
  });
});

describe('importar historial grande', () => {
  it('carga miles de filas en pocas consultas y salta las repetidas, también dentro del mismo lote', async () => {
    const fila = (numero: number) => ({
      fecha: '20260105', tipo: 11, puntoVenta: 1, numero, docTipo: 99, docNro: '0', receptorNombre: '', importe: 100, cae: '70000000000001',
    });
    const filas = Array.from({ length: 1200 }, (_, i) => fila(i + 1));
    filas.push(fila(1), fila(500)); // repetidas
    const r = await importarHistorial(db, clienteId, filas as never, null);
    expect(r.importados).toBe(1200);
    expect((await db.select().from(comprobantes)).length).toBe(1200);
    expect((await importarHistorial(db, clienteId, filas as never, null)).importados).toBe(0);
  });
});
