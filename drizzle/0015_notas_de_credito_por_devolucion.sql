ALTER TABLE "comprobantes" ADD COLUMN "movimiento_id" integer;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD COLUMN "reabierta" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE no action ON UPDATE no action;