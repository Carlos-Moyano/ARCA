CREATE TABLE "reglas_cobros" (
	"cliente_id" integer PRIMARY KEY NOT NULL,
	"monto_minimo" numeric(14, 2),
	"tipos_venta" jsonb NOT NULL,
	"actualizado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "remitentes_excluidos" (
	"id" serial PRIMARY KEY NOT NULL,
	"cliente_id" integer NOT NULL,
	"documento" text,
	"nombre" text,
	"motivo" text NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "origen" text DEFAULT 'regla' NOT NULL;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD CONSTRAINT "reglas_cobros_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remitentes_excluidos" ADD CONSTRAINT "remitentes_excluidos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "remitentes_excluidos_cliente" ON "remitentes_excluidos" USING btree ("cliente_id");