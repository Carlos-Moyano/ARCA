# Estado del proyecto (para retomar en otra sesión)

_Actualizado: 13/12/2026._

## Documentos

- `investigacion-competencia.md`: competidores y qué tomar de ellos.
- `plan.md`: plan por fases y decisiones.
- `fase-0.md`: pruebas de concepto y resultados (ARCA homologación y Mercado Pago).
- `despliegue.md`: cómo se publicó (Supabase + Render) y cómo se carga el certificado.

## Decisiones tomadas

- App para la cartera de clientes del estudio (no producto público por ahora).
- CUIT representante: el de Carlos (20-39861670-8). Los clientes delegan la facturación a ese CUIT.
- Se factura el importe **bruto** de Mercado Pago. Solo Mercado Pago como billetera por ahora.
- Stack: TypeScript, Next.js 16, Drizzle, PostgreSQL (Supabase), hosting gratis en Render (blueprint `render.yaml`, publica desde la rama `claude/ecstatic-faraday-2f5el2`; todavía no existe `main`).
- El certificado de ARCA de producción lo genera la app (Configuración): clave cifrada en la base con `APP_SECRET`; nunca sale del servidor.

## Hecho

- Fase 0 completa (ver `fase-0.md`).
- Fase 1 (base): login y primer usuario, clientes (alta desde el padrón de ARCA), verificación de delegación, emisión de Factura C / NC C con cola a prueba de cortes, PDF con QR, importación de Mis Comprobantes, configuración, página pública de instrucciones de delegación (`/ayuda/delegacion`), cron por Supabase (`supabase/cron.sql`).
- Publicada en Render con Supabase; certificado de producción cargado; cron configurado.

## En curso: delegación del primer cliente real

Problema: el cliente creó la relación "Facturación Electrónica" eligiendo a Carlos **como persona física**, no a su **computador fiscal** (el alias del certificado). ARCA muestra: *"Ha seleccionado autorizar a una Persona Física para operar el WebService. Para poder completar la autorización, la Persona (a través de su Administrador de Relaciones) deberá determinar qué Computador Fiscal será el autorizado"*. Carlos aceptó la relación, pero no encuentra en su Administrador de Relaciones dónde asignar el computador fiscal (no ve el selector de "a quién representa"; la relación sí aparece en "Consulta de relaciones").

Próximo paso propuesto: rehacer la relación desde la cuenta del cliente eligiendo directamente el computador fiscal (alias) al buscar el representante; si no aparece, revisar con capturas la pantalla de búsqueda del representante. Una vez resuelto, documentar la pantalla exacta en `app/ayuda/delegacion/page.tsx` y en `despliegue.md`.

## Pendiente de la Fase 1

- Envío de la factura por mail al comprador (se hará junto con los avisos de la Fase 2).
- Crear la rama `main` y apuntar Render a ella.

## Cómo correr en local

```bash
npm install
npm test
npm run dev   # sin DATABASE_URL usa PostgreSQL embebido en .data/
```

Variables en `.env` (ver `.env.example`). Para desarrollo hace falta `APP_SECRET` (cualquier texto de 16+ caracteres).
