# Estado del proyecto (para retomar en otra sesión)

_Actualizado: 22/12/2026._

## Documentos

- `investigacion-competencia.md`: competidores y qué tomar de ellos.
- `plan.md`: plan por fases y decisiones.
- `fase-0.md`: pruebas de concepto y resultados (ARCA homologación y Mercado Pago).
- `despliegue.md`: cómo se publicó (Supabase + Render) y cómo se carga el certificado.
- `recategorizacion.md`: reglas de recategorización y anualización confirmadas en la norma (16/12/2026), con lo que sigue abierto.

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

## Delegación del primer cliente real

El computador fiscal ya quedó asignado (13/12/2026). El cliente delega a Carlos como persona física y Carlos, desde su Administrador de Relaciones, elige al cliente como **Representado** y asigna el computador fiscal (pasos en `despliegue.md`, sección 6). No hace falta rehacer nada desde la cuenta del cliente.

ARCA confirmó que la autorización ya existe (al intentar cargarla de nuevo). La app puede seguir sin verla hasta que renueve su pase (dura 12 h); el mensaje de la verificación dice desde qué hora reintentar.

La delegación quedó en OK (confirmado por Carlos el 14/12/2026). El 14/12/2026 se emitieron desde la app la primera factura real y su nota de crédito, sin problemas.

## Pendiente de la Fase 1

- Envío de la factura por mail al comprador y domicilio del comprador sobre el límite de consumidor final: código hecho (`lib/facturacion/envio.ts`, migración `0003`), probado con envíos simulados. Falta publicarlo y probar un envío real de factura. El límite viene en $10.000.000 (RG 5700/2025) y se puede cambiar en Configuración; solo exige CUIT, CUIL o DNI.
- Capturas de pantalla en las instrucciones para el cliente (`/ayuda/delegacion`).
- Crear la rama `main` y apuntar Render a ella.

## Fase 2 (código completo)

- Tabla de topes versionada: `lib/categorias/escalas.ts` (agosto 2026) y procedimiento en `escalas.md`. Vive en el código, no en la base. Probada: `npm test` y `npm run typecheck` pasan.
- Ficha del cliente: % del tope, proyección, próxima recategorización y cuota estimada, con superficie, energía y alquileres cargados a mano (`lib/categorias/ficha.ts`, migración `0001`). Falta que Carlos confirme el período que se evalúa: en febrero, enero a diciembre; en agosto, julio a junio.
- Para verla en local con datos inventados: `npx tsx scripts/datos-de-prueba.ts` y `npm run dev`.
- Alertas al 75, 90 y 100% del tope por mail, al contador y al cliente (`lib/categorias/alertas.ts`, `lib/mail.ts`, migración `0002`). Se envían con Resend, una vez por día desde las 9, a través del cron. Resend quedó configurado el 14/12/2026 (subdominio verificado, DNS en Cloudflare) y llegó el mail de prueba.
- Tablero de cartera en la pantalla de inicio: semáforo, orden por riesgo o nombre y filtros (`lib/categorias/tablero.ts`).
- Resumen semanal de la cartera por mail al contador, los lunes (`lib/categorias/resumen.ts`).

Con esto la Fase 2 está completa. Sigue en el plan: publicar lo pendiente de la Fase 1 y después la Fase 3 (Mercado Pago).

## Fase 3 (en curso)

- Punto 1, conexión de Mercado Pago por cliente: código hecho (`lib/mercadopago/conexion.ts`, migración `0004`), probado
  con Mercado Pago simulado. Falta configurar la aplicación (`mercadopago.md`) y conectar una cuenta real.
- Antes del punto 2 (importar movimientos): comprobar con **Probar lectura** qué deja ver el permiso de un cliente.

## Facturación hecha por fuera (pedido del 14/12/2026)

- Con otro sistema por web services: la app la trae de ARCA una vez por día (`lib/facturacion/sincronizacion.ts`, migración
  `0005`). Probado con ARCA simulado.
- En Comprobantes en línea: ARCA no la deja consultar por web service. Entra con el CSV de Mis Comprobantes; la app marca a
  quién le falta (más de 35 días), salvo que el cliente esté marcado como "solo desde esta app".
- Lector probado con un archivo real (14/12/2026: 98 comprobantes, sin errores, totales iguales).
- Se suben los .zip tal como bajan de ARCA, de varios clientes juntos, desde el tablero o la ficha
  (`lib/facturacion/archivos-arca.ts`): el CUIT y la fecha salen del nombre.

## Fase 3, punto 2: importación de movimientos

- `lib/mercadopago/movimientos.ts`, tabla `movimientos` (migración `0006`), pantalla **Ver cobros** por cliente.
- Sin webhooks todavía: barrido por cron cada hora. Los webhooks quedan para sumar el tiempo real.
## Fase 3, punto 3: reglas por cliente

- `lib/mercadopago/reglas.ts`, tablas `reglas_cobros` y `remitentes_excluidos`, columna `movimientos.origen` (migración `0008`).
  Pantalla **Ver cobros → Reglas de clasificación**, solo para el contador. Detalle en `docs/mercadopago.md`.

## Fase 3, punto 4: bandeja del cliente

- `lib/mercadopago/bandeja.ts` y pantalla `/clientes/[id]/bandeja` ("Cobros por confirmar"), también para el usuario cliente.
## Fase 3, punto 5: cierre diario

- `lib/mercadopago/cierre.ts`, enganchado al cron (migración `0009`). Apagado de entrada; el contador lo activa por cliente.
  Detalle en `docs/mercadopago.md`.
## Fase 3, punto 6: simulación

- Modo "simulación" del cierre (migración `0010`, tabla `facturas_simuladas`) y seguro general de emisión real, apagado:
  hoy el cierre no puede emitir ninguna factura. Detalle en `docs/mercadopago.md`.
## Fase 3, punto 7: devoluciones

- `lib/mercadopago/devoluciones.ts` (migración `0011`): propone la nota de crédito de un cobro facturado y devuelto; la emite el
  contador. El seguro general vive ahora en `lib/mercadopago/seguro.ts`.
## Fase 3, punto 8: factura por mail al comprador

- Opción `enviar_factura` por cliente (migración `0012`): el cierre guarda el mail del pagador en la factura y el envío existente
  la manda. No en la factura global ni en transferencias bancarias. Con esto se cierra la Fase 3.
- Sigue: Fase 4 según `docs/plan.md`; antes de encender la emisión real, auditoría de código.

## Auditoría de código: bloque 1 (blindaje fiscal)

- Hallazgos H-01 a H-05 y H-07 del informe (`docs/auditoria-informe.md`) corregidos, con pruebas de concurrencia. Detalle en
  `docs/mercadopago.md`, sección "Seguridad de la emisión". Migración `0013` (tabla `bloqueos`, índices y clave foránea).
- No se agregaron restricciones `CHECK` en la base (importe positivo, acreditado menor o igual a devuelto): podrían romper la migración
  con datos importados o la importación de Mercado Pago; el control está en el código.
- Pendiente: bloque 2 (contraseña inicial en la URL, login sin límite de intentos, OAuth de Mercado Pago, cabeceras) y bloque 3
  (devoluciones rechazadas y contracargos, límites de memoria del zip, TLS, pruebas de autorización).

## Auditoría de código: bloque 2 (accesos, OAuth y cabeceras)

- **H-06, contraseñas:** la contraseña inicial ya no viaja en la dirección de la página: se muestra en la respuesta, una sola vez. Al crear
  un usuario o restablecerle la contraseña, tiene que cambiarla antes de usar la app (página **Mi cuenta**, `/cuenta`). El contador puede
  restablecer contraseñas y dar de baja o de alta usuarios (no al último contador ni a uno mismo); la baja y el restablecimiento cierran
  sus sesiones. Cambiar la propia contraseña cierra las otras sesiones. Mínimo 10 caracteres.
- **H-10, login:** 10 fallos en 15 minutos bloquean esa cuenta por 15 minutos, aunque la clave sea la correcta (`lib/limite.ts`, tabla
  `intentos_login`). Es **por email y no por IP**: detrás del proxy del hosting no hay una IP de cliente confiable. A cambio, quien insista puede
  dejar a una cuenta sin entrar por tandas; queda en la auditoría (`login.bloqueado`). Los inicios correctos también quedan auditados
  (`login.ok`). El cron borra sesiones vencidas e intentos viejos. "Reintentar cola" y emitir procesan solo la cola de ese cliente.
- **H-09, Mercado Pago:** el enlace de 7 días ahora solo lleva a un botón; recién ahí se deja un código en una cookie del navegador y se
  manda a autorizar con un `state` de 30 minutos. La vuelta solo conecta si la cookie coincide. Una cuenta ya conectada no se pisa
  (primero se desconecta); una caída sí se puede reconectar. Si Mercado Pago no informa el documento, el contador tiene que **confirmar que
  la cuenta es del cliente** (ficha del cliente) antes de pasar a activo, y el cierre real no emite mientras no esté confirmada.
- **H-14:** cabeceras de seguridad (`Referrer-Policy: no-referrer`, `nosniff`, `X-Frame-Options: DENY`, HSTS, `Permissions-Policy`); sin
  `Content-Security-Policy` por ahora (Next inserta scripts propios y pide nonces). El ambiente del certificado de ARCA se elige
  explícitamente (ya no hay valor por defecto). Con un certificado guardado y sin `APP_SECRET` no se vuelve a las variables de entorno.
  Si cambia `APP_SECRET`, las conexiones de Mercado Pago ilegibles no se marcan como caídas. El PDF de una nota de crédito se llama así.
- **Informe inexacto:** el informe dice que no se valida el largo de `APP_SECRET`; sí se valida (16 caracteres como mínimo, `derivar` en
  `lib/arca/certificado.ts`).
- **Sin tocar, decisión pendiente:** qué puede hacer el rol `colaborador` (hoy casi todo menos la configuración). El 16/12/2026
  Carlos decidió dejarlo para más adelante: no usar el rol `colaborador` hasta definirlo.
- Migración `0014`.

## Auditoría de código: bloque 3 (devoluciones, límites e infraestructura)

- **H-08, devoluciones:** una nota de crédito rechazada devuelve la devolución a pendiente y se avisa; las notas manuales se
  descuentan; los contracargos se tratan como devueltos por el total. Detalle en `docs/mercadopago.md` (Devoluciones). Migración
  `0015` (`comprobantes.movimiento_id`, `reabierta`).
- **H-11, archivos de ARCA:** el tope de 10 MB descomprimidos vale por cada .zip entero (antes, por cada CSV adentro: hasta 200 MB),
  y un .zip cortado o armado a mano da "dañado" en vez de un fallo interno. El historial se carga de a 500 filas por consulta.
- **H-12:** el TLS flojo que piden los servidores de ARCA (`SECLEVEL=1`) ahora es **solo para ARCA**; Mercado Pago usa el normal.
  Si la base falla al arrancar, el próximo pedido reintenta en vez de quedar roto hasta reiniciar el servicio.
- **H-13:** cambiar el CUIT o el punto de venta de un cliente vuelve su delegación a "pendiente" (hay que verificarla de nuevo);
  no se puede pasar a un CUIT que ya es de otro. `contarSinConfirmar` cuenta en la base. Los índices y la clave foránea de
  `asociado_id` ya estaban (bloque 1). El cron no arranca un paso si ya pasó el tiempo que le corresponde (cierre hasta los
  80 s, cola hasta los 95 s…): lo saltado corre en la vuelta siguiente y la respuesta lo lista en `omitidos`.
- **H-15:** la ventana de 12 meses se calcula sobre el calendario argentino y con la fecha que se le pasa (antes, con el reloj y
  el huso del servidor, ignorando la fecha de las alertas). La prueba de alertas ya no depende del día en que se corre.
- **No se hizo, a propósito:** los `CHECK` de base (importes y `devolucion_acreditada <= devuelto`; riesgo con datos importados);
  el `LIMIT` de `movimientosDe` (se usa para los totales por mes y los falsearía); que las pruebas no necesiten `openssl` (es del
  entorno Windows del auditor, en Render sobra); pruebas de rutas HTTP y de las acciones de Next (piden montar el servidor).

## Auditoría de código: estado final

- Los 16 hallazgos del informe (`docs/auditoria-informe.md`) están revisados: H-01 a H-15 corregidos en los bloques 1 a 3
  (H-14 con un dato inexacto del informe, ver arriba); H-09 y H-10 con las decisiones anotadas en el bloque 2.
- **H-16 (informativo), sin cambios de código:** el plazo de fechado de productos y el cruce de mes ya estaban analizados en
  `docs/mercadopago.md` (si ARCA lo rechazara, la factura queda "rechazada" y el cierre avisa). Los datos personales de los
  pagadores (documento, nombre, mail) se guardan porque la bandeja, las reglas y el envío de la factura los necesitan: queda
  pendiente la parte legal ya anotada en `docs/plan.md` (registro de la base, política de privacidad, autorización firmada).
- **Sigue sin probarse:** las rutas HTTP y las acciones de Next (autorización por rol en pantalla), que piden montar el servidor.
  Y nada de esto corrió todavía en Render: las migraciones 0010 a 0015 se aplican solas en el primer arranque.

## Puesta en producción de la auditoría y pruebas manuales (16/12/2026)

- Render publicó `11c500c` (Live): arranque limpio, sin errores en 24 horas y cabeceras de seguridad presentes. Las migraciones 0010 a 0015 se
  aplicaron sin errores visibles; no se miraron las tablas.
- Probado a mano por Carlos: Mi cuenta, cambio de contraseña y bloqueo de login (mensaje "Demasiados intentos fallidos"), alta, restablecimiento
  y baja de usuarios, y el rechazo de una conexión de Mercado Pago con una cuenta que no es la del cliente.
- **Sin probar:** conexión de Mercado Pago con la cuenta correcta (cookie atada al navegador) y confirmación de cuenta. El botón de confirmar solo
  aparece si Mercado Pago no informa el documento. El cliente piloto (Navajas) quedó **sin Mercado Pago conectado** tras la prueba; hay que
  pedirle que abra el enlace de la tarjeta en su ficha. Tampoco se probó en pantalla lo que ve un usuario con rol `cliente`.
- **Decisiones:** el rol `colaborador` se pospone; la app Android/iOS queda a largo plazo (primero web instalable); la autogestión abierta
  no está en el alcance.
- Estimación del MVP, dominio propio y demás en `docs/plan.md` (sección "Estimación del MVP" y tabla de decisiones).
- **Constancia de ARCA (16/12/2026, vista en Render):** vista solo para el contador, enlazada desde "Delegación en ARCA" de la ficha (`/clientes/[id]/constancia`). Consulta el padrón con el certificado de la app y muestra todo lo que trae (datos generales, categoría, actividades, impuestos con estado y período, régimen general) y las fechas que podrían ser el alta en el monotributo. No guarda nada; deja un registro en auditoría. Sirve para decidir de dónde sale la fecha de alta (ver `recategorizacion.md`).
- **Alta en el monotributo y anualización (16/12/2026, subido; despliegue sin verificar):** campo `alta_monotributo` (migración 0016), la ficha y el tablero anualizan a quien lleva de 6 a 11 meses, mantienen la categoría a quien no completó un semestre y prorratean energía y alquileres. Detalle en `recategorizacion.md`, sección 5. Falta probarlo con un cliente de más antigüedad.

## Mercado Pago reconectado y simulación en marcha (22/12/2026)

- Navajas volvió a conectar Mercado Pago con su cuenta y la tarjeta muestra **Conectado**: queda probado el camino correcto (lo que más
  arriba figura como "sin probar"). **Ver cobros** trajo los cobros.
- El cierre diario de Navajas quedó en **Simulación** desde el 22/12/2026; las dos semanas se cumplen alrededor del 5/1/2027. No se emite
  nada y la emisión real sigue apagada. Todavía no se miró ningún resultado de la simulación.
- Mientras corre: revisar **Cobros por confirmar** (solo se simula lo confirmado como venta) y, al final, comparar lo simulado con lo que
  Navajas haya facturado por fuera.

## Cambio de rumbo: acreditado vs. facturado (22/12/2026, sin desplegar)

- El cliente piloto no factura desde Mercado Pago: se deja de avanzar con la emisión desde los cobros (ver `plan.md`, "Cambio de
  rumbo"). Lo anotado arriba sobre la simulación de dos semanas ya no es un pendiente; conviene dejar su cierre en **Apagado**.
- Programado el cruce por mes (`/clientes/[id]/cruce`, `mercadopago.md`), la importación del último año y la línea en el resumen
  semanal. Migración `0017`. Visto en local con datos inventados; **sin probar con datos reales**.
- De paso: la búsqueda de pagos ahora avanza por lo que Mercado Pago devuelve, para no saltear cobros si las páginas vienen más
  chicas que lo pedido.

## Prueba de Arcanum (17 al 22/12/2026)

- Los web services de ARCA solo ven lo emitido por un punto de venta de web services; Mis Comprobantes no tiene web service.
- Arcanum con Fisherboy, en local, entró al portal y exportó comprobantes. No se confirmó que incluyera lo de Comprobantes en línea y su
  CSV no sirve para el importador de la app. **Queda en pausa:** los archivos se siguen bajando a mano desde ARCA.
- El 22/12 se borraron los contenedores y volúmenes (incluida la base con la clave fiscal). Quedan las imágenes y las carpetas
  `../arcanum-prueba` y `../fisherboy-prueba`. Falta cambiar esa clave fiscal en ARCA.

## Cómo correr en local

```bash
npm install
npm test
npm run dev   # sin DATABASE_URL usa PostgreSQL embebido en .data/
```

Variables en `.env` (ver `.env.example`). Para desarrollo hace falta `APP_SECRET` (cualquier texto de 16+ caracteres).
