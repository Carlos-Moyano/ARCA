ALTER TABLE "comprobantes" ADD COLUMN "receptor_domicilio" text;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD COLUMN "receptor_email" text;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD COLUMN "mail_enviado" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD COLUMN "mail_intentos" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "comprobantes" ADD COLUMN "mail_error" text;