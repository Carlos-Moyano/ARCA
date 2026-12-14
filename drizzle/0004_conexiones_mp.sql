CREATE TABLE "conexiones_mp" (
	"cliente_id" integer PRIMARY KEY NOT NULL,
	"mp_user_id" text NOT NULL,
	"nickname" text,
	"documento_verificado" boolean NOT NULL,
	"token_cifrado" text NOT NULL,
	"refresh_cifrado" text NOT NULL,
	"vence" timestamp with time zone NOT NULL,
	"estado" text DEFAULT 'ok' NOT NULL,
	"detalle" text,
	"avisado" timestamp with time zone,
	"conectado" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conexiones_mp" ADD CONSTRAINT "conexiones_mp_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;