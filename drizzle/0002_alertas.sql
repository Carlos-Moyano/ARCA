CREATE TABLE "alertas" (
	"id" serial PRIMARY KEY NOT NULL,
	"cliente_id" integer NOT NULL,
	"umbral" integer NOT NULL,
	"categoria" text NOT NULL,
	"escala" text NOT NULL,
	"destinatario" text NOT NULL,
	"enviado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alertas" ADD CONSTRAINT "alertas_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alertas_unica" ON "alertas" USING btree ("cliente_id","categoria","escala","umbral","destinatario");