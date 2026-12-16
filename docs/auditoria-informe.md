# Informe de Auditoría de Código y Seguridad — ARCA Monotributo

_Fecha de auditoría: 15/12/2026 · Alcance: repositorio completo (commit `7b32221`), sin modificaciones de código ni ejecución contra servicios externos._

---

## 1. Resumen ejecutivo

**No recomiendo encender hoy la emisión real desde los cobros (`cierre.emision_real`).** Si bien el seguro general hoy frena correctamente toda emisión automática y de devoluciones desde Mercado Pago, y la base criptográfica es sólida, existen bloqueantes fiscales y de seguridad que conviene corregir antes de abrir la llave:
1. **Riesgo de doble emisión fiscal en ARCA:** hay condiciones de carrera concretas si se solapan dos corridas del cierre diario (`cierre.ts`), si chocan el cron y un clic en "Emitir / Reintentar cola" durante la recuperación de un corte (`emision.ts`), o ante un doble clic en "Emitir nota de crédito" (`devoluciones.ts`).
2. **Emisión retroactiva al salir de simulación:** al pasar un cliente de `simulacion` a `activo`, el cierre factura retroactivamente los cobros ya simulados de los últimos 5–10 días (`cierre.ts:203`), lo que duplicará ventas si el cliente facturó en *Comprobantes en línea* durante la prueba.
3. **Orden del cron invertido:** `/api/cron` ejecuta el cierre diario y envía facturas por mail **antes** de importar devoluciones recientes de Mercado Pago y de sincronizar comprobantes externos de ARCA.
4. **Autorización e integridad en Notas de Crédito manuales:** usuarios con rol `cliente` (y `colaborador`) pueden emitir Notas de Crédito C reales desde `/clientes/[id]`, y `asociadoId` no valida pertenencia al cliente (IDOR) ni tope de importe.
5. **Exposición de credenciales:** al crear usuarios, la contraseña inicial permanente viaja en texto plano en la URL (`?ok=...`) y `/login` no tiene protección contra fuerza bruta.

---

## 2. Hallazgos

### [H-01] Doble facturación de un mismo cobro si dos ejecuciones de `cierreDiario` se solapan
- **Gravedad:** Crítico
- **Ubicación:** `lib/mercadopago/cierre.ts:143-151`, `lib/mercadopago/cierre.ts:192-206`, `lib/mercadopago/cierre.ts:342-358` y `app/api/cron/route.ts:29`
- **Qué pasa y cómo se dispara:**
  1. `cierreDiario` selecciona los clientes con `ultimoCierre !== hoy` (`cierre.ts:342-352`) sin bloqueo de fila (`SELECT ... FOR UPDATE`) ni reserva atómica previa; recién escribe `ultimoCierre = hoy` en `cierre.ts:357`, una vez creadas todas las facturas del cliente.
  2. En `facturar()` (`cierre.ts:143-151`), la transacción inserta primero la fila en `comprobantes` y luego ejecuta `tx.update(movimientos).set({ comprobanteId: c.id, ... }).where(inArray(movimientos.id, cobros.map((m) => m.id)))` **sin exigir `isNull(movimientos.comprobanteId)`** ni comprobar que la cantidad de filas actualizadas coincida con `cobros.length`.
  3. `supabase/cron.sql:15` dispara `POST /api/cron` cada 10 minutos con un timeout HTTP de 120 s. Si una corrida de `/api/cron` tarda más de 120 s o más de 10 minutos (o si se invoca `/api/cron` manualmente mientras corre `pg_cron`), dos ejecuciones paralelas de `cierreDiario` leen los mismos cobros en `porFacturar`: ambas insertan un comprobante `'pendiente'` en `comprobantes`, la segunda sobrescribe `movimientos.comprobante_id` con el segundo ID (dejando al primer comprobante huérfano, sin ningún movimiento que apunte a él) y acto seguido `procesarCola` emite **ambas** facturas en ARCA.
- **Impacto:** Validez fiscal y dinero. Se emiten dos facturas reales con CAE distinto por una misma venta; la primera queda fuera de la trazabilidad de `movimientos` e infla la facturación acumulada de 12 meses del cliente.
- **Arreglo sugerido:** Dentro de `facturar()` (y `simular()`), agregar `and(inArray(movimientos.id, ids), isNull(movimientos.comprobanteId))` en el `UPDATE ... RETURNING id` y abortar la transacción (`throw`) si la cantidad de filas actualizadas es distinta de `cobros.length`. Además, tomar un bloqueo por cliente al iniciar `cerrarCliente` (por ejemplo, `SELECT ... FROM reglas_cobros WHERE cliente_id = $1 FOR UPDATE SKIP LOCKED` o un `pg_try_advisory_xact_lock`).

---

### [H-02] Condiciones de carrera en `procesarCola` y `recuperar` permiten doble emisión de CAE o corte de la cola
- **Gravedad:** Crítico
- **Ubicación:** `lib/facturacion/emision.ts:44`, `lib/facturacion/emision.ts:51-59`, `lib/facturacion/emision.ts:69-105`, `lib/facturacion/emision.ts:122-138`, `app/clientes/acciones.ts:101, 161` y `app/api/cron/route.ts:31`
- **Qué pasa y cómo se dispara:**
  `procesarCola` no corre únicamente en el cron: también la ejecutan en vivo `emitirAccion` y `reintentarColaAccion` cuando cualquier usuario (incluido un `cliente`) emite o toca "Reintentar cola". Existen tres escenarios concretos:
  1. **Doble CAE en `recuperar()` (`emision.ts:69-105`):** si un comprobante quedó en `estado = 'emitiendo'` por un timeout de red y pasaron 2 minutos (`EMITIENDO_VENCIDO_MS`), `recuperar()` consulta `wsfe.consultar(...)` **sin haber reclamado atómicamente la fila**. Si el cron y un clic en "Reintentar cola" entran a la vez cuando el comprobante no había llegado a ARCA (`enArca === null`):
     - El Proceso 1 ejecuta `emision.ts:103` (`estado = 'pendiente', numero = null`), pasa a `emitirUno` (`emision.ts:57`), pide CAE a ARCA y marca el comprobante como `'emitido'` con su CAE y número.
     - Un instante después, el Proceso 2 termina su propio `wsfe.consultar` (que también había devuelto `null`) y ejecuta `emision.ts:103`: `db.update(comprobantes).set({ estado: 'pendiente', numero: null }).where(eq(comprobantes.id, c.id))` **sin `WHERE estado = 'emitiendo'`**. Eso pisa la factura ya emitida volviéndola a `'pendiente'` y borrándole el `numero`, e inmediatamente el Proceso 2 llama a `emitirUno` y emite un **segundo CAE correlativo en ARCA** para el mismo comprobante.
  2. **Colisión de numeración entre dos comprobantes del mismo punto de venta (`emision.ts:122-138`):** si hay dos comprobantes pendientes (`101` y `102`) del mismo cliente, punto de venta y tipo, dos ejecuciones concurrentes de `procesarCola` reclaman `101` y `102` respectivamente y llaman en paralelo a `wsfe.ultimoAutorizado`. Ambas reciben el mismo último número y calculan el mismo `numero + 1`. Al ejecutar `db.update(comprobantes).set({ numero })` en `emision.ts:137` (fuera de `try/catch`), la segunda explota con violación de `comprobantes_numero_unico`, abortando toda la corrida del cron/acción y dejando `102` colgado en `'emitiendo'` con `numero = null`.
  3. **Inversión de fechas ante fallo transitorio (`emision.ts:50-59`):** si en la misma cola hay una factura del día `13/12` y otra del `14/12` para el mismo punto de venta, y la del `13/12` sufre un error transitorio de red (`estado = 'error'`), el bucle continúa y emite en ARCA la del `14/12`. En el reintento siguiente, ARCA rechazará definitivamente la del `13/12` con validación `10016` por tener fecha anterior al último comprobante emitido.
- **Impacto:** Validez fiscal. Emisión duplicada de comprobantes reales con pérdida del primer CAE/número en la base, o bloqueo definitivo de facturas de días anteriores por adelantamiento de fecha en el punto de venta.
- **Arreglo sugerido:**
  1. Serializar la emisión por `(clienteId, puntoVenta, tipo)` (o globalmente en `procesarCola` con `pg_try_advisory_lock`) para que nunca corran dos pedidos WSFE simultáneos sobre el mismo punto de venta.
  2. En `recuperar()`, reclamar primero la fila con `UPDATE comprobantes SET ultimo_intento = now() WHERE id = $1 AND estado = 'emitiendo' AND ultimo_intento < $vencido RETURNING *`, y condicionar todos los `UPDATE` finales de `recuperar()` con `and(eq(comprobantes.id, c.id), eq(comprobantes.estado, 'emitiendo'))`.
  3. Si un comprobante de un `(clienteId, puntoVenta, tipo)` termina en `'conError'`, saltear en esa pasada los comprobantes posteriores del mismo `(clienteId, puntoVenta, tipo)` para no adelantarles la fecha en ARCA.

---

### [H-03] Doble emisión de Nota de Crédito en devoluciones por clics repetidos o pestañas paralelas
- **Gravedad:** Alto
- **Ubicación:** `lib/mercadopago/devoluciones.ts:49-89` y `app/clientes/[id]/cobros/page.tsx:106-108`
- **Qué pasa y cómo se dispara:**
  1. En `app/clientes/[id]/cobros/page.tsx:106-108`, el formulario de `emitirNotaDeCreditoAccion` usa un `<button type="submit">` común sin deshabilitarse mientras está pendiente.
  2. En `emitirNotaDeCredito()` (`devoluciones.ts:53`), `devolucionesPendientes(db, clienteId)` se ejecuta **fuera** de `db.transaction` y sin bloquear la fila de `movimientos`.
  3. Dentro de la transacción (`devoluciones.ts:60-89`), el `UPDATE` hace `devolucionAcreditada = devolucionAcreditada + pendiente.importe` sin verificar en el `WHERE` el valor previo de `devolucion_acreditada` ni que el resultado no supere `devuelto`.
  4. Si el contador hace doble clic en "Emitir nota de crédito", las dos peticiones leen el mismo saldo pendiente antes de que la primera confirme, encolan **dos Notas de Crédito C** asociadas a la misma factura y suman dos veces `devolucionAcreditada`. En devoluciones parciales (p. ej. \$400 sobre \$1.000) o sobre facturas globales, ARCA aprobará ambas Notas de Crédito reales.
- **Impacto:** Dinero y validez fiscal. Duplicación de Notas de Crédito reales en ARCA (reduciendo indebidamente la facturación fiscal del cliente y enviando dos PDFs de NC al comprador) y corrupción de `movimientos.devolucion_acreditada`.
- **Arreglo sugerido:** Mover la lectura del movimiento adentro de `db.transaction` con `SELECT ... FOR UPDATE` (o exigir en el `UPDATE`: `WHERE id = $id AND devolucion_acreditada + $importe <= devuelto RETURNING id`, lanzando error si no actualiza 1 fila), agregar `CHECK (devolucion_acreditada <= devuelto)` en la tabla `movimientos`, y deshabilitar el botón con `useFormStatus()` en la UI.

---

### [H-04] Rol `cliente` (y `colaborador`) puede emitir Notas de Crédito C manuales, y `asociadoId` carece de validación de pertenencia (IDOR) e importe
- **Gravedad:** Alto
- **Ubicación:** `app/clientes/acciones.ts:90-101`, `app/clientes/[id]/page.tsx:127-139`, `app/clientes/[id]/formulario-factura.tsx:49-66`, `lib/facturacion/nuevo-comprobante.ts:47-50, 66-83` y `lib/facturacion/emision.ts:139-160`
- **Qué pasa y cómo se dispara:**
  1. **Autorización de rol faltante:** `emitirAccion` (`app/clientes/acciones.ts:91`) solo valida `exigirAccesoCliente(clienteId)`. Tanto en el selector de `FormularioFactura` (`tipo = "13"`) como en la Server Action, un usuario con rol `cliente` o `colaborador` puede emitir Notas de Crédito C reales en ARCA, pese a que la política del sistema exige que **solo el `contador`** emita notas de crédito.
  2. **IDOR y falta de validación fiscal de `asociadoId`:** `validarComprobante()` (`nuevo-comprobante.ts:66-83`) solo comprueba por Zod que `asociadoId` exista como entero positivo cuando `tipo === 13`, sin consultar la base de datos. Luego `emitirUno()` (`emision.ts:139-141`) hace `db.select().from(comprobantes).where(eq(comprobantes.id, c.asociadoId))` **sin filtrar `eq(comprobantes.clienteId, c.clienteId)`**:
     - Un usuario autenticado que envíe un `POST` a `emitirAccion` cambiando `asociadoId` por el ID de un comprobante de **otro cliente** logra que `emision.ts:158` arme `CbteAsoc` con el `puntoVenta`, `numero` y `fecha` del comprobante ajeno.
     - Tampoco se valida que `asociado` sea una Factura C (`tipo === 11`), que esté en `estado === 'emitido'` con `numero !== null`, ni que el importe de la NC (más otras NCs previas no rechazadas sobre esa factura) no supere el importe original.
- **Impacto:** Validez fiscal y aislamiento entre clientes. Un usuario cliente puede anular sus propias facturas en ARCA sin aprobación del contador, o forzar referencias cruzadas / sobre-anulaciones sobre comprobantes.
- **Arreglo sugerido:** En `emitirAccion`, si `Number(form.get('tipo')) === TIPO_CBTE.notaCreditoC`, exigir `u.rol === 'contador'` (y ocultar la opción `13` en `FormularioFactura` cuando el usuario no sea `contador`). En `validarComprobante`, cuando `v.tipo === TIPO_CBTE.notaCreditoC`, consultar el comprobante `v.asociadoId` exigiendo `clienteId === v.clienteId`, `tipo === TIPO_CBTE.facturaC`, `estado === 'emitido'`, `numero !== null` y que la suma de NCs asociadas más `v.importe` no exceda `asociado.importe`.

---

### [H-05] Pasar un cliente de `simulacion` a `activo` emite en ARCA facturas reales retroactivas por cobros ya simulados
- **Gravedad:** Alto
- **Ubicación:** `lib/mercadopago/cierre.ts:192-206` (línea `203`), `app/clientes/[id]/cobros/reglas/page.tsx:96-140` y `app/configuracion/page.tsx:106-122`
- **Qué pasa y cómo se dispara:**
  1. El flujo operativo recomienda probar cada cliente durante ~2 semanas en modo `simulacion` antes de activar el cierre real (`reglas/page.tsx:105`, `docs/mercadopago.md:83`).
  2. Durante esas dos semanas de simulación la app no emite nada, por lo que el cliente real sigue obligado a facturar sus ventas por su cuenta (habitualmente desde *Comprobantes en línea* de ARCA, que **no aparece en `sincronizarCliente` por WSFEv1** sino recién cuando se sube manualmente el `.zip` de Mis Comprobantes, y aun subiéndolo no vincula `movimientos.comprobante_id`).
  3. Cuando el contador enciende `cierre.emision_real` y cambia al cliente de `simulacion` a `activo`, `cerrarCliente()` (`cierre.ts:203`: `...(real ? [] : [isNull(movimientos.simuladaId)])`) ignora `simuladaId` e **incluye todos los cobros ya simulados de los últimos 5 días (productos) o 10 días (servicios)** cuya fecha sea `>= ultimoReal`, emitiendo facturas reales por ventas pasadas. Ninguna de las pantallas (`Configuración` ni `Reglas`) advierte esto.
- **Impacto:** Validez fiscal y dinero. Duplicación automática de 5 a 10 días de facturación real al activar cada cliente que haya estado facturando manualmente durante la etapa de simulación.
- **Arreglo sugerido:** Al pasar a `activo`, por defecto facturar únicamente cobros posteriores a `modoDesde` (o excluir los que ya tienen `simuladaId IS NOT NULL`), salvo que el contador marque explícitamente una casilla de confirmación indicando que esos días simulados no fueron facturados por fuera.

---

### [H-06] Contraseña inicial permanente enviada en texto plano en la URL (`?ok=...`) y ausencia de cambio/revocación de clave
- **Gravedad:** Alto
- **Ubicación:** `app/configuracion/acciones.ts:17-19`, `app/configuracion/acciones.ts:34-52` y `app/configuracion/page.tsx:154-209`
- **Qué pasa y cómo se dispara:**
  1. `crearUsuarioAccion` (`app/configuracion/acciones.ts:51`) redirige a `/configuracion?ok=Usuario%20creado.%20Contrase%C3%B1a%20inicial%3A%20<clave>...` mediante HTTP `303`.
  2. La contraseña completa en texto plano queda en la barra de direcciones (`GET /configuracion?ok=...`), registrándose en el historial del navegador, en los logs HTTP de acceso de Render / proxies intermedios y potencialmente en encabezados `Referer`.
  3. Además, no existe en toda la aplicación una acción para que el usuario cambie su contraseña ni para que el contador restablezca una clave o desactive un usuario existente.
- **Impacto:** Confidencialidad de credenciales de contadores, colaboradores y clientes (acceso total a la cartera o a la facturación del cliente durante toda la vida de la cuenta).
- **Arreglo sugerido:** Usar `useActionState` en el formulario de creación de usuarios para devolver la contraseña generada únicamente en el cuerpo de la respuesta del POST en memoria (nunca en query params de un `redirect`), agregar una opción para que cada usuario cambie su contraseña y permitir al contador desactivar usuarios / revocar sus sesiones en `sesiones`.

---

### [H-07] Orden de ejecución en `/api/cron` factura y envía mails antes de importar devoluciones de Mercado Pago y comprobantes externos de ARCA
- **Gravedad:** Alto
- **Ubicación:** `app/api/cron/route.ts:28-41`
- **Qué pasa y cómo se dispara:**
  En `POST /api/cron`:
  1. Primero corren `cierreDiario` (línea `29`), `procesarCola` (línea `31`), `sincronizarPendientes` (línea `33`) y `enviarFacturasPendientes` (línea `34`).
  2. Recién al final corren `mantenimientoMp` (línea `38`) e `importarPendientes` de Mercado Pago (línea `40`).
  3. Si un cliente confirmó un cobro a las 20:10 y a las 20:40 devolvió ese pago en Mercado Pago, en la corrida de las 21:00 `cierreDiario` trabaja con el estado atrasado, emite la Factura C real en ARCA, `enviarFacturasPendientes` le manda el PDF por mail al comprador ya reembolsado, y segundos después `importarPendientes` descubre que el pago estaba `refunded`, obligando a emitir una Nota de Crédito.
  4. Análogamente, si el cliente emitió una factura con fecha de hoy desde otro sistema de web services, `cierreDiario` (línea `29`) corre antes que `sincronizarPendientes` (línea `33`), por lo que no ve esa factura en `ultimoReal` y puede encolar cobros de días anteriores que ARCA rechazará con error `10016`.
- **Impacto:** Validez fiscal y experiencia del comprador (facturas emitidas y enviadas por mail sobre operaciones ya devueltas, y rechazos evitables en la cola de ARCA).
- **Arreglo sugerido:** Invertir el orden en `app/api/cron/route.ts`: ejecutar primero `mantenimientoMp` → `importarPendientes` → `sincronizarPendientes`, y recién después `cierreDiario` → `procesarCola` → `enviarFacturasPendientes` → `avisosDelDia` → `resumenDeLaSemana`. Además, en las pasadas donde a algún cliente le toque su `horaCierre`, forzar la importación fresca de sus movimientos de Mercado Pago aunque no haya cumplido 1 hora desde `conexionesMp.importado`.

---

### [H-08] Notas de Crédito de devoluciones rechazadas por ARCA, contracargos sin `devuelto` y NCs manuales previas quedan desincronizados
- **Gravedad:** Medio
- **Ubicación:** `lib/mercadopago/devoluciones.ts:28-43, 85-89`, `lib/mercadopago/cierre.ts:272-287`, `lib/mercadopago/movimientos.ts:45-59` y `docs/mercadopago.md:123`
- **Qué pasa y cómo se dispara:**
  1. **NC rechazada sin alerta ni reintento:** `emitirNotaDeCredito` (`devoluciones.ts:87`) suma `devolucionAcreditada` en el momento de encolar la NC (`estado = 'pendiente'`), sin guardar la referencia de la NC en el movimiento. Si luego ARCA rechaza la NC (o falla 5 veces en `procesarCola`), `cierre.ts:272-287` **no avisa al contador** (porque `caidos` solo cruza `movimientos.comprobanteId`, que apunta a la Factura original y nunca a la NC), y como `devolucionAcreditada` ya igualó a `devuelto`, la devolución desaparece para siempre de "Devoluciones para revisar".
  2. **Contracargos (`charged_back`):** `docs/mercadopago.md:123` indica que los contracargos se tratan como devueltos y `cobros/page.tsx:29` los etiqueta como `"Devuelto o anulado"`. Sin embargo, `movimientos.ts:47` solo copia `p.transaction_amount_refunded` en `devuelto`, y `devolucionesPendientes` (`devoluciones.ts:33`) solo mira `devuelto > devolucion_acreditada`. Si Mercado Pago marca un cobro ya facturado como `charged_back` o `cancelled` con `transaction_amount_refunded = 0`, no se propone ninguna NC ni se alerta al contador.
  3. **Falta de cruce con NCs manuales:** si el contador ya anuló la factura manualmente desde `/clientes/[id]`, `devolucionesPendientes` no consulta `comprobantes` (`tipo = 13, asociadoId = factura.id`) y sigue proponiendo emitir otra NC desde "Ver cobros".
- **Impacto:** Validez fiscal y control contable (devoluciones cuya NC falló o contracargos que quedan facturados sin anular ni aviso, o doble anulación si hubo NC manual previa).
- **Arreglo sugerido:** Descontar en `devolucionesPendientes` las Notas de Crédito reales asociadas a `factura.id` cuyo `estado !== 'rechazado'` (o revertir/no computar `devolucionAcreditada` si la NC asociada pasa a `'rechazado'`), incluir NCs caídas en el aviso diario del cierre, y verificar/contemplar `estadoMp === 'charged_back'` cuando `devuelto == 0`.

---

### [H-09] Enlace OAuth de Mercado Pago reutilizable durante 7 días sin ligadura a sesión/navegador y aceptación de cuentas sin documento
- **Gravedad:** Medio
- **Ubicación:** `lib/mercadopago/conexion.ts:49-62, 91-95, 119-125`, `app/api/mercadopago/callback/route.ts:15-26` y `app/mp/conectar/page.tsx:34`
- **Qué pasa y cómo se dispara:**
  1. El token `state` (`firmarEstado`) codifica únicamente `clienteId.vence.hmac`, dura 7 días, **no es de un solo uso**, y `/api/mercadopago/callback` no comprueba ninguna cookie `httpOnly` generada al visitar `/mp/conectar` (CSRF de OAuth). Además, `<a href={urlDeAutorizacion(config, t)}>` en `app/mp/conectar/page.tsx:34` no incluye `rel="noreferrer"`.
  2. En `conexion.ts:121`, `if (documentoCorresponde(documento, cliente.cuit) === false)` solo rechaza cuando Mercado Pago informa un documento distinto; si `cuenta.identification?.number` viene vacío (`documentoCorresponde` devuelve `null`), **acepta la conexión** con `documentoVerificado: false`.
  3. Si el enlace `/mp/conectar?t=...` queda expuesto (reenvío de mail/mensaje, historial compartido) dentro de los 7 días, un tercero puede invocar directamente `/api/mercadopago/callback?state=<t>&code=<code_ajeno>` incluso después de que el cliente ya conectó su cuenta y pisar la fila en `conexiones_mp` (`onConflictDoUpdate`).
- **Impacto:** Integridad de datos y facturación. Riesgo de sobrescribir la cuenta de Mercado Pago de un cliente con otra cuenta sin documento verificado.
- **Arreglo sugerido:** Al abrir `/mp/conectar?t=...`, setear una cookie `httpOnly` + `sameSite: 'lax'` de corta duración (p. ej. 15 minutos) con un nonce aleatorio incluido en el `state` hacia Mercado Pago y verificarla en `/api/mercadopago/callback`; invalidar el enlace una vez que `conexiones_mp` quedó en estado `'ok'` (p. ej. incluyendo el timestamp previo `conectado` en la firma o rechazando reconexiones sobre una cuenta ya `'ok'` sin desconectar antes); y exigir confirmación explícita del contador antes de importar/facturar si `documentoVerificado === false`.

---

### [H-10] Falta de protección contra fuerza bruta en `/login`, ausencia de baja/limpieza de sesiones y alcance excesivo del rol `colaborador`
- **Gravedad:** Medio
- **Ubicación:** `app/login/acciones.ts:14-26`, `lib/auth.ts:33-55`, `app/configuracion/page.tsx:187-191` y `app/clientes/acciones.ts:31, 43, 56, 82, 91, 138, 157, 167`
- **Qué pasa y cómo se dispara:**
  1. `iniciarSesionAccion` (`app/login/acciones.ts:14`) no tiene límite de intentos por IP ni por cuenta, ni demora ante fallos repetidos, ni registra intentos fallidos o exitosos en `auditoria`.
  2. Las sesiones duran 30 días (`DURACION_SESION_MS`) y nunca se borran las filas vencidas de `sesiones`, ni hay botón en `/configuracion` para desactivar usuarios (`activo = false`) o cerrar sus sesiones remotamente.
  3. Aunque funcionalmente se contemplan `contador` y `cliente`, el esquema y la UI permiten crear usuarios con rol `colaborador` (`app/configuracion/page.tsx:189`). Un `colaborador` puede dar de alta y editar cualquier cliente (incluyendo cambiar su `cuit` y `puntoVenta`), emitir facturas y Notas de Crédito manuales, subir `.zip` de Mis Comprobantes, desconectar Mercado Pago y confirmar cobros en la bandeja de cualquier cliente. Además, `reintentarColaAccion` (`app/clientes/acciones.ts:156`) llamada por un `cliente` procesa la cola de toda la cartera y le devuelve en pantalla los totales globales de comprobantes emitidos/rechazados del estudio.
- **Impacto:** Seguridad de acceso y segregación de funciones.
- **Arreglo sugerido:** Agregar rate limiting por email e IP en `iniciarSesionAccion` (puede apoyarse en una tabla o contador en Postgres) y auditar logins fallidos/exitosos; limpiar sesiones vencidas en el cron; filtrar `procesarCola` por `clienteId` cuando la invoca un usuario `cliente`; y revisar o restringir explícitamente qué acciones puede ejecutar `colaborador` (o retirar la opción de la UI si hoy no se usa).

---

### [H-11] Descompresión de `.zip` sin límite acumulado de memoria (riesgo de OOM en Render Free) y lecturas sin control de bordes
- **Gravedad:** Medio
- **Ubicación:** `lib/facturacion/archivos-arca.ts:14-42, 100-103`, `app/historial/acciones.ts:8, 18-22` y `lib/clientes.ts:133-157`
- **Qué pasa y cómo se dispara:**
  1. `subirHistorialAccion` acepta múltiples archivos por hasta 5 MB comprimidos (`bodySizeLimit: '6mb'`), y `csvDelZip` descomprime hasta 20 entradas `.csv` por cada `.zip` con `maxOutputLength: 10_000_000` (10 MB) **por entrada**, no acumulado. Varios `.zip` pequeños (o uno solo con 20 CSVs de 10 MB = 200 MB en `Buffer`, duplicados luego a `string` UTF-8 y arreglo de líneas en `leerMisComprobantes`) pueden reservar >500 MB–1 GB de RAM de golpe y matar el contenedor de Render Free (512 MB RAM) por OOM en medio de otras operaciones.
  2. En `csvDelZip` (`archivos-arca.ts:24-36`), los punteros `p` y `local` leídos del directorio central del `.zip` no validan `p + 46 <= zip.length` ni `local + 30 <= zip.length` antes de invocar `readUInt32LE` / `readUInt16LE`, lanzando `RangeError` de Node ante un archivo truncado o manipulado.
  3. `importarHistorial` (`lib/clientes.ts:134-157`) ejecuta un `INSERT` individual por cada fila del CSV fuera de transacción; con la app en Render `oregon` (`render.yaml:8`) y la base en Supabase `sa-east-1` (`docs/despliegue.md:8`), miles de filas implican miles de roundtrips intercontinentales secuenciales.
- **Impacto:** Disponibilidad (caída del proceso Node por memoria o lentitud extrema en cargas históricas).
- **Arreglo sugerido:** Llevar un contador acumulado de bytes descomprimidos para toda la subida (p. ej. tope total de 15–20 MB), validar límites de offsets antes de cada `readUInt*` en `csvDelZip`, e insertar las filas de `importarHistorial` en lotes (`values(loteDe200).onConflictDoNothing()`).

---

### [H-12] Degradación de TLS (`DEFAULT@SECLEVEL=1`) aplicada también a Mercado Pago, y caché permanente de promesa rechazada en `obtenerDb()`
- **Gravedad:** Medio
- **Ubicación:** `lib/http.ts:8-20, 52-80` y `lib/db/index.ts:21-26`
- **Qué pasa y cómo se dispara:**
  1. `lib/http.ts:8-20` crea un único `dispatcher` global con `ciphers: 'DEFAULT@SECLEVEL=1'` (necesario para los servidores de ARCA con parámetros DH antiguos), pero `pedirJson` y `descargarTexto` (`http.ts:65, 77`) también usan ese mismo `dispatcher` para todas las llamadas OAuth y de pagos a `https://api.mercadopago.com`, contradiciendo el comentario de `http.ts:5-6` y debilitando la configuración TLS donde viajan `MP_CLIENT_SECRET`, `refresh_token` y `access_token`.
  2. En `lib/db/index.ts:23-26`, `global.__dbMonotributo ??= crear(process.env.DATABASE_URL)` no limpia la variable global si la promesa falla. Si en un arranque en frío de Render falla temporalmente la conexión o `migratePg` contra Supabase, la promesa rechazada queda guardada para siempre y **todos los requests siguientes fallan inmediatamente** hasta reiniciar el servicio.
- **Impacto:** Seguridad de transporte hacia Mercado Pago y caída persistente de toda la app ante un microcorte inicial de base de datos.
- **Arreglo sugerido:** Usar el `dispatcher` con `SECLEVEL=1` exclusivamente en `postSoap` (dejando TLS estándar de Node/OpenSSL 3 para `pedirJson` y `descargarTexto`), y en `obtenerDb()` agregar `.catch((e) => { global.__dbMonotributo = undefined; throw e; })`.

---

### [H-13] Restricciones/índices faltantes en base de datos, edición de `puntoVenta`/`cuit` sin revalidar delegación y presupuesto de tiempo del cron
- **Gravedad:** Bajo
- **Ubicación:** `lib/db/schema.ts:104, 249-255`, `lib/clientes.ts:67-72`, `lib/mercadopago/totales.ts:6-8` y `supabase/cron.sql:15`
- **Qué pasa y cómo se dispara:**
  1. **Esquema DB (`lib/db/schema.ts`):**
     - `comprobantes.asociadoId` (`schema.ts:104`) no tiene clave foránea a `comprobantes.id` ni índice.
     - `movimientos.comprobanteId` (`schema.ts:249`) y `movimientos.simuladaId` (`schema.ts:255`) no tienen índice (encarece el `innerJoin` de `cierre.ts:276` y consultas por factura).
     - No hay restricciones `CHECK (importe > 0)` en `comprobantes` ni `CHECK (devolucion_acreditada <= devuelto)` en `movimientos`.
  2. **Cambio de `puntoVenta` o `cuit` (`lib/clientes.ts:67-72`):** `actualizarCliente` permite modificar `puntoVenta` (y `cuit`, que solo tiene `readOnly` en HTML) conservando `delegacionEstado = 'ok'`, lo que permitiría que el cierre activo intente facturar en un punto de venta no habilitado para web services.
  3. **Consultas sin límite y duración del cron:** `movimientosDe` (`totales.ts:6-8`, usada en `/clientes/[id]/cobros`) y `contarSinConfirmar` (`bandeja.ts:24-26`) leen todas las filas sin `LIMIT` / `COUNT(*)` en SQL. Además, `/api/cron` concentra en una sola petición HTTP (con timeout de 120 s en `supabase/cron.sql:15`) cierre, hasta 50 emisiones en ARCA, 100 consultas de sincronización, 20 envíos de PDF con pausas de 600 ms, alertas, resumen, mantenimiento OAuth e importación de 10 cuentas MP; al crecer la cartera puede superar los 120 s (y de paso disparar el solapamiento de `[H-01]`).
- **Impacto:** Integridad referencial, rendimiento con volumen y riesgo de timeouts en el cron a medida que crezca la cartera.
- **Arreglo sugerido:** Agregar los índices y `CHECK` mencionados en una nueva migración; en `actualizarCliente`, bloquear cambios de `cuit` y pasar `delegacionEstado` a `'pendiente'` si cambia `puntoVenta`; usar `count(*)` en `contarSinConfirmar` y `limit` en `movimientosDe`.

---

### [H-14] Comportamiento ante rotación/falta de `APP_SECRET`, ambiente por defecto en Configuración y cabeceras HTTP de seguridad
- **Gravedad:** Bajo
- **Ubicación:** `lib/arca/servicio.ts:37-53`, `lib/mercadopago/conexion.ts:190-220`, `app/configuracion/page.tsx:81`, `app/configuracion/acciones.ts:61`, `next.config.ts:3-10` y `app/comprobantes/[id]/pdf/route.ts:23`
- **Qué pasa y cómo se dispara:**
  1. **Si cambia o se rota `APP_SECRET`:** el descifrado AES-GCM falla lanzando `Error`. En `revisarConexiones` (`conexion.ts:208-218`), si además una conexión de Mercado Pago ya entró en `c.vence <= ahora`, el `catch` no distingue un fallo de `APP_SECRET` de un rechazo de OAuth y marca la conexión en la base como `'caida'`. Si `APP_SECRET` falta (`undefined`), `configArca` (`servicio.ts:39`) ignora en silencio el certificado de la base e intenta leer variables de entorno (cuyo default en `config.ts:83` es `'homologacion'`), devolviendo `null` si no están.
  2. **Default de ambiente en UI:** en `/configuracion` (`page.tsx:81` y `acciones.ts:61`), el selector y el fallback al generar un certificado nuevo usan `'produccion'` por defecto (`form.get('ambiente') === 'homologacion' ? 'homologacion' : 'produccion'`).
  3. **Cabeceras HTTP y descarga PDF:** `next.config.ts` no configura cabeceras de seguridad (`Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Strict-Transport-Security`). Además, `app/comprobantes/[id]/pdf/route.ts:23` nombra siempre el archivo `Factura-C-...pdf` aunque sea una Nota de Crédito C (`tipo === 13`).
- **Impacto:** Riesgo operativo ante errores de entorno en Render y falta de defensa en profundidad en el navegador.
- **Arreglo sugerido:** Validar al arranque que `APP_SECRET` tenga al menos 16 caracteres (y verificar que pueda descifrar el certificado guardado antes de correr tareas destructivas como marcar conexiones caídas), exigir que `ambiente` sea explícitamente `'homologacion'` o `'produccion'` sin fallback silencioso a `'produccion'`, configurar `headers()` en `next.config.ts` (especialmente `Referrer-Policy: no-referrer`), y ajustar el nombre del PDF según `c.tipo`.

---

### [H-15] Cálculo de 12 meses en `tableroClientes` acoplado al reloj/huso del servidor y brechas en la suite de pruebas
- **Gravedad:** Bajo
- **Ubicación:** `lib/consultas.ts:9-14, 17-18`, `lib/categorias/alertas.ts:100`, `lib/categorias/tablero.ts:66`, `tests/alertas.test.ts:11, 26`, `tests/arca.test.ts:45` y `tests/certificado.test.ts:25`
- **Qué pasa y cómo se dispara:**
  1. `inicioDoceMeses` (`lib/consultas.ts:9-14`) opera con `setFullYear` y `setDate` en el huso horario local del proceso (UTC en Render, no `America/Argentina/Buenos_Aires`), y `tableroClientes(db)` no recibe `ahora`/`hoy`, por lo que `revisarTopes(db, enviar, ahora)` y `cargarCartera(db, hoy)` calculan `facturado12m` contra `new Date()` real del sistema en lugar de la fecha recibida por parámetro.
  2. **Prueba que pasa por acoplamiento temporal:** `tests/alertas.test.ts:26` inserta facturas con `fechaArca(new Date())` (fecha real de ejecución) mientras evalúa `revisarTopes` con `AHORA = 2026-12-13` fijo (`alertas.test.ts:11`). Hoy pasa porque ambas caen en diciembre de 2026, pero oculta que `revisarTopes` ignora `ahora` para la ventana de 12 meses (y el test dejará de coincidir cuando pase un año calendario).
  3. **Portabilidad y cierre de tests:** `tests/arca.test.ts:45` y `tests/certificado.test.ts:25` dependen del binario externo `openssl` en el `PATH` (fallan con `ENOENT` en Windows estándar; los otros 118 de 120 tests pasan), y `crear('memory://')` no expone `close()` sobre `PGlite`, dejando el proceso `vitest run` vivo tras terminar en Windows.
  4. **Caminos críticos sin tests:** no existen pruebas para rutas HTTP (`/api/cron`, `/api/mercadopago/callback`, `/comprobantes/[id]/pdf`), Server Actions (`app/**/acciones.ts`), controles de rol/aislamiento (`exigirUsuario`, `exigirAccesoCliente`), validación de `asociadoId` en Notas de Crédito, ni ejecuciones concurrentes de cola/cierre/devoluciones.
- **Impacto:** Cobertura incompleta sobre la capa de autorización/acciones y fragilidad temporal de `alertas.test.ts`.
- **Arreglo sugerido:** Calcular `inicioDoceMeses` sobre cadenas `AAAAMMDD` en hora argentina recibiendo `ahora`, pasar esa fecha desde `cargarCartera` y `revisarTopes`, usar una fecha fija derivada de `AHORA` en `tests/alertas.test.ts`, y sumar tests de autorización, concurrencia y `asociadoId`.

---

### [H-16] Plazo a fin de mes para Concepto 1 (Productos) y almacenamiento de datos personales de pagadores
- **Gravedad:** Informativo
- **Ubicación:** `lib/mercadopago/cierre.ts:25, 40`, `docs/mercadopago.md:97-100` y `lib/db/schema.ts:238-241`
- **Qué pasa:**
  1. Como ya deja asentado `docs/mercadopago.md:97-100`, para clientes con `concepto = 1` (Productos) `ultimoDiaParaFacturar` aplica la ventana de 5 días corridos sin bloquear el cruce de mes calendario; si ARCA rechazara un cobro de los últimos días del mes facturado en los primeros del mes siguiente, la factura quedará en `'rechazado'` y el cierre avisará al contador.
  2. La tabla `movimientos` conserva en texto claro `pagador_doc`, `pagador_nombre`, `pagador_email` y `descripcion` de los compradores de Mercado Pago (necesarios para excluir remitentes, mostrar la bandeja al cliente y enviar la factura por mail; en la vista de exploración cruda `/cobros/[movimiento]` sí se enmascaran). Conviene tener presente el cumplimiento de la Ley 25.326 y la autorización firmada del cliente prevista en `docs/plan.md:163-164`.

---

## 3. Lo que revisé y está bien

- **Cifrado de secretos en reposo (`lib/arca/certificado.ts`):** `AES-256-GCM` con clave derivada por `scryptSync`, sal aleatoria de 16 bytes e IV aleatorio de 12 bytes por cada cifrado, con verificación de AuthTag tanto para la clave privada de ARCA como para `access_token` y `refresh_token` de Mercado Pago.
- **Repositorio, `.gitignore` e historial de Git:** `.env`, `.env.*`, `.secrets/`, `*.key`, `*.pem`, `*.crt`, `*.csr` y `.data/` están correctamente ignorados (hoy no existen `.env` ni `.secrets/` en el árbol de trabajo, y no hay secretos ni claves privadas en ningún commit histórico).
- **Logs y auditoría (`lib/auditoria.ts`):** ningún `registrar()` ni `console.*` vuelca claves privadas, tokens OAuth, tickets WSAA ni hashes de contraseñas.
- **Hashing de contraseñas y tokens de sesión (`lib/auth.ts`, `app/inicio/acciones.ts`):** `scrypt` con sal aleatoria de 16 bytes, comparación en tiempo constante (`timingSafeEqual`), verificación ficticia cuando el email no existe para evitar enumeración por tiempo, cookies `httpOnly` + `sameSite: 'lax'` + `secure` en producción, tokens de 256 bits guardados solo como `SHA-256` en la base, y alta atómica del primer contador (`WHERE NOT EXISTS`).
- **Seguro general de emisión real (`lib/mercadopago/seguro.ts`):** `cierre.emision_real` viene apagado por defecto y bloquea efectivamente toda emisión real originada en cobros de Mercado Pago —impide pasar clientes a `'activo'`, degrada a simulación a cualquier cliente que estuviera `'activo'` en la base y bloquea `emitirNotaDeCredito` en devoluciones—, sin caminos alternativos desde cobros que lo esquiven.
- **Autenticación del cron (`app/api/cron/route.ts:20-24`):** exige `POST` con `Authorization: Bearer <CRON_SECRET>`, rechaza si `CRON_SECRET` no está definido y compara en tiempo constante con `timingSafeEqual`.
- **Aislamiento de lectura entre clientes (`lib/web/sesion.ts`, `app/comprobantes/[id]/pdf/route.ts`, `app/clientes/[id]/**`):** todas las páginas privadas, descargas de PDF y acciones de bandeja/envío verifican sesión y comprueban `u.clienteId === clienteId` (o rol del estudio), impidiendo que un usuario `cliente` lea o modifique datos de otro cliente (con la única excepción de `asociadoId` reportada en `[H-04]`).
- **Prevención de SQL Injection, XSS e inyección de mails/archivos:** Drizzle usa consultas parametrizadas en todo el proyecto (incluidos bloques `sql\`...\``); React escapa todas las salidas sin uso de `dangerouslySetInnerHTML`; `csvDelZip` procesa en memoria sin escribir a disco (inmune a *path traversal* con `..`); `esc()` escapa valores en XML hacia ARCA; y los mails salen en texto plano vía JSON HTTPS a Resend con `Idempotency-Key`.
- **Redondeos e importes fiscales (`lib/arca/wsfe.ts:252`, `lib/db/schema.ts`):** columnas monetarias en `numeric(14, 2)`, aritmética redondeada al centavo con `Math.round(x * 100) / 100` y descuento correcto de devoluciones parciales antes de facturar.
- **Vulnerabilidades de `npm audit`:** las 4 vulnerabilidades moderadas (`esbuild <=0.24.2`, `GHSA-67mh-4wv8-2f99`, arrastrada por `drizzle-kit`) afectan únicamente al servidor de desarrollo de `esbuild` dentro de `devDependencies` y **no alcanzan al código ni al servidor de producción**.

---

## 4. Lo que no pude revisar

- **Configuración efectiva en los paneles de Render, Supabase y Mercado Pago Developers:** por tratarse de una auditoría estrictamente local y de solo lectura, queda sin verificar qué variables están cargadas hoy en Render (`APP_SECRET`, `CRON_SECRET`, `APP_URL`, `MP_CLIENT_SECRET`, `RESEND_API_KEY`), si Row Level Security (RLS) o las políticas de red de Supabase están restringidas, si PKCE/permisos de la app de Mercado Pago coinciden con `docs/mercadopago.md` y cada cuánto está programado efectivamente `pg_cron` en la instancia productiva.
- **Comportamiento real de la API de Mercado Pago ante contracargos (`charged_back`), rendimientos de cuenta y cobros QR/Point/Link del cliente piloto:** tal como documenta `docs/mercadopago.md:123, 155-159`, no hay capturas reales en el repositorio de esos eventos para confirmar todos los campos exactos que entrega Mercado Pago en producción (por ejemplo, si `transaction_amount_refunded` permanece en `0` durante un `charged_back`).
- **Ejecución local de las 2 pruebas que invocan `openssl` por CLI (`tests/arca.test.ts:45` y `tests/certificado.test.ts:25`):** en este entorno Windows no está el ejecutable `openssl` en el `PATH` (`spawnSync openssl ENOENT`); las 118 pruebas restantes y `npm run typecheck` se ejecutaron y pasaron completas.

---

## 5. Orden sugerido para arreglar

1. **Bloque 1 — Blindaje fiscal antes de encender `cierre.emision_real` (imprescindible):**
   - **Concurrencia e idempotencia (`[H-01]`, `[H-02]`, `[H-03]`, `[H-13]` parcial):** exigir `comprobante_id IS NULL` con conteo de filas en `facturar()`, bloquear por cliente/punto de venta en `cierreDiario` y `procesarCola`, reclamar atómicamente y filtrar `WHERE estado = 'emitiendo'` en `recuperar()`, frenar el punto de venta en esa pasada si un comprobante anterior dio error de red, y bloquear la fila + agregar `CHECK (devolucion_acreditada <= devuelto)` en `emitirNotaDeCredito`.
   - **Transición de simulación a activo y orden del cron (`[H-05]`, `[H-07]`):** evitar que al pasar de `simulacion` a `activo` se facturen retroactivamente los cobros ya simulados sin confirmación explícita, y reordenar `app/api/cron/route.ts` para importar Mercado Pago y sincronizar ARCA **antes** de correr `cierreDiario`.
   - **Notas de Crédito manuales (`[H-04]`):** restringir `tipo = 13` exclusivamente al rol `contador` en `emitirAccion` y validar en `validarComprobante` que `asociadoId` pertenezca al mismo `clienteId`, esté emitido y no supere el saldo de la factura.

2. **Bloque 2 — Credenciales, autenticación y OAuth (alta prioridad de seguridad):**
   - **Contraseñas y sesiones (`[H-06]`, `[H-10]`):** sacar la contraseña inicial de la URL de redirección (`?ok=...`), agregar cambio de clave / baja de usuarios, poner rate limiting en `/login`, revisar permisos del rol `colaborador` y filtrar `reintentarColaAccion` por cliente.
   - **OAuth Mercado Pago y cabeceras (`[H-09]`, `[H-14]`):** atar `/mp/conectar` → `/api/mercadopago/callback` con cookie `httpOnly` de corta duración, impedir sobrescribir conexiones `'ok'` reutilizando enlaces viejos y agregar `Referrer-Policy: no-referrer` y demás cabeceras en `next.config.ts`.

3. **Bloque 3 — Resiliencia operativa, devoluciones fallidas y pruebas:**
   - **Devoluciones y contracargos (`[H-08]`):** contemplar NCs rechazadas por ARCA, NCs manuales previas y pagos `charged_back`.
   - **Infraestructura y límites (`[H-11]`, `[H-12]`, `[H-13]`):** separar el dispatcher TLS de ARCA del de Mercado Pago, no cachear promesas fallidas en `obtenerDb()`, poner tope acumulado de RAM + chequeos de borde en `csvDelZip` + inserción por lotes en `importarHistorial`, reiniciar `delegacionEstado` si cambia `puntoVenta` y agregar índices faltantes.
   - **Fechas y suite de tests (`[H-15]`):** parametrizar `inicioDoceMeses` en hora argentina en `tableroClientes` y agregar tests de concurrencia, autorización y `asociadoId`.
