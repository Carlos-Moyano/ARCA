ALTER TABLE "movimientos" ADD COLUMN "comprobante_id" integer;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "facturacion_error" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "escalado" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD COLUMN "cierre" text DEFAULT 'apagado' NOT NULL;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD COLUMN "hora_cierre" integer DEFAULT 21 NOT NULL;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD COLUMN "factura_global" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reglas_cobros" ADD COLUMN "ultimo_cierre" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_comprobante_id_comprobantes_id_fk" FOREIGN KEY ("comprobante_id") REFERENCES "public"."comprobantes"("id") ON DELETE no action ON UPDATE no action;