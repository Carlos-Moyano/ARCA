CREATE TABLE "intentos_login" (
	"clave" text PRIMARY KEY NOT NULL,
	"fallos" integer NOT NULL,
	"desde" timestamp with time zone NOT NULL,
	"bloqueado_hasta" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "conexiones_mp" ADD COLUMN "cuenta_confirmada" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "cambiar_clave" boolean DEFAULT false NOT NULL;