ALTER TABLE "clientes" ADD COLUMN "solo_desde_app" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "csv_importado" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "arca_revisado" timestamp with time zone;