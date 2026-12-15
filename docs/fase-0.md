# Fase 0 — Pruebas de concepto

Objetivo: comprobar, antes de construir la app, que (1) podemos emitir facturas en ARCA con tu certificado y (2) la API de Mercado Pago nos deja distinguir las ventas de lo que no es venta.

## Decisiones tomadas

- **CUIT representante:** el de Carlos. Los clientes delegan la facturación a ese CUIT.
- **Importe a facturar:** bruto (lo que pagó el comprador), sin descontar comisiones.
- **Stack:** TypeScript.

## Lo que ya está hecho (en el repositorio)

| Archivo | Qué hace |
|---|---|
| `lib/arca/wsaa.ts` | Firma el pedido de acceso y obtiene el ticket de ARCA (lo guarda 12 h) |
| `lib/arca/wsfe.ts` | Facturación: estado, puntos de venta, último número, emitir (también en lote), consultar |
| `lib/arca/padron.ts` | Constancia de inscripción de cualquier CUIT (categoría, actividad, domicilio) |
| `lib/mercadopago/client.ts` | Pagos de la cuenta y reportes de movimientos |
| `scripts/` | Los scripts de prueba de abajo |
| `tests/` | Pruebas automáticas de la firma y del armado de la factura (`npm test`) |

## Pasos

### A. Red de la sesión (una vez)

Esta sesión en la nube necesita poder conectarse a los servidores de ARCA y a la API de Mercado Pago. Se aprueba desde el aviso que aparece en la app.

### B. ARCA — homologación (pruebas, sin validez fiscal)

1. **Claude** genera la clave privada y el pedido de certificado (CSR) con tu CUIT y nombre:
   `npm run arca:csr -- homologacion <CUIT> "<Nombre>"`
   La clave queda solo en la sesión, en `.secrets/`, que nunca se sube al repositorio.
2. **Vos**, en el sitio de ARCA con tu clave fiscal:
   1. Si no lo tenés, adherí el servicio **"WSASS - Autogestión Certificados Homologación"** desde el Administrador de Relaciones de Clave Fiscal (Adherir servicio → ARCA → Servicios interactivos).
   2. Entrá a WSASS → **Nuevo certificado**: poné el alias que te pase Claude y pegá el CSR. Te devuelve el certificado: copialo y pasáselo a Claude (es público, no es secreto).
   3. En WSASS → **Crear autorización a servicio**: elegí el alias, tu CUIT como representado y el servicio **wsfe**. Repetí con **ws_sr_constancia_inscripcion**.
3. **Claude** guarda el certificado en `.secrets/arca-homologacion.crt` y corre:
   - `npm run arca:probar` → estado, ticket, puntos de venta, último número.
   - `npm run arca:probar -- --emitir` → emite una Factura C de prueba de $100 y la consulta.
   - `npm run arca:padron -- <CUIT>` → constancia de inscripción.

### C. Mercado Pago — tu propia cuenta

1. **Vos**: en [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app) → **Crear aplicación** (nombre, por ejemplo "Estudio – Monotributo"). Después, en **Credenciales de producción**, está el **Access Token**.
2. **Vos**: cargás el Access Token en el formulario seguro que abre Claude. **No lo pegues en el chat.** Claude nunca ve su valor: el proxy de la sesión lo agrega a cada pedido a Mercado Pago.
3. **Claude** corre:
   - `npm run mp:explorar -- --dias 60` → agrupa tus movimientos por tipo (QR, Point, link, transferencia, etc.) y guarda la respuesta completa para analizarla.
   - `npm run mp:reporte -- crear` y después `listar` y `bajar` → prueba el reporte de dinero en cuenta, por si hay movimientos que no aparecen como pagos.
4. Juntos revisamos el resultado: ¿se distinguen las transferencias propias? ¿Aparecen las transferencias desde bancos a la CVU? ¿Qué datos del pagador vienen?

**Lo que buscamos confirmar:** que cada tipo de ingreso se puede identificar y que el importe bruto, las comisiones y el neto vienen separados.

### D. Cliente de prueba (al inicio de la Fase 1)

La prueba con un cliente real se hace en **producción**, y ahí la clave privada ya tiene que vivir en un lugar seguro y permanente (la bóveda de secretos del hosting), no en esta sesión temporal. Por eso queda para el arranque de la Fase 1:

1. Generar el certificado de producción (mismo procedimiento, en "Administración de Certificados Digitales").
2. El cliente delega **Facturación Electrónica** a tu CUIT desde el Administrador de Relaciones y crea un punto de venta "RECE para aplicativo y web services".
3. `npm run arca:probar -- --cuit <CUIT del cliente>` → verifica la delegación sin emitir nada.
4. El cliente conecta su Mercado Pago a la app (OAuth) y corremos la misma exploración sobre su cuenta.

## Resultado esperado de la fase

Un apartado al final de este documento con lo que funcionó, lo que no y los ajustes al plan.

## Resultados

### Mercado Pago — cuenta propia (12/12/2026, últimos 60 días, 160 movimientos)

La búsqueda de pagos (`/v1/payments/search`) devuelve **todos** los movimientos, entrantes y salientes, incluidas las transferencias. Tipos encontrados:

| Tipo (`operation_type` · medio · canal) | Qué es | ¿Venta? |
|---|---|---|
| `money_transfer` · account_money · PSP_TRANSFER/INTRA_PSP, cobrador = la cuenta | Transferencia recibida desde otra cuenta de Mercado Pago | **Dudoso**: va a la bandeja |
| `account_fund` · bank_transfer · cvu · INTER_PSP | Transferencia recibida desde un banco u otra billetera a la CVU | **Dudoso**. Mercado Pago pone a la propia cuenta como "pagador"; el remitente real está en `payer.identification` (tipo y número de CUIT/DNI) |
| `partition_transfer` · cobrador = pagador = la cuenta | Movimiento interno entre "reservas" o dinero invertido | **No** (excluir siempre) |
| `regular_payment` / `recurring_payment` con cobrador ≠ la cuenta | Pagos y suscripciones que hizo la cuenta | **No** (son salientes) |

Conclusiones:
- **Entrante vs. saliente:** se determina comparando `collector_id` con el id de la cuenta. `payer.id` puede venir como texto.
- **Transferencias propias desde el banco:** se detectan porque el CUIT del remitente (`payer.identification.number`) es el CUIT del propio cliente. En esta cuenta, las 25 transferencias bancarias vienen de un mismo CUIT. → Regla por defecto: "remitente = CUIT del cliente ⇒ no venta".
- **Importes:** vienen separados el bruto (`transaction_amount`), el neto y las comisiones (`fee_details`).
- **Pendiente:** esta cuenta no tiene cobros con QR, Point ni link de pago entrantes. Hay que verlos en la cuenta de un cliente que venda (Fase 1, con OAuth).

> **Corrección (14/12/2026):** en lo recibido por CVU, `payer.identification` es el titular de la cuenta y no el
> remitente. La regla "remitente = CUIT del cliente" no sirve para esas transferencias.

### ARCA — homologación (12/12/2026)

- **Certificado:** alias `camoytaxes`, CUIT 20398616708, vence el 11/12/2028. Las autorizaciones de servicio en WSASS deben hacerse **con el mismo alias del certificado** (si no, ARCA responde "Computador no autorizado a acceder al servicio").
- **Ticket de acceso (WSAA):** OK.
- **Facturación (WSFEv1):** OK. Se emitió la **Factura C 0001-00000001** de $100 a consumidor final: aprobada, CAE 86501159197087 (vence 22/12/2026). La consulta posterior devuelve los mismos datos.
- **Condiciones de IVA del receptor** para clase C: el listado incluye 1, 4, 5, 6, 7, 8, 9, 10, 13, 15 y 16.
- **Puntos de venta:** homologación no lista ninguno, pero acepta emitir en el 1. En producción cada cliente tiene que crear uno "RECE para aplicativo y web services".
- **Padrón (constancia de inscripción):** la autenticación funciona, pero en homologación el padrón solo tiene personas de prueba: un CUIT real responde "No existe persona con ese Id". Se valida en producción.

### Conclusión de la Fase 0

Los dos riesgos técnicos quedaron despejados: podemos emitir facturas C en ARCA con el certificado propio y Mercado Pago permite distinguir movimientos entrantes, salientes e internos, con bruto, comisiones y CUIT del remitente. Pendiente para el arranque de la Fase 1: certificado de producción, delegación de un cliente real, padrón en producción y cobros con QR/Point en la cuenta de un cliente.
