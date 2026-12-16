CREATE TABLE "facturas_simuladas" (
	"id" serial PRIMARY KEY NOT NULL,
	"cliente_id" integer NOT NULL,
	"fecha" text NOT NULL,
	"importe" numeric(14, 2) NOT NULL,
	"cobros" integer NOT NULL,
	"creado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "simulada_id" integer;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD COLUMN "modo_desde" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "facturas_simuladas" ADD CONSTRAINT "facturas_simuladas_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "facturas_simuladas_cliente" ON "facturas_simuladas" USING btree ("cliente_id","fecha");--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_simulada_id_facturas_simuladas_id_fk" FOREIGN KEY ("simulada_id") REFERENCES "public"."facturas_simuladas"("id") ON DELETE no action ON UPDATE no action;