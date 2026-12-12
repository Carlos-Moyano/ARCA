CREATE TABLE "auditoria" (
	"id" serial PRIMARY KEY NOT NULL,
	"usuario_id" integer,
	"accion" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" text,
	"detalle" jsonb,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clientes" (
	"id" serial PRIMARY KEY NOT NULL,
	"cuit" text NOT NULL,
	"nombre" text NOT NULL,
	"domicilio" text,
	"categoria" text,
	"actividad" text,
	"ingresos_brutos" text,
	"inicio_actividades" text,
	"concepto" integer DEFAULT 2 NOT NULL,
	"punto_venta" integer,
	"delegacion_estado" text DEFAULT 'pendiente' NOT NULL,
	"delegacion_detalle" text,
	"delegacion_verificada" timestamp with time zone,
	"email" text,
	"notas" text,
	"activo" boolean DEFAULT true NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clientes_cuit_unique" UNIQUE("cuit")
);
--> statement-breakpoint
CREATE TABLE "comprobantes" (
	"id" serial PRIMARY KEY NOT NULL,
	"cliente_id" integer NOT NULL,
	"tipo" integer NOT NULL,
	"punto_venta" integer NOT NULL,
	"numero" integer,
	"fecha" text NOT NULL,
	"concepto" integer NOT NULL,
	"doc_tipo" integer NOT NULL,
	"doc_nro" text NOT NULL,
	"receptor_nombre" text,
	"condicion_iva_receptor" integer NOT NULL,
	"importe" numeric(14, 2) NOT NULL,
	"descripcion" text,
	"servicio_desde" text,
	"servicio_hasta" text,
	"vencimiento_pago" text,
	"asociado_id" integer,
	"origen" text DEFAULT 'manual' NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"cae" text,
	"cae_vencimiento" text,
	"errores" jsonb,
	"intentos" integer DEFAULT 0 NOT NULL,
	"ultimo_intento" timestamp with time zone,
	"creado_por" integer,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"emitido" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "configuracion" (
	"clave" text PRIMARY KEY NOT NULL,
	"valor" jsonb NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sesiones" (
	"id" text PRIMARY KEY NOT NULL,
	"usuario_id" integer NOT NULL,
	"expira" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets_arca" (
	"ambiente" text NOT NULL,
	"servicio" text NOT NULL,
	"cuit" text NOT NULL,
	"token" text NOT NULL,
	"sign" text NOT NULL,
	"expiracion" timestamp with time zone NOT NULL,
	CONSTRAINT "tickets_arca_ambiente_servicio_cuit_pk" PRIMARY KEY("ambiente","servicio","cuit")
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"nombre" text NOT NULL,
	"rol" text NOT NULL,
	"cliente_id" integer,
	"hash_clave" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditoria_entidad" ON "auditoria" USING btree ("entidad","entidad_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comprobantes_numero_unico" ON "comprobantes" USING btree ("cliente_id","tipo","punto_venta","numero") WHERE "comprobantes"."numero" is not null;--> statement-breakpoint
CREATE INDEX "comprobantes_cliente_fecha" ON "comprobantes" USING btree ("cliente_id","fecha");--> statement-breakpoint
CREATE INDEX "comprobantes_estado" ON "comprobantes" USING btree ("estado");