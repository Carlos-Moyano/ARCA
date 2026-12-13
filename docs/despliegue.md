# Publicar la app (Supabase + Render, gratis)

Tiempo: unos 30 minutos. Nada de esto pasa por el chat: las claves las cargás vos en cada panel.

## 1. Supabase: la base de datos

1. Entrá a [supabase.com](https://supabase.com) → **New project**.
   - Nombre: `arca` · Región: **South America (São Paulo)**.
   - Database password: generá una y guardala en tu gestor de contraseñas.
2. Cuando termine de crearse, tocá **Connect** (arriba).
3. En **Connection string**, elegí **Session pooler** (es la que funciona desde Render) y copiá la URI. Se ve así:
   `postgresql://postgres.xxxxx:[YOUR-PASSWORD]@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`
4. Reemplazá `[YOUR-PASSWORD]` por la contraseña del paso 1. Esa es tu **DATABASE_URL**. Guardala para el paso 2.

Las tablas las crea la app sola la primera vez que arranca.

## 2. Render: la app

1. Entrá a [dashboard.render.com](https://dashboard.render.com) → **New** → **Blueprint**.
2. Conectá GitHub si te lo pide y elegí el repositorio **Carlos-Moyano/ARCA**.
3. Render lee el archivo `render.yaml` y propone un servicio `monotributo-estudio` (plan Free).
4. Te va a pedir el valor de **DATABASE_URL**: pegá la del paso 1.
   `APP_SECRET` y `CRON_SECRET` los genera Render solo.
5. Tocá **Apply**. El primer despliegue tarda unos 5 minutos.
6. Cuando diga **Live**, arriba aparece la dirección, por ejemplo `https://monotributo-estudio.onrender.com`.

## 3. Primer ingreso

1. Abrí la dirección. Como no hay usuarios, te lleva a **Bienvenido**: creá tu usuario de contador (contraseña de al menos 10 caracteres).
2. Te deja en **Configuración**.

## 4. Certificado de ARCA de producción

La clave privada se genera dentro de la app y queda guardada cifrada: nunca la ves ni la copiás.

1. En **Configuración → Certificado de ARCA → Paso 1**: ambiente **Producción**, tu CUIT, tu nombre como figura en ARCA (`MOYANO CARLOS JOSE`) y un alias (por ejemplo `estudio-monotributo`). Tocá **Generar pedido**.
2. Copiá el pedido que aparece (el bloque que empieza con `-----BEGIN CERTIFICATE REQUEST-----`).
3. En ARCA, con tu clave fiscal:
   1. Si no lo tenés, adherí **Administración de Certificados Digitales** desde el Administrador de Relaciones.
   2. Entrá → **Agregar alias** → poné el mismo alias → subí el pedido (si pide un archivo, guardá el texto en un archivo `pedido.csr`) → **Agregar**.
   3. Descargá el certificado y abrilo con el Bloc de notas.
4. En la app, pegá el certificado en **Paso 2** → **Guardar certificado**. Si no corresponde al pedido, la app te avisa.
5. En ARCA → **Administrador de Relaciones** → **Nueva Relación** → servicio **WebServices → Facturación Electrónica** → en Representante elegí tu CUIT y el **computador fiscal** con tu alias → **Confirmar**. Repetí con el servicio **Consulta de Constancia de Inscripción** (ws_sr_constancia_inscripcion).

## 5. Cron de Supabase

1. En Render, abrí el servicio → **Environment** y copiá el valor de **CRON_SECRET**.
2. En Supabase → **SQL Editor**, pegá el contenido de `supabase/cron.sql`, reemplazá `<DIRECCION-DE-LA-APP>` y `<CRON_SECRET>`, y tocá **Run**.

## 6. Primer cliente real

1. **Clientes → Nuevo cliente** con el CUIT del cliente de prueba → **Completar datos desde ARCA**.
2. Mandale el enlace **Instrucciones para el cliente** (o hacé vos los dos trámites si tenés su clave fiscal).
3. Terminá la delegación desde tu cuenta de ARCA (el cliente no puede elegir tu computador fiscal):
   1. Aceptá la designación en **Aceptación de Designación**. Después cerrá sesión y volvé a entrar.
   2. **Administrador de Relaciones** → **Nueva Relación** → en **Representado** elegí al cliente.
   3. Servicio **ARCA → WebServices → Facturación Electrónica**.
   4. En **Representante** buscá tu CUIT, elegí el **computador fiscal** con tu alias → **Confirmar**.
4. **Verificar ahora**: tiene que decir "Delegación OK".
5. Opcional: importá su historial desde Mis Comprobantes.

## Límites del plan gratis

- Render apaga la app tras 15 minutos sin visitas; el cron de Supabase la despierta cada 10 minutos, así que en la práctica queda prendida (el plan gratis da 750 horas por mes, alcanza para un servicio).
- Supabase pausa proyectos sin actividad por una semana; el cron lo evita.
