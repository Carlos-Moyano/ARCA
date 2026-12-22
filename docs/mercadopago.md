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
- El enlace lleva a una página con un botón **Continuar en Mercado Pago**: al apretarlo se deja un código en ese navegador y se
  manda a autorizar. La vuelta solo conecta si es el mismo navegador y dentro de 30 minutos; abrir el enlace en otra parte o
  reenviarlo no sirve para conectar otra cuenta.
- Una cuenta **ya conectada no se pisa**: para conectar otra hay que desconectar primero (una conexión caída sí se reconecta).
- Si Mercado Pago no informa el documento de la cuenta, la ficha muestra **Confirmar que es la cuenta del cliente** (solo el contador).
  Sin esa confirmación no se puede pasar el cierre a activo, y si ya estaba activo y se reconectó otra cuenta, no emite.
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
- Propuesta de cada cobro, según las reglas del cliente y en este orden: (1) transferencia desde otra cuenta de Mercado
  Pago con el CUIT o DNI del cliente = cuenta propia; (2) remitente excluido; (3) por debajo del monto mínimo = no
  venta; (4) tipo de cobro marcado como venta (de entrada QR, Point y link); lo demás = a confirmar.
- **Las transferencias desde bancos u otras billeteras no dicen quién las mandó:** Mercado Pago pone como pagador al
  propio titular (comprobado el 14/12/2026 con una transferencia desde Brubank), y ningún otro campo lo identifica. En
  cada una, **ver datos** muestra todo lo que llega.
- Ayuda para decidir: en la prueba, la transferencia de un tercero tuvo retención de Ingresos Brutos (SIRCUPA) y la del
  propio titular no. Se muestra en la lista, pero no cambia la clasificación: es un caso de cada uno, en Corrientes, y
  puede no haber retención por otros motivos.

## Reglas por cliente

- **Ver cobros → Reglas de clasificación** (solo el contador). Se configuran los tipos de cobro que se proponen como venta,
  el monto mínimo y los remitentes que no son venta (por documento o, si no hay, por nombre), con su motivo.
- Al cambiar una regla se rehace la propuesta de los cobros que nadie corrigió a mano (columna `origen` = regla). Lo que
  una persona fije (`origen` = manual, desde la bandeja del punto 4) no se toca. Cada cambio queda en la auditoría.
- Los remitentes solo sirven donde Mercado Pago informa quién pagó: las transferencias bancarias (CVU) no traen
  remitente, así que no se pueden excluir por esta vía.
- Sin ajustes se aplican las iniciales (`lib/mercadopago/reglas.ts`).

## Bandeja del cliente

- **Cobros por confirmar** (en la ficha del cliente, con el número de pendientes). La ven el cliente y el estudio; el cliente
  solo la suya. Lista lo que entró y nadie confirmó (`origen` = regla), lo más viejo primero.
- Cada cobro: **Es una venta**, o **No es una venta** con un motivo (cuenta propia, préstamo, reintegro, familiar, otro).
  Eso fija la clasificación (`origen` = manual): las reglas no la vuelven a tocar. Queda en la auditoría con el estado anterior.
- **Dar por buenas las propuestas** confirma de una vez lo que las reglas ya propusieron; los "a confirmar" se hacen uno por uno.
- **Aprendizaje:** si el cliente descarta dos veces al mismo remitente, en **Reglas de clasificación** aparece la sugerencia
  "¿Excluir siempre a...?". La agrega el contador (el cliente no cambia reglas). Solo vale para remitentes que Mercado Pago
  identifica: en las transferencias bancarias no dice quién mandó.
- Todavía no factura nada ni avisa al cliente: eso es el cierre diario (punto 5). Tampoco hay recordatorios ni escalado al contador.

## Acreditado vs. facturado

**Ficha del cliente → Acreditado vs. facturado** (contador y colaborador). Desde el 22/12/2026 es el uso principal de los cobros:
sirve aunque el cliente facture por fuera y no emite nada.

- Por mes (el actual y los 12 anteriores): ventas cobradas con QR, Point y link, ventas por transferencia y otros medios, lo
  facturado (facturas menos notas de crédito), la diferencia y lo que está a confirmar. Los cálculos están en `lib/mercadopago/cruce.ts`.
- **Traer el último año de Mercado Pago** importa de a 30 días los últimos 364 (la API no busca rangos de un año o más; se supone
  que tampoco entrega pagos anteriores a 12 meses). Se puede repetir sin duplicar. Los cobros que ya no se podrían facturar con su
  fecha entran marcados como avisados, para que el cierre no mande avisos por ellos.
- Las transferencias quedan a confirmar y no cuentan como venta hasta que se marquen en **Cobros por confirmar** (muestra de a 200).
- **Solo se comparan meses completos:** cobros desde el primer día (`conexiones_mp.cubierto_desde`, migración `0017`) y CSV de Mis
  Comprobantes bajado después de terminado el mes (salvo "solo desde esta app"). Se supone que el CSV cubre los últimos 12 meses.
- **Marca de diferencia (criterio propuesto, a revisar):** en el total de meses completos, lo sin facturar supera el 10% de las
  ventas cobradas. Se avisa en la pantalla y en el resumen semanal; "en aumento" es que el último mes completo quedó peor que el anterior.
- No ve efectivo ni bancos: facturar más de lo que entró es normal.
- Sin probar con datos reales: cuánto historial entrega Mercado Pago con el permiso de un cliente.

## Cierre diario

- **Ver cobros → Reglas de clasificación → Cierre diario** (solo el contador). Cada cliente tiene tres modos: **apagado** (de
  entrada), **simulación** y **activo**. Cada cambio queda en la auditoría.
- **Seguro general (Configuración → Emisión real desde los cobros):** viene **apagado**. Mientras esté apagado ningún cliente
  puede pasar a "activo", y uno que ya estuviera en "activo" solo simula. Se enciende para todo el estudio cuando el
  producto esté listo para facturar de verdad. Hoy no se emite ninguna factura desde los cobros.
- **Simulación** (`lib/mercadopago/cierre.ts`): corre el mismo cierre, con los mismos controles (plazo de ARCA, orden de fechas,
  importes que exigen identificar al comprador, avisos al contador, factura global), pero **no crea ningún comprobante ni
  toca ARCA**. Solo anota en `facturas_simuladas` lo que habría emitido y marca los cobros (`simulada_id`) para no repetirlos.
  Alcanza con tener el punto de venta: no exige la delegación. Se ve en **Ver cobros → Simulación del cierre** (lista por fecha
  de factura con el total) y en cada cobro ("Simulado: se habría facturado"). Los mails del cierre dicen que es una
  simulación. El plan sugiere dos semanas por cliente antes de pasar a activo. Al habilitar el seguro y pasar a activo, lo
  simulado que no se facturó se emite de verdad con la fecha de su cobro, si el plazo de ARCA lo permite.
- Para pasar un cliente a activo hacen falta el seguro habilitado, el punto de venta y la delegación verificada.
- Activo, el cron (`lib/mercadopago/cierre.ts`) hace una vez por día y por cliente, desde la hora elegida (de entrada 21,
  hora de Argentina): una **factura C a consumidor final** por cada cobro que el cliente **confirmó** como venta, con la
  fecha del cobro, por el importe bruto menos lo devuelto y con el concepto del cliente. Lo que no se confirmó
  (`origen` = regla) no se factura. Las facturas entran a la cola de emisión normal y salen en la misma pasada.
- **Factura global:** si se tilda, una sola factura por día con el total de lo confirmado de ese día.
- El comprobante queda vinculado al cobro (`movimientos.comprobante_id`; en **Ver cobros** se ve su estado y número), así que
  un cobro nunca se factura dos veces. Un cobro devuelto del todo no se factura; uno devuelto en parte, por la diferencia.
- No se manda la factura al comprador: eso es el punto 8.
- **Plazo de fechado** (manual del web service de ARCA, WSFEv1, campo `CbteFch` y validación 10016, leído el 15/12/2026):
  la fecha del comprobante puede ir hasta 5 días antes o después de la fecha de envío para productos (concepto 1) y hasta
  10 para servicios o ambos (conceptos 2 y 3). Pasado ese plazo el cobro no se factura solo (`PLAZO_DE_FECHADO`).
  - Para productos el manual agrega que la fecha «no podrá exceder el mes de presentación». Se entiende que no puede ser de
    un mes posterior, algo que un cobro nunca es. Una página de ARCA sobre exportación de servicios habla de fechas dentro
    del mismo mes calendario: si se aplicara a los productos, un cobro de fin de mes no se podría facturar en el mes
    siguiente. **No está aclarado**; afecta solo a clientes con concepto 1 y cobros de los últimos días del mes.
  - La misma validación exige que la fecha sea **mayor o igual a la del último comprobante emitido para ese tipo y punto de
    venta**. Por eso un cobro más viejo que la última factura del punto de venta no se factura solo: se avisa al contador.
    Pasa, por ejemplo, si el cliente confirma tarde un cobro de ayer cuando ya se facturó uno de hoy.
- **Aviso al contador** (un mail por contador y por día, cada cosa una sola vez): cobros sin confirmar a 2 días o menos de
  vencer el plazo, o ya vencidos; cobros confirmados que no se pudieron facturar (plazo vencido, importe que exige identificar
  al comprador, etc.); facturas que ARCA rechazó. Si falta configurar el envío de mails, queda sin marcar y se avisa después.
- Una factura rechazada no se rehace sola: el cobro sigue vinculado a ella y hay que resolverlo a mano.
- Al pasar un cliente a activo conviene hacerlo de a uno y mirar el resultado el primer día.

## Seguridad de la emisión (auditoría, bloque 1)

Antes de encender la emisión real se corrigió lo que dejó la auditoría de código (`docs/auditoria-informe.md`):

- **Una sola pasada a la vez.** El cierre diario y la cola de emisión toman un bloqueo con vencimiento (tabla `bloqueos`, `lib/bloqueo.ts`,
  10 minutos). Si otra pasada está en marcha, la nueva no hace nada y el resultado dice `ocupado`/`ocupada`; los comprobantes siguen
  pendientes y salen en la pasada siguiente. Si un proceso se cae, el bloqueo vence solo.
- **Cada cobro se factura una vez, aunque el bloqueo fallara.** Al vincular los cobros a la factura solo se toman los que siguen libres;
  si falta alguno, se deshace todo, incluida la factura.
- **La cola no adelanta fechas.** Si un comprobante de una serie (cliente, punto de venta, tipo) falla por un problema pasajero, los que le
  siguen esperan a la próxima pasada: ARCA rechaza fechas anteriores a la del último comprobante (error 10016). La recuperación de un
  comprobante "emitiendo" solo toca los que siguen en ese estado.
- **Lo simulado nunca se emite solo.** Al pasar un cliente a "activo" con cobros simulados que nunca se facturaron, hay que elegir:
  *dejarlos sin facturar* (el cliente ya los facturó por fuera) o *emitirlos* con la fecha de su cobro. Sin elegir, no se activa.
- **Orden del cron:** primero se trae lo de afuera (permisos y cobros de Mercado Pago, comprobantes de ARCA) y recién después se cierra,
  emite y manda por mail. Además, antes de cerrar a cada cliente se vuelven a traer sus cobros, sin esperar la hora de la importación; si
  eso falla, ese cliente espera a la próxima pasada.
- **Notas de crédito:** solo las emite el contador. La factura que anulan tiene que ser una factura C emitida del mismo cliente, y entre
  todas las notas (las rechazadas no cuentan) no pueden superar su importe; se controla con la factura bloqueada. La nota por una
  devolución reserva primero lo devuelto: un doble clic o dos pestañas no la emiten dos veces.
- Se agregaron índices (`movimientos` por factura y por simulación, `comprobantes` por factura asociada) y la clave foránea de la nota a su factura.

## Devoluciones

- La importación ya trae lo devuelto (`movimientos.devuelto`). Un cobro devuelto del todo no se factura; uno devuelto en parte
  se factura por la diferencia (ver Cierre diario).
- Si el cobro **ya estaba facturado** (factura emitida por el cierre) y después se devuelve, la app **propone** una nota de
  crédito C por lo devuelto que todavía no cubre ninguna nota (`lib/mercadopago/devoluciones.ts`):
  - Aparece en **Ver cobros → Devoluciones para revisar**, y el cierre diario lo avisa por mail al contador, una vez por cada
    importe devuelto (`devolucion_avisada`).
  - La **emite el contador** con el botón *Emitir nota de crédito*: nunca sale sola. Es una nota C asociada a la factura,
    con la fecha de hoy y por lo devuelto (en un cobro devuelto en partes, una nota por cada tramo). Entra a la cola de emisión
    normal. `movimientos.devolucion_acreditada` registra lo ya cubierto.
  - El botón respeta el **seguro general** de emisión real: apagado, no se puede emitir.
  - Si la factura del cobro era solo una simulación, solo se avisa ("con el cierre activo correspondería una nota de crédito").
- Un **contracargo** (`charged_back`) cuenta como devuelto por todo el cobro, aunque Mercado Pago no informe reintegro
  (`transaction_amount_refunded` en cero): se propone la nota igual, para que la decida el contador. Falta ver uno real.
- Las **notas de crédito hechas a mano** sobre esa factura (desde la ficha del cliente) se descuentan de lo que se propone:
  no se propone anular dos veces lo mismo. Si tiene varios cobros devueltos, se aplican del más viejo al más nuevo.
- Una nota de crédito de una devolución que **ARCA rechaza** no acredita nada: la devolución vuelve a *Devoluciones para
  revisar* (la nota guarda el cobro que acreditaba, `comprobantes.movimiento_id`) y el cierre diario avisa todos los días
  hasta que se rehaga. Si se quedó sin poder emitirse tras los reintentos, también avisa, pero no la reabre (todavía podría salir).
  No se rehace sola: la emite el contador.

## Factura por mail al comprador

- Opción por cliente (**Reglas de clasificación → Cierre diario → Mandar cada factura por mail al comprador**), apagada de entrada.
  Con ella, cada factura emitida por el cierre sale en PDF, con el envío que ya existía para las facturas manuales
  (`lib/facturacion/envio.ts`, reintentos y aviso de fallo incluidos).
- El mail es el que Mercado Pago informa del pagador (`movimientos.pagadorEmail`). **Es el mail de la cuenta de quien pagó:** puede
  no ser el del comprador real (p. ej. paga con la cuenta de un familiar). Por eso es opcional y la decide el contador con el cliente.
- Solo en facturas de **un cobro**: no sale en la factura global (aunque ese día haya un solo cobro), ni en las transferencias
  bancarias (no informan quién pagó), ni si el mail no es válido. Tampoco en simulación, porque no se emite nada.
- La nota de crédito por una devolución va al mismo mail al que se mandó la factura.
- Todo esto sigue detrás del seguro general: mientras la emisión real esté apagada no sale ninguna factura, ni mail.

## Retención de Ingresos Brutos como pista

- La RG 9/2022 de la Comisión Arbitral (leída completa) solo crea el sistema SIRCUPA: **no trae las exclusiones**. Esas las
  fija cada provincia. El listado de "operaciones exceptuadas" (pegado por Carlos, sin fuente oficial a la vista) dice en
  el inciso 15 que no se retiene en las transferencias, por cualquier medio salvo cheque, a cuentas donde figure como
  titular o cotitular el mismo ordenante, incluidas las que vienen de una CBU. Ese inciso figura como art. 7 inc. 15 de
  Chaco (ATP 2135/2022), Corrientes (DGR 256/2024, modificada por la 284/2025) y Misiones (DGR 31/2022). Leído directamente
  en el texto: solo AGIP 432/2026 (CABA, art. 8 inc. 11, desde el 1/1/2027).
- Por lo tanto, **con retención no es de una cuenta propia** (salvo error del agente, que el cliente puede reclamar). Pero
  **sin retención no prueba nada**: hay muchas otras exceptuadas (venta de inmuebles o bienes registrables, seguros,
  juzgados, devoluciones de impuestos, intereses de la propia cuenta, exterior, subsidios...), y además el cliente tiene que
  estar en el padrón de la provincia. Por eso la retención sigue siendo solo una pista y no cambia la clasificación.
- Los rendimientos de la cuenta (inciso 4: intereses devengados sobre el saldo de la propia cuenta) tampoco se retienen.

## Comprobado y por comprobar

- El permiso de un cliente deja ver sus transferencias (14/12/2026).
- Falta ver cómo llegan los rendimientos de la cuenta (hoy caen en "a confirmar"; no hay una muestra real para reconocerlos).
- Falta ver cómo llegan los cobros con QR, Point y link: ese cliente no tenía. Si salen como "Otro", ajustar
  `tipoDeCobro`.
- La búsqueda por fecha de modificación (la que trae devoluciones) funciona contra Mercado Pago (14/12/2026). Falta ver
  una devolución real.
