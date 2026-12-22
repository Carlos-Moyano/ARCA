/**
 * Acreditado vs. facturado: por mes, cuánto entró por ventas en Mercado Pago y cuánto figura facturado. Solo se comparan
 * los meses con los dos lados completos: con datos a medias la diferencia engaña. Ver docs/mercadopago.md.
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index';
import { clientes, type Cliente, type ConexionMp, type Movimiento } from '../db/schema';
import { fechaArca } from '../arca/wsfe';
import { sumarMeses, type FacturadoPorMes } from '../categorias/ficha';
import { facturadoPorMes } from '../consultas';
import { conexionDe } from './conexion';
import { movimientosDe } from './totales';

/** Desde qué parte de las ventas cobradas sin facturar se marca la diferencia. Criterio propuesto: a revisar. */
export const BRECHA_A_MIRAR = 0.1;
/** El mes en curso y los 12 anteriores: alcanza para el año que mira la recategorización de febrero. */
const MESES_ANTERIORES = 12;
/** Si una conexión no dice desde cuándo está completa, vale lo que trae la primera importación. */
const DIAS_DE_LA_PRIMERA_IMPORTACION = 30;

export type Falta = 'mercadopago' | 'facturas';

export interface MesDelCruce {
  mes: string; // AAAAMM
  /** Ventas cobradas con QR, Point y link de pago. */
  cobrosPresenciales: number;
  /** Ventas cobradas por transferencia u otro medio. */
  transferencias: number;
  ventas: number;
  aConfirmar: number;
  noVenta: number;
  facturado: number;
  /** ventas − facturado. Negativo: se facturó más de lo que entró por Mercado Pago. */
  sinFacturar: number;
  enCurso: boolean;
  /** Qué lado puede estar incompleto. */
  falta: Falta[];
}

export interface Cruce {
  meses: MesDelCruce[];
  /** Suma de los meses cerrados y completos; null si todavía no hay ninguno. */
  total: { meses: number; ventas: number; facturado: number; sinFacturar: number; aConfirmar: number } | null;
  /** Lo sin facturar de esos meses supera BRECHA_A_MIRAR. */
  hayBrecha: boolean;
  /** En el último mes completo quedó más sin facturar que en el completo anterior. */
  subio: boolean;
}

interface Datos {
  movimientos: Pick<Movimiento, 'fecha' | 'tipo' | 'bruto' | 'devuelto' | 'estado' | 'estadoMp'>[];
  facturado: FacturadoPorMes;
  cliente: Pick<Cliente, 'soloDesdeApp' | 'csvImportado'>;
  conexion: Pick<ConexionMp, 'conectado' | 'importado' | 'cubiertoDesde'> | null;
}

const redondo = (n: number) => Math.round(n * 100) / 100;

export function armarCruce({ movimientos, facturado, cliente, conexion }: Datos, ahora = new Date()): Cruce {
  const actual = fechaArca(ahora).slice(0, 6);
  const desdeMp =
    conexion && conexion.importado
      ? fechaArca(conexion.cubiertoDesde ?? new Date(conexion.conectado.getTime() - DIAS_DE_LA_PRIMERA_IMPORTACION * 86_400_000))
      : null;
  const hastaMp = conexion?.importado ? fechaArca(conexion.importado).slice(0, 6) : null;
  const mesDelCsv = cliente.csvImportado ? fechaArca(cliente.csvImportado).slice(0, 6) : null;

  const meses = Array.from({ length: MESES_ANTERIORES + 1 }, (_, i): MesDelCruce => {
    const mes = sumarMeses(actual, -i);
    const enCurso = mes === actual;
    const mpCompleto = desdeMp !== null && desdeMp <= `${mes}01` && (enCurso ? hastaMp! >= mes : hastaMp! > mes);
    // El CSV tiene que haberse bajado después de terminado el mes (el mes en curso nunca está cerrado).
    const facturasCompletas = cliente.soloDesdeApp || (mesDelCsv !== null && (enCurso ? mesDelCsv >= mes : mesDelCsv > mes));
    const falta: Falta[] = [...(mpCompleto ? [] : ['mercadopago' as const]), ...(facturasCompletas ? [] : ['facturas' as const])];
    return {
      mes,
      cobrosPresenciales: 0,
      transferencias: 0,
      ventas: 0,
      aConfirmar: 0,
      noVenta: 0,
      facturado: redondo(facturado.get(mes) ?? 0),
      sinFacturar: 0,
      enCurso,
      falta,
    };
  });

  const porMes = new Map(meses.map((m) => [m.mes, m]));
  for (const mov of movimientos) {
    if (mov.estadoMp !== 'approved') continue;
    const m = porMes.get(fechaArca(mov.fecha).slice(0, 6));
    if (!m) continue;
    const importe = Number(mov.bruto) - Number(mov.devuelto);
    if (mov.estado === 'pendiente') m.aConfirmar += importe;
    else if (mov.estado === 'no_venta') m.noVenta += importe;
    else if (mov.tipo === 'qr' || mov.tipo === 'point' || mov.tipo === 'link') m.cobrosPresenciales += importe;
    else m.transferencias += importe;
  }
  for (const m of meses) {
    m.cobrosPresenciales = redondo(m.cobrosPresenciales);
    m.transferencias = redondo(m.transferencias);
    m.aConfirmar = redondo(m.aConfirmar);
    m.noVenta = redondo(m.noVenta);
    m.ventas = redondo(m.cobrosPresenciales + m.transferencias);
    m.sinFacturar = redondo(m.ventas - m.facturado);
  }

  const completos = meses.filter((m) => !m.enCurso && m.falta.length === 0);
  const sumar = (f: (m: MesDelCruce) => number) => redondo(completos.reduce((s, m) => s + f(m), 0));
  const total = completos.length
    ? {
        meses: completos.length,
        ventas: sumar((m) => m.ventas),
        facturado: sumar((m) => m.facturado),
        sinFacturar: sumar((m) => m.sinFacturar),
        aConfirmar: sumar((m) => m.aConfirmar),
      }
    : null;
  return {
    meses,
    total,
    // Se mira el acumulado y no cada mes: facturar a principios del mes siguiente no es una brecha.
    hayBrecha: total !== null && total.sinFacturar > total.ventas * BRECHA_A_MIRAR,
    subio: completos.length > 1 && completos[0]!.sinFacturar > 0 && completos[0]!.sinFacturar > completos[1]!.sinFacturar,
  };
}

export async function cargarCruce(db: Db, clienteId: number, ahora = new Date()) {
  const [cliente] = await db.select().from(clientes).where(eq(clientes.id, clienteId));
  if (!cliente) throw new Error('Cliente inexistente');
  const conexion = await conexionDe(db, clienteId);
  const desde = `${sumarMeses(fechaArca(ahora).slice(0, 6), -MESES_ANTERIORES)}01`;
  const cruce = armarCruce(
    { movimientos: await movimientosDe(db, clienteId), facturado: await facturadoPorMes(db, clienteId, desde), cliente, conexion },
    ahora,
  );
  return { cliente, conexion, ...cruce };
}
