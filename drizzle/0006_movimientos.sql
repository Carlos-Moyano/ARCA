CREATE TABLE "movimientos" (
	"id" serial PRIMARY KEY NOT NULL,
	"cliente_id" integer NOT NULL,
	"mp_id" text NOT NULL,
	"fecha" timestamp with time zone NOT NULL,
	"tipo" text NOT NULL,
	"bruto" numeric(14, 2) NOT NULL,
	"comisiones" numeric(14, 2) NOT NULL,
	"neto" numeric(14, 2) NOT NULL,
	"devuelto" numeric(14, 2) NOT NULL,
	"pagador_doc" text,
	"pagador_nombre" text,
	"pagador_email" text,
	"descripcion" text,
	"estado_mp" text NOT NULL,
	"estado" text NOT NULL,
	"motivo" text,
	"creado" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conexiones_mp" ADD COLUMN "importado" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "movimientos_unico" ON "movimientos" USING btree ("cliente_id","mp_id");--> statement-breakpoint
CREATE INDEX "movimientos_cliente_fecha" ON "movimientos" USING btree ("cliente_id","fecha");