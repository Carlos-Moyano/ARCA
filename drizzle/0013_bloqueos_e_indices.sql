CREATE TABLE "bloqueos" (
	"clave" text PRIMARY KEY NOT NULL,
	"dueno" text NOT NULL,
	"hasta" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_asociado_id_comprobantes_id_fk" FOREIGN KEY ("asociado_id") REFERENCES "public"."comprobantes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comprobantes_asociado" ON "comprobantes" USING btree ("asociado_id");--> statement-breakpoint
CREATE INDEX "movimientos_comprobante" ON "movimientos" USING btree ("comprobante_id");--> statement-breakpoint
CREATE INDEX "movimientos_simulada" ON "movimientos" USING btree ("simulada_id");