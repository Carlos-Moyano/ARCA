# Conectar el Mercado Pago de los clientes

Cada cliente autoriza a la app desde Mercado Pago (OAuth). La app nunca ve su contraseña; los permisos se
guardan cifrados con `APP_SECRET`.

## Configurar (una sola vez)

1. En [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app), entrar a la aplicación del estudio
   (o crearla).
2. En los datos de la aplicación, cargar como **URL de redireccionamiento**, exactamente:
   `https://<direccion-de-la-app>/api/mercadopago/callback`
3. Dejar **PKCE** desactivado y habilitar los permisos de lectura y `offline_access` (sin él no se puede renovar el acceso).
4. En Render → el servicio → **Environment**, agregar:
   - `MP_CLIENT_ID`: el número de la aplicación.
   - `MP_CLIENT_SECRET`: el *Client Secret* de las credenciales de producción.

La dirección de la app la toma de Render (`RENDER_EXTERNAL_URL`). Si se usa un dominio propio, agregar `APP_URL`.

## Conectar a un cliente

- En la ficha del cliente, copiar el **enlace** de la tarjeta Mercado Pago y mandárselo. Vale 7 días.
- No abrirlo en un navegador con otra cuenta de Mercado Pago iniciada: se conectaría esa. La app rechaza una cuenta a
  nombre de otro documento, cuando Mercado Pago lo informa.
- Los usuarios con rol cliente también ven el botón **Conectar** al entrar.
- Ya conectada, **Probar lectura de movimientos** muestra los últimos 30 días agrupados por tipo, sin guardar nada.

## Qué pasa después

- Una vez por día, el cron comprueba cada permiso y renueva los que vencen en menos de 30 días (duran 180).
- Si Mercado Pago lo rechaza, sale un mail al contador y al cliente con un enlace nuevo.
- **Desconectar** borra los permisos de la app. Para revocar la autorización también en Mercado Pago, el cliente la
  quita desde su cuenta.

## Sin comprobar todavía

- Que el permiso de un cliente deje ver las transferencias (en la Fase 0 se probó con una cuenta y clave propias).
  Se comprueba con **Probar lectura**, y define cómo sigue la importación.
- Que Mercado Pago informe el documento de la cuenta conectada.
