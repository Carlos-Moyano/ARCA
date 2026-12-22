import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const ROLES = ['contador', 'colaborador', 'cliente'] as const;
export type Rol = (typeof ROLES)[number];

export const usuarios = pgTable('usuarios', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  nombre: text('nombre').notNull(),
  rol: text('rol').$type<Rol>().notNull(),
  /** Solo para rol "cliente": a qué cliente pertenece. */
  clienteId: integer('cliente_id').references(() => clientes.id),
  hashClave: text('hash_clave').notNull(),
  /** La contraseña la eligió otra persona (alta o restablecimiento): hay que cambiarla antes de usar la app. */
  cambiarClave: boolean('cambiar_clave').notNull().default(false),
  activo: boolean('activo').notNull().default(true),
  creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
});

export const sesiones = pgTable('sesiones', {
  /** SHA-256 del token de la cookie: el token en sí no se guarda. */
  id: text('id').primaryKey(),
  usuarioId: integer('usuario_id')
    .notNull()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  expira: timestamp('expira', { withTimezone: true }).notNull(),
});

/** Fallos de inicio de sesión por email, para frenar los intentos de adivinar una contraseña. */
export const intentosLogin = pgTable('intentos_login', {
  clave: text('clave').primaryKey(),
  fallos: integer('fallos').notNull(),
  /** Desde cuándo se cuentan los fallos de esta ventana. */
  desde: timestamp('desde', { withTimezone: true }).notNull(),
  bloqueadoHasta: timestamp('bloqueado_hasta', { withTimezone: true }),
});

export const ESTADOS_DELEGACION = ['pendiente', 'ok', 'error'] as const;

export const clientes = pgTable('clientes', {
  id: serial('id').primaryKey(),
  cuit: text('cuit').notNull().unique(),
  nombre: text('nombre').notNull(),
  domicilio: text('domicilio'),
  categoria: text('categoria'),
  actividad: text('actividad'),
  /** Otros parámetros de la categoría, cargados a mano. Sin dato, no se tienen en cuenta. */
  superficieM2: integer('superficie_m2'),
  energiaKwh: integer('energia_kwh'),
  alquileresAnuales: numeric('alquileres_anuales', { precision: 14, scale: 2 }),
  ingresosBrutos: text('ingresos_brutos'),
  inicioActividades: text('inicio_actividades'), // AAAAMMDD
  /** Mes de alta en el monotributo (AAAAMM): define si ya hubo un semestre completo y si se anualiza. */
  altaMonotributo: text('alta_monotributo'),
  /** Concepto por defecto de sus facturas: 1 productos, 2 servicios, 3 ambos. */
  concepto: integer('concepto').notNull().default(2),
  puntoVenta: integer('punto_venta'),
  delegacionEstado: text('delegacion_estado').$type<(typeof ESTADOS_DELEGACION)[number]>().notNull().default('pendiente'),
  delegacionDetalle: text('delegacion_detalle'),
  delegacionVerificada: timestamp('delegacion_verificada', { withTimezone: true }),
  email: text('email'),
  notas: text('notas'),
  activo: boolean('activo').notNull().default(true),
  creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
  /** No factura por fuera: no hace falta pedirle el CSV de Mis Comprobantes. */
  soloDesdeApp: boolean('solo_desde_app').notNull().default(false),
  csvImportado: timestamp('csv_importado', { withTimezone: true }),
  /** Última vez que se buscó en ARCA lo facturado por otro sistema. */
  arcaRevisado: timestamp('arca_revisado', { withTimezone: true }),
});

export const ESTADOS_COMPROBANTE = ['pendiente', 'emitiendo', 'emitido', 'rechazado', 'error'] as const;
export type EstadoComprobante = (typeof ESTADOS_COMPROBANTE)[number];
export type OrigenComprobante = 'manual' | 'mercadopago' | 'importado';

export const comprobantes = pgTable(
  'comprobantes',
  {
    id: serial('id').primaryKey(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    tipo: integer('tipo').notNull(),
    puntoVenta: integer('punto_venta').notNull(),
    /** Se asigna al momento de emitir (último autorizado + 1). */
    numero: integer('numero'),
    fecha: text('fecha').notNull(), // AAAAMMDD
    concepto: integer('concepto').notNull(),
    docTipo: integer('doc_tipo').notNull(),
    docNro: text('doc_nro').notNull(),
    receptorNombre: text('receptor_nombre'),
    receptorDomicilio: text('receptor_domicilio'),
    /** A dónde mandar el comprobante. Sin dato, no se manda. */
    receptorEmail: text('receptor_email'),
    mailEnviado: timestamp('mail_enviado', { withTimezone: true }),
    mailIntentos: integer('mail_intentos').notNull().default(0),
    mailError: text('mail_error'),
    condicionIvaReceptor: integer('condicion_iva_receptor').notNull(),
    importe: numeric('importe', { precision: 14, scale: 2 }).notNull(),
    descripcion: text('descripcion'),
    servicioDesde: text('servicio_desde'),
    servicioHasta: text('servicio_hasta'),
    vencimientoPago: text('vencimiento_pago'),
    asociadoId: integer('asociado_id').references((): AnyPgColumn => comprobantes.id),
    /** Si es una nota de crédito por una devolución de Mercado Pago: el cobro devuelto que acredita. */
    movimientoId: integer('movimiento_id').references((): AnyPgColumn => movimientos.id),
    /** La devolución que esta nota (caída) acreditaba ya se volvió a poner entre las pendientes. */
    reabierta: boolean('reabierta').notNull().default(false),
    origen: text('origen').$type<OrigenComprobante>().notNull().default('manual'),
    estado: text('estado').$type<EstadoComprobante>().notNull().default('pendiente'),
    cae: text('cae'),
    caeVencimiento: text('cae_vencimiento'),
    errores: jsonb('errores').$type<{ codigo: string; mensaje: string }[]>(),
    intentos: integer('intentos').notNull().default(0),
    ultimoIntento: timestamp('ultimo_intento', { withTimezone: true }),
    creadoPor: integer('creado_por').references(() => usuarios.id),
    creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
    emitido: timestamp('emitido', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('comprobantes_numero_unico')
      .on(t.clienteId, t.tipo, t.puntoVenta, t.numero)
      .where(sql`${t.numero} is not null`),
    index('comprobantes_cliente_fecha').on(t.clienteId, t.fecha),
    index('comprobantes_estado').on(t.estado),
    index('comprobantes_asociado').on(t.asociadoId),
  ],
);

/** Tickets de acceso del WSAA: ARCA no da uno nuevo mientras el anterior siga vigente. */
export const ticketsArca = pgTable(
  'tickets_arca',
  {
    ambiente: text('ambiente').notNull(),
    servicio: text('servicio').notNull(),
    cuit: text('cuit').notNull(),
    token: text('token').notNull(),
    sign: text('sign').notNull(),
    expiracion: timestamp('expiracion', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ambiente, t.servicio, t.cuit] })],
);

export const configuracion = pgTable('configuracion', {
  clave: text('clave').primaryKey(),
  valor: jsonb('valor').notNull(),
  actualizado: timestamp('actualizado', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Bloqueos con vencimiento, para que dos procesos no hagan a la vez lo mismo (el cierre diario, la cola de emisión).
 * Quien lo toma lo suelta al terminar; si el proceso se cae, vence solo.
 */
export const bloqueos = pgTable('bloqueos', {
  clave: text('clave').primaryKey(),
  dueno: text('dueno').notNull(),
  hasta: timestamp('hasta', { withTimezone: true }).notNull(),
});

export const auditoria = pgTable(
  'auditoria',
  {
    id: serial('id').primaryKey(),
    usuarioId: integer('usuario_id').references(() => usuarios.id),
    accion: text('accion').notNull(),
    entidad: text('entidad').notNull(),
    entidadId: text('entidad_id'),
    detalle: jsonb('detalle'),
    fecha: timestamp('fecha', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auditoria_entidad').on(t.entidad, t.entidadId)],
);

/** Avisos ya mandados, para no repetirlos. */
export const alertas = pgTable(
  'alertas',
  {
    id: serial('id').primaryKey(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    /** Porcentaje del tope que se avisó: 75, 90 o 100. */
    umbral: integer('umbral').notNull(),
    categoria: text('categoria').notNull(),
    /** Fecha de vigencia de la escala con la que se calculó. */
    escala: text('escala').notNull(),
    destinatario: text('destinatario').notNull(),
    enviado: timestamp('enviado', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('alertas_unica').on(t.clienteId, t.categoria, t.escala, t.umbral, t.destinatario)],
);

/** El permiso de Mercado Pago de cada cliente. Los tokens van cifrados con APP_SECRET. */
export const conexionesMp = pgTable('conexiones_mp', {
  clienteId: integer('cliente_id')
    .primaryKey()
    .references(() => clientes.id),
  mpUserId: text('mp_user_id').notNull(),
  nickname: text('nickname'),
  /** false si Mercado Pago no informó el documento de la cuenta. */
  documentoVerificado: boolean('documento_verificado').notNull(),
  /** Cuándo el contador confirmó que la cuenta es del cliente (si Mercado Pago no informó el documento). */
  cuentaConfirmada: timestamp('cuenta_confirmada', { withTimezone: true }),
  tokenCifrado: text('token_cifrado').notNull(),
  refreshCifrado: text('refresh_cifrado').notNull(),
  vence: timestamp('vence', { withTimezone: true }).notNull(),
  estado: text('estado').$type<'ok' | 'caida'>().notNull().default('ok'),
  detalle: text('detalle'),
  /** Cuándo se avisó que se cayó. */
  avisado: timestamp('avisado', { withTimezone: true }),
  conectado: timestamp('conectado', { withTimezone: true }).notNull().defaultNow(),
  /** Hasta cuándo se importaron sus movimientos. */
  importado: timestamp('importado', { withTimezone: true }),
  /** Desde cuándo están todos sus movimientos: antes de esa fecha, un mes puede estar incompleto. */
  cubiertoDesde: timestamp('cubierto_desde', { withTimezone: true }),
});

/** cvu: recibido desde un banco u otra billetera; Mercado Pago no informa quién lo mandó. */
export type TipoCobro = 'qr' | 'point' | 'link' | 'transferencia' | 'cvu' | 'otro';
export type EstadoMovimiento = 'pendiente' | 'venta' | 'no_venta';

/** Lo que el cierre diario habría facturado en modo simulación. No se emite nada en ARCA. */
export const facturasSimuladas = pgTable(
  'facturas_simuladas',
  {
    id: serial('id').primaryKey(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    /** Fecha que llevaría la factura (la del cobro), AAAAMMDD. */
    fecha: text('fecha').notNull(),
    importe: numeric('importe', { precision: 14, scale: 2 }).notNull(),
    cobros: integer('cobros').notNull(),
    creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('facturas_simuladas_cliente').on(t.clienteId, t.fecha)],
);

export type FacturaSimulada = typeof facturasSimuladas.$inferSelect;

/** Cada acreditación en el Mercado Pago de un cliente. */
export const movimientos = pgTable(
  'movimientos',
  {
    id: serial('id').primaryKey(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    /** Id del pago en Mercado Pago. */
    mpId: text('mp_id').notNull(),
    fecha: timestamp('fecha', { withTimezone: true }).notNull(),
    tipo: text('tipo').$type<TipoCobro>().notNull(),
    bruto: numeric('bruto', { precision: 14, scale: 2 }).notNull(),
    comisiones: numeric('comisiones', { precision: 14, scale: 2 }).notNull(),
    neto: numeric('neto', { precision: 14, scale: 2 }).notNull(),
    devuelto: numeric('devuelto', { precision: 14, scale: 2 }).notNull(),
    pagadorDoc: text('pagador_doc'),
    pagadorNombre: text('pagador_nombre'),
    pagadorEmail: text('pagador_email'),
    descripcion: text('descripcion'),
    /** Estado en Mercado Pago: approved, refunded, charged_back... */
    estadoMp: text('estado_mp').notNull(),
    estado: text('estado').$type<EstadoMovimiento>().notNull(),
    motivo: text('motivo'),
    /** Quién fijó la clasificación: las reglas del cliente (se rehace si cambian) o una persona (no se toca). */
    origen: text('origen').$type<'regla' | 'manual'>().notNull().default('regla'),
    /** La factura emitida por este cobro. Varios cobros comparten una si el cliente factura una global por día. */
    comprobanteId: integer('comprobante_id').references(() => comprobantes.id),
    /** Cuánto de lo devuelto ya está cubierto por notas de crédito emitidas. */
    devolucionAcreditada: numeric('devolucion_acreditada', { precision: 14, scale: 2 }).notNull().default('0'),
    /** Hasta qué importe devuelto ya se avisó al contador (para no repetir el aviso). */
    devolucionAvisada: numeric('devolucion_avisada', { precision: 14, scale: 2 }).notNull().default('0'),
    /** La factura que el cierre habría emitido, en modo simulación. No existe en ARCA. */
    simuladaId: integer('simulada_id').references(() => facturasSimuladas.id),
    /** Por qué el cierre diario no pudo facturarlo. */
    facturacionError: text('facturacion_error'),
    /** Cuándo se avisó al contador que hay que mirarlo. */
    escalado: timestamp('escalado', { withTimezone: true }),
    creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
    actualizado: timestamp('actualizado', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('movimientos_unico').on(t.clienteId, t.mpId),
    index('movimientos_cliente_fecha').on(t.clienteId, t.fecha),
    index('movimientos_comprobante').on(t.comprobanteId),
    index('movimientos_simulada').on(t.simuladaId),
  ],
);

/** Ajustes de clasificación de cada cliente. Sin fila rigen los iniciales (lib/mercadopago/reglas.ts). */
export const reglasCobros = pgTable('reglas_cobros', {
  clienteId: integer('cliente_id')
    .primaryKey()
    .references(() => clientes.id),
  /** Los cobros por menos de este importe bruto no se proponen como venta. */
  montoMinimo: numeric('monto_minimo', { precision: 14, scale: 2 }),
  /** Tipos de cobro que se proponen como venta. */
  tiposVenta: jsonb('tipos_venta').$type<TipoCobro[]>().notNull(),
  /** Cierre diario: apagado no factura nada; activo emite una factura por cada cobro confirmado. */
  cierre: text('cierre').$type<'apagado' | 'simulacion' | 'activo'>().notNull().default('apagado'),
  /** Desde cuándo está en el modo actual. */
  modoDesde: timestamp('modo_desde', { withTimezone: true }),
  /** Hora de Argentina (0 a 23) desde la que se hace el cierre. */
  horaCierre: integer('hora_cierre').notNull().default(21),
  /** Mandar cada factura al mail del comprador, cuando Mercado Pago lo informa. Solo en facturas por cobro, no en la global. */
  enviarFactura: boolean('enviar_factura').notNull().default(false),
  /** Una sola factura por día con el total de lo confirmado, en vez de una por cobro. */
  facturaGlobal: boolean('factura_global').notNull().default(false),
  /** Último día (AAAAMMDD) en que se hizo el cierre. */
  ultimoCierre: text('ultimo_cierre'),
  actualizado: timestamp('actualizado', { withTimezone: true }).notNull().defaultNow(),
});

/** Remitentes cuyas transferencias no son venta. Se reconocen por documento o, si no, por nombre. */
export const remitentesExcluidos = pgTable(
  'remitentes_excluidos',
  {
    id: serial('id').primaryKey(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    documento: text('documento'),
    nombre: text('nombre'),
    motivo: text('motivo').notNull(),
    creado: timestamp('creado', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('remitentes_excluidos_cliente').on(t.clienteId)],
);

export type ReglasCobros = typeof reglasCobros.$inferSelect;
export type RemitenteExcluido = typeof remitentesExcluidos.$inferSelect;

export type ConexionMp = typeof conexionesMp.$inferSelect;
export type Movimiento = typeof movimientos.$inferSelect;
export type Cliente = typeof clientes.$inferSelect;
export type Comprobante = typeof comprobantes.$inferSelect;
export type Usuario = typeof usuarios.$inferSelect;
