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

## Importación de movimientos

- El cron barre cada cuenta conectada como mucho una vez por hora (la primera vez, los últimos 30 días). También con
  **Ver cobros → Actualizar ahora**.
- Se guarda solo lo que entra. No se guardan los pagos del cliente ni los movimientos entre sus reservas.
- Propuesta inicial: transferencia desde otra cuenta de Mercado Pago con el CUIT o DNI del cliente = cuenta propia; QR,
  Point y link = venta; transferencias (también las bancarias) y lo demás = a confirmar.
- **Las transferencias desde bancos u otras billeteras no dicen quién las mandó:** Mercado Pago pone como pagador al
  propio titular (comprobado el 14/12/2026 con una transferencia desde Brubank), y ningún otro campo lo identifica. En
  cada una, **ver datos** muestra todo lo que llega.
- Ayuda para decidir: en la prueba, la transferencia de un tercero tuvo retención de Ingresos Brutos (SIRCUPA) y la del
  propio titular no. Se muestra en la lista, pero no cambia la clasificación: es un caso de cada uno, en Corrientes, y
  puede no haber retención por otros motivos.

## Comprobado y por comprobar

- El permiso de un cliente deja ver sus transferencias (14/12/2026).
- Falta ver cómo llegan los cobros con QR, Point y link: ese cliente no tenía. Si salen como "Otro", ajustar
  `tipoDeCobro`.
- La búsqueda por fecha de modificación (la que trae devoluciones) funciona contra Mercado Pago (14/12/2026). Falta ver
  una devolución real.
