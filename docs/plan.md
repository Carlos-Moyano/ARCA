# Plan de desarrollo — app de monotributo del estudio

_Versión 1 · 12/12/2026. Basado en la evaluación de viabilidad y en [investigacion-competencia.md](investigacion-competencia.md)._

## 0. Alcance acordado

- **Usuarios:** el estudio (contador y colaboradores) y sus clientes monotributistas. No es un producto abierto al público por ahora.
- **Billetera:** solo Mercado Pago. Otras billeteras y bancos quedan fuera de este plan.
- **Facturación:** factura C y nota de crédito C por el web service de ARCA (WSFEv1), con la delegación del cliente desde el Administrador de Relaciones. **Nunca se guarda la clave fiscal de un cliente.**
- **Factura diaria:** al cierre del día se emite **una factura por cada cobro confirmado**, en lote. La factura global diaria queda como opción por cliente, a criterio del contador.
- **Diferencial:** el tablero del contador sobre toda la cartera y el cruce "acreditado en Mercado Pago vs. facturado".

## 1. Arquitectura

```
                    ┌──────────────────────────────┐
  Contador  ───────▶│                              │──── WSAA + WSFEv1 ────▶ ARCA
  (web)             │   App web (panel + API)      │──── Padrón (constancia)▶ ARCA
                    │                              │
  Cliente   ───────▶│   - Tablero de cartera       │◀─── Webhooks ───────── Mercado Pago
  (web móvil)       │   - Bandeja diaria           │──── OAuth + API ──────▶ Mercado Pago
                    │   - Facturación              │
                    └──────────────┬───────────────┘
                                   │
                    ┌──────────────┴───────────────┐
                    │ Base de datos (PostgreSQL)   │
                    │ Cola de tareas (jobs)        │──── Mail ─────────────▶ Clientes
                    │ Bóveda de secretos           │
                    └──────────────────────────────┘
```

**Piezas:**
- **App web** con dos vistas: la del contador (cartera completa) y la del cliente (solo lo suyo, pensada para el celular).
- **Base de datos PostgreSQL.**
- **Cola de tareas** para lo que no puede depender de que alguien tenga la página abierta: importar movimientos, cierre diario, emitir facturas en lote, reintentar cuando ARCA está caído, enviar alertas.
- **Bóveda de secretos** para el certificado de ARCA y los permisos de Mercado Pago.
- **Una dirección pública con HTTPS**, porque Mercado Pago tiene que poder avisarnos de cada cobro (webhooks).

**Stack recomendado** (a confirmar, ver sección 9): TypeScript de punta a punta (Next.js + PostgreSQL + una cola de tareas sobre la misma base), alojado en un servicio administrado. Un solo lenguaje, un solo despliegue y bajo costo de mantenimiento.

## 2. Modelo de datos (primera versión)

| Entidad | Para qué | Campos principales |
|---|---|---|
| **Usuario** | Quién entra a la app | email, rol (contador / colaborador / cliente), cliente asociado |
| **Cliente** | Cada monotributista | CUIT, nombre, categoría actual, actividad (bienes/servicios), punto de venta, estado de la delegación, modo de facturación (manual / automático / global diaria), hora de cierre |
| **ParámetrosCategoría** | Tabla de topes y cuotas, **con fecha de vigencia** | vigente desde, categoría A–K, tope de ingresos, superficie, energía, alquileres, precio unitario, cuota por componente |
| **Comprobante** | Cada factura o NC emitida o importada | cliente, tipo, punto de venta, número, fecha, importe, receptor, CAE, vencimiento CAE, origen (manual / Mercado Pago / importado), estado |
| **ConexiónMP** | El permiso de Mercado Pago de cada cliente | cliente, id de usuario MP, token cifrado, refresh token cifrado, vencimiento, estado |
| **Movimiento** | Cada acreditación de Mercado Pago | cliente, id MP, fecha, importe bruto, comisiones, neto, tipo (QR / Point / link / transferencia / otro), pagador, estado (pendiente / venta / no venta), motivo, comprobante vinculado |
| **Regla** | Para clasificar movimientos solos | cliente, condición (remitente, tipo, monto mínimo, cuenta propia), acción (venta / no venta), origen (manual / sugerida) |
| **Alerta** | Avisos emitidos | cliente, tipo (tope 75/90/100, brecha, delegación caída, MP desconectado…), fecha, leída |
| **Auditoría** | Quién hizo qué | usuario, acción, entidad, fecha, detalle |

## 3. Fases

Las semanas son orientativas, para una persona desarrollando a tiempo parcial con asistencia de Claude.

### Fase 0 — Preparación y pruebas de concepto (1–2 semanas)

El objetivo es **despejar los riesgos técnicos antes de construir nada grande**.

**ARCA**
1. Definir **qué CUIT recibe las delegaciones** (el tuyo o el del estudio). Es el CUIT "representante" que va a firmar todas las facturas en nombre de los clientes.
2. Generar el **certificado de homologación** (entorno de pruebas de ARCA) y asociarlo al web service de facturación (WSFEv1) y al de constancia de inscripción.
3. Prueba mínima en homologación: obtener el permiso de acceso (WSAA), consultar el último número emitido y **emitir una factura C de prueba**.
4. Consultar el padrón de un CUIT de prueba (categoría, actividades, domicilio).

**Mercado Pago**
5. Crear la aplicación en Mercado Pago Developers y configurar la dirección de retorno del OAuth.
6. Conectar **tu propia cuenta** y listar los movimientos de los últimos 30 días.
7. **Verificar qué tipos de movimiento devuelve la API** y cómo se distinguen: cobros con QR, Point, link de pago, transferencias a la CVU, transferencias desde cuentas propias, rendimientos, devoluciones. Esta es la duda técnica más importante del proyecto.
8. Probar los webhooks y el reporte diario de movimientos como respaldo.

**Organización**
9. Elegir **2 o 3 clientes piloto** que usen Mercado Pago y tengan volumen.
10. Confirmar stack y hosting (sección 9).

**Entregable:** un documento corto con lo que funcionó, lo que no y cualquier ajuste al plan.

### Fase 1 — Clientes y facturación (3–4 semanas)

1. **Base del sistema:** usuarios, roles, inicio de sesión, alta de clientes, auditoría.
2. **Alta de cliente guiada:**
   - Lista de pasos para el cliente, con capturas: delegar "Facturación Electrónica" a tu CUIT desde el Administrador de Relaciones y crear un punto de venta tipo "RECE para aplicativo y web services".
   - **Verificación automática** de que la delegación y el punto de venta funcionan.
   - Carga automática de categoría, actividades y domicilio desde el padrón.
3. **Emisión manual** de factura C y nota de crédito C, a consumidor final o a CUIT:
   - **Pedir los datos del comprador cuando el monto supera el límite para consumidor final** ($10.000.000 según la RG 5700/2025, con CUIT, CUIL o DNI; va en la configuración).
   - PDF con el QR obligatorio y envío por mail.
4. **Cola de emisión a prueba de fallas:**
   - Si ARCA está caído, la factura queda pendiente y se reintenta sola.
   - **Antes de reintentar se consulta si el comprobante ya salió**, para no duplicar ni saltear numeración.
5. **Importar el historial** de los últimos 12 meses desde el CSV de "Mis Comprobantes" (emitidos), para que el control de topes arranque completo.

**Entregable:** el estudio factura por los clientes piloto desde la app, en producción.

### Fase 2 — Control de categoría y tablero del contador (2–3 semanas)

1. **Tabla de topes versionada:** cargar la vigente (agosto 2026) y dejar listo el procedimiento para cargar la de febrero 2027.
2. **Ficha de cada cliente:**
   - Facturado en los últimos 12 meses y porcentaje del tope.
   - **Proyección:** "a este ritmo superás el tope en [mes]".
   - Próxima recategorización y **cuota estimada** si cambia de categoría.
   - Carga manual de los otros parámetros (superficie, energía, alquileres).
3. **Alertas al 75%, 90% y 100% del tope**, por mail al contador y al cliente.
4. **Tablero de cartera:**
   - Semáforo de todos los clientes, ordenable por riesgo.
   - Filtros: quién debe recategorizarse, quién está cerca de la exclusión, a quién se le cayó la delegación.
5. **Resumen semanal por mail** al contador con el estado de la cartera.

**Entregable:** el contador ve toda su cartera en una pantalla y recibe avisos.

### Fase 3 — Mercado Pago y bandeja diaria (4–5 semanas)

1. **Conexión de Mercado Pago por cliente** (OAuth): el cliente toca "Conectar" y autoriza. Los permisos se guardan cifrados y se renuevan solos; si se caen, se avisa.
2. **Importación de movimientos:**
   - En tiempo real por webhooks, más un barrido diario de respaldo.
   - Cada movimiento se guarda con su tipo, pagador, importe bruto, comisiones y neto.
3. **Reglas de clasificación:**
   - Por defecto: transferencias entre cuentas propias = no venta; rendimientos = no venta; cobros con QR, Point y link = venta.
   - Configurables por cliente: remitentes a excluir, monto mínimo, tipos de cobro.
   - **Se factura el importe bruto** (lo que pagó el comprador), sin descontar comisiones de Mercado Pago. Se excluyen costo de envío e intereses cuando corresponda. (A confirmar por el contador.)
4. **Bandeja diaria del cliente** (web móvil):
   - Lista de las acreditaciones del día con la clasificación propuesta.
   - El cliente confirma o corrige con un toque. Si marca algo como "no venta", elige un motivo (cuenta propia, préstamo, reintegro, familiar, otro).
   - **Aprendizaje:** al corregir lo mismo varias veces, la app propone una regla ("¿excluir siempre las transferencias de Juan Pérez?").
5. **Cierre diario:**
   - A la hora configurada, se emite **una factura por cada cobro confirmado**, con la fecha del cobro, en lote.
   - Lo que no se confirmó se escala al contador antes de que venza el plazo de ARCA para fechar el comprobante.
   - Si el contador lo habilita para un cliente: una factura global diaria en lugar de una por cobro.
6. **Modo simulación:** las primeras 2 semanas de cada cliente, la app muestra qué habría facturado sin emitir nada. El contador revisa y recién ahí activa.
7. **Devoluciones:** si un cobro facturado se devuelve en Mercado Pago, se propone la nota de crédito.
8. **Envío de la factura** al comprador por mail, cuando hay dato de contacto.

**Entregable:** los clientes piloto facturan su día con un par de toques.

### Fase 4 — Cruce con lo que ve ARCA y extras (2–3 semanas)

1. **Acreditado vs. facturado:** por cliente y por mes, cuánto entró en Mercado Pago, cuánto se facturó y la diferencia, separado por tipo de cobro (QR/Point/tarjeta vs. transferencia). Alerta cuando la brecha crece.
2. **Carpeta de respaldo** exportable: los movimientos "no venta" con su motivo, listos para un descargo si ARCA recategoriza de oficio.
3. **Exportación para la Liquidación Impositiva Mensual**: la facturación del período de cada cliente en el formato que ya usás.
4. **Para investigar** (puede no haber web service oficial):
   - Lectura de notificaciones del Domicilio Fiscal Electrónico, con cuenta regresiva de los 15 días hábiles para apelar.
   - Deuda en la cuenta corriente de monotributo (CCMA) y generación de VEP.
   - Control del tope de compras a partir de "Mis Comprobantes" recibidos.

### Fase 5 — Piloto y despliegue a la cartera (4 semanas)

1. Un mes con los clientes piloto en uso real; registro de problemas y ajustes.
2. Material de alta para clientes: instructivo de delegación (con video corto), autorización firmada para leer Mercado Pago y emitir en su nombre.
3. Alta gradual del resto de la cartera.

**Total estimado: 4 a 5 meses** hasta tener la cartera en uso.

### Estimación del MVP (16/12/2026)

**Reemplazada el 22/12/2026** (ver "Cambio de rumbo" más abajo). Se deja como registro:

MVP = un cliente real factura su día con la bandeja (entregable de la Fase 3). El código de la Fase 3 está completo; lo que falta es validación y requisitos de afuera:

- Reconectar Mercado Pago del cliente piloto y ver cobros reales por QR, Point y link, y una devolución real.
- Dos semanas en modo simulación (punto 6) y recién entonces encender `cierre.emision_real` (hoy apagado a pedido del cliente).
- Parte legal de los datos de los pagadores (Ley 25.326): registro de la base, política de privacidad, autorización firmada.
- Revisar con Carlos el semáforo del tablero, el período de recategorización y los topes de `lib/categorias/escalas.ts`.

Estimación orientativa: **3 a 5 semanas** hasta un cliente facturando con la bandeja, casi todo de espera (simulación y trámite legal). El cruce "acreditado vs. facturado" (Fase 4, punto 1) suma 1 o 2 semanas de desarrollo y puede ir en paralelo; el rediseño del frontend para clientes, aparte.

### Cambio de rumbo (22/12/2026)

El cliente piloto no factura desde Mercado Pago, así que **no se sigue invirtiendo en facturar desde los cobros**. La bandeja, el
cierre diario, la emisión y las devoluciones quedan en el código, apagados; no se hacen los webhooks ni la validación con cobros
reales para emitir.

- **Mercado Pago pasa a usarse para controlar:** el punto 1 de la Fase 4 (acreditado vs. facturado) se adelantó y está programado.
- **MVP nuevo (propuesto):** el contador ve, por cliente y por mes, lo cobrado contra lo facturado con datos reales, y el control
  de categoría llega probado a la recategorización de febrero de 2027 (hasta el 5/2).
- **Sigue:** probar el cruce con el cliente piloto; después, los puntos 3 (exportación para la Liquidación Impositiva Mensual) y 2
  (carpeta de respaldo) de la Fase 4.
- La parte legal (Ley 25.326 y autorización firmada para leer su cuenta) sigue haciendo falta: los cobros guardan datos de pagadores.

## 4. Seguridad y cumplimiento (transversal, desde la Fase 1)

- **Clave privada del certificado de ARCA** en la bóveda de secretos, nunca en el código ni en el repositorio.
- **Permisos de Mercado Pago** cifrados en la base; acceso solo de lectura a los movimientos.
- **Roles:** el cliente solo ve lo suyo; solo el contador cambia reglas de facturación o activa el modo automático.
- **Auditoría** de toda emisión, corrección y cambio de configuración.
- **Copias de seguridad** diarias de la base.
- **Ley 25.326:** registrar la base de datos personales y tener una política de privacidad.
- **Consentimiento escrito** de cada cliente para emitir en su nombre y leer su cuenta de Mercado Pago.

## 5. Pruebas

- Todo lo de ARCA se prueba primero en **homologación**, con el certificado de pruebas.
- Mercado Pago tiene **usuarios de prueba**: se usan para simular cobros de cada tipo.
- Pruebas automáticas para lo crítico: cálculo de topes y proyección, clasificación de movimientos, numeración y reintentos de la cola de emisión.

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| La API de Mercado Pago no distingue bien las transferencias propias o algún tipo de cobro | Se valida en la Fase 0, antes de construir la bandeja |
| ARCA caído o lento | Cola con reintentos y verificación antes de reintentar |
| Numeración duplicada o salteada | Consultar el último autorizado y el comprobante antes de reintentar |
| El cliente no confirma la bandeja | Recordatorio, escalado al contador y límite antes del plazo de fechado |
| Se vence o se revoca el permiso de Mercado Pago | Renovación automática y alerta al cliente y al contador |
| Se vence el certificado de ARCA | Alerta 30 días antes del vencimiento |
| Cambian las escalas del monotributo | Tabla versionada; carga semestral como tarea fija |
| Factura global diaria cuestionada | Por defecto, una factura por cobro; la global solo por decisión del contador |

## 7. Costos de operación aproximados

- ARCA y la API de Mercado Pago: **sin costo**.
- Hosting + base de datos + mail: **del orden de USD 20 a 50 por mes** para una cartera chica.
- WhatsApp (si se agrega más adelante): costo por conversación de la API de Meta.

## 8. Lo que queda fuera de este plan

- Otras billeteras y bancos (Ualá, Naranja X, MODO, bancos): carga de extractos en una fase posterior.
- Facturación por WhatsApp o audio.
- App nativa (la web móvil alcanza para el piloto; puede instalarse como app desde el navegador).
- App con la marca del estudio para clientes: la web ya puede llevar tu marca; una app propia en las tiendas, más adelante.
- **App para Android/iOS: largo plazo** (decidido el 16/12/2026). Camino previsto: primero web instalable desde el navegador (manifiesto e íconos; hoy no está, es poco trabajo y conviene después de rehacer el frontend) y tiendas solo si los clientes lo piden. Cuenta de Apple: unos USD 99 por año; Apple suele rechazar apps que son solo una web envuelta.
- **Autogestión abierta** (alguien sin estudio que se registra solo y paga): es otro producto. Hoy todo cuelga del CUIT de Carlos como representante, y eso es una decisión comercial y legal, no solo técnica. El rol `cliente` actual es una ficha filtrada a un cliente, sin diseño propio para celular.
- Responsables inscriptos (facturas A/B).

## 9. Decisiones

| # | Decisión | Estado |
|---|---|---|
| 1 | Stack | **Decidido:** TypeScript (Next.js + PostgreSQL) |
| 2 | Hosting | Pendiente (recomendación: servicio administrado con base incluida) |
| 3 | CUIT que recibe las delegaciones | **Decidido:** el CUIT de Carlos |
| 4 | Facturar bruto o neto de comisiones de Mercado Pago | **Decidido:** bruto |
| 5 | Hora del cierre diario | Pendiente (recomendación: 23:00, con confirmaciones hasta el mediodía siguiente) |
| 6 | Canal de avisos | Pendiente (recomendación: mail en el piloto; WhatsApp después) |
| 7 | Clientes piloto | Hay al menos un cliente de prueba disponible |
| 8 | Dominio propio | Pendiente: sí se puede en Render (Settings → Custom Domains, CNAME en Cloudflare, variable `APP_URL`, nueva URL de retorno en Mercado Pago y dirección en `supabase/cron.sql`) |
| 9 | Rol `colaborador` | **Pospuesto** (16/12/2026): no se usa hasta definir qué puede hacer |
| 10 | App Android/iOS | **Largo plazo**: primero web instalable (ver sección 8) |
