# Avisos por mail

La app manda los mails con [Resend](https://resend.com) (por HTTPS: el plan gratis de Render bloquea SMTP).
Plan gratis al 13/12/2026: 3.000 mails por mes y 100 por día.

## Configurar (una sola vez)

1. Crear la cuenta en Resend.
2. **Domains → Add Domain** con el dominio del estudio. Conviene un subdominio (por ejemplo `avisos.tudominio.com.ar`), así no toca el correo que ya usan.
3. Resend muestra unos registros DNS: cargarlos donde se administra el dominio y esperar a que figure como verificado.
4. **API Keys → Create API Key**, con permiso solo para enviar (*Sending access*).
5. En Render → el servicio → **Environment**, agregar:
   - `RESEND_API_KEY`: la clave del paso 4.
   - `MAIL_REMITENTE`: por ejemplo `Estudio <avisos@avisos.tudominio.com.ar>`.
6. En la app → **Configuración → Avisos por mail → Mandarme un mail de prueba**.

## Facturas al comprador

- Si al emitir se carga el mail del comprador, le llega el PDF. Las respuestas van al mail cargado en la ficha del cliente.
- Si falla o la emisión quedó en cola, lo reintenta el cron (hasta 5 veces, solo comprobantes de los últimos 7 días).
- Desde la lista de comprobantes se puede enviar o reenviar a cualquier dirección.

## Resumen semanal

- Los lunes desde las 9, a los usuarios con rol contador: riesgo alto y medio, cambios de categoría, delegaciones sin verificar y comprobantes a revisar.
- Si ese día no se pudo mandar, sale al siguiente. La primera vez sale apenas queda configurado.

## Cómo salen los avisos de tope

- Se revisa toda la cartera una vez por día, desde las 9 (hora de Argentina), con el cron de Supabase.
- Van a los usuarios con rol contador y al mail cargado en la ficha del cliente.
- Cada aviso sale una sola vez por cliente, categoría y escala. Si pasa de 75% a 90%, sale otro.
- Las respuestas del cliente llegan al mail del contador.
- El porcentaje es sobre lo facturado en los últimos 12 meses que esté en la app: sin el historial importado, da de menos.

**Antes de activarlo:** la primera revisión avisa de una vez a todos los que ya estén en 75% o más, contadores y clientes.
