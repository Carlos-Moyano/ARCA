# Investigación de competencia — app de monotributo

_Relevamiento del 12/12/2026. Fuentes: resultados de búsqueda sobre sitios, centros de ayuda y notas de prensa de cada producto (la lectura directa de los sitios estaba bloqueada por la red de la sesión). Casi todo son afirmaciones de los propios proveedores, sin verificación independiente; los precios cambian seguido._

## 1. Mapa del mercado

Hay dos tipos de competidor:

**A. Apps para el monotributista** (el cliente final usa la app):

| Producto | Propuesta central |
|---|---|
| **Facturitas** | Facturar en ARCA por WhatsApp (texto o audio) + facturación automática de cobros |
| **Tramitito** | Bot de WhatsApp que factura en ~10 s + aviso de tope + plan para contadores |
| **YoFacturo** | Facturador online con la integración de Mercado Pago más configurable + API para desarrolladores |
| **Facturante** | Facturador con integración de Mercado Pago (QR, Point, botones, checkout) |
| **Tributo Simple** | Plataforma contable: alta, facturación, recategorización, integraciones e-commerce |
| **declar.ar** | Facturador gratis sin límite de comprobantes + alertas de tope |
| **ARCA** (gratis) | Facturador, Monitor de Facturación, Recategorización simplificada |

**B. Plataformas para estudios contables** (el contador gestiona la cartera):

| Producto | Propuesta central |
|---|---|
| **Acont** | Gestión de monotributistas para estudios + **app para clientes con la marca del estudio** |
| **SOS Contador** | Contabilidad para estudios con módulo de monotributo (topes, alertas, recategorización) |
| **Tramitito Contadores** | Facturar por los clientes + alertas de tope de toda la cartera por WhatsApp |
| **items.** | Estudio contable automatizado (recategorización asistida, CCMA, DFE, resúmenes bancarios) |
| **Cuonti** | Software con IA para contadores: topes, alertas, calendario fiscal, sueldos |
| **Aconpy** | Panel de monotributo por cliente + importación automática de comprobantes con el CUIT |

## 2. Inventario de funciones por competidor

### Facturitas
- Factura C y nota de crédito C por WhatsApp, **escribiendo o mandando un audio**; la factura vuelve al mismo chat.
- Si ARCA está caído, **guarda el pedido y lo emite cuando vuelve**.
- **Facturación automática:** conectás Mercado Pago, Mercado Libre, Tienda Nube, Shopify (y según su ayuda también Ualá) y **cada cobro se factura solo** en ARCA; el comprobante se envía al comprador por mail o WhatsApp.
- **Carga masiva:** subís un Excel de ventas o un resumen y factura todo junto.
- No pide la clave fiscal.
- ~5.000 usuarios activos (2026).
- **Precios (centro de ayuda):** Bot de WhatsApp $14.999/mes ($12.499 anual); Bot + carga masiva + facturación automática $34.999/mes ($28.999 anual). Facturas ilimitadas, 14 días de prueba.

### Tramitito
- Factura por WhatsApp (API oficial de Meta) escribiendo, con audio o con un formulario en el chat; también como app instalable desde el navegador (PWA). Devuelve CAE + QR en ~10 s.
- Suma los últimos 12 meses y **avisa al 75%, 90% y 100% del tope** de la categoría.
- Cola de pendientes si ARCA está caído.
- **Facturas recurrentes automáticas** (cada mes) en planes pagos.
- Multi-CUIT: un plan suma un CUIT adicional (monotributo o RI).
- No guarda la clave fiscal: cada CUIT delega el web service una vez desde el Administrador de Relaciones.
- **Para contadores:** panel de cartera, facturar en nombre de cada cliente, facturación masiva, **digest por WhatsApp con el estado de tope de cada cliente**, recurrentes por cliente. El límite es por clientes en cartera, no por facturas.
- **Precios (contradictorios entre páginas):** /contadores dice $12.900 (hasta 15 clientes) y $19.900 (ilimitados); /precios dice Cartera $34.900 (10 clientes), Tramitito $59.900 (30), Tramitazo $99.900 (ilimitados). Nivel gratuito de hasta 5 facturas/mes.
- Lanzada en junio de 2026; 2.126 usuarios y 12.960 facturas (dato de prensa).

### YoFacturo
- **Facturación automática de transferencias de Mercado Pago**, además de Point y QR.
- **Reglas de exclusión:** deja afuera las transferencias entre tus propias cuentas, los importes debajo de un mínimo y los remitentes que indiques.
- **Modo manual:** las transferencias entrantes aparecen en una lista y marcás cuáles se facturan.
- **Vista previa antes de activar:** muestra qué se facturaría sin crear nada.
- Solo lee los ingresos de la cuenta.
- **API pública** para configurar y facturar transferencias, con vista previa.
- Add-on "Multi-Identidad Fiscal" (varios CUIT).
- Plan Emprendedor $20.000/mes.

### Facturante
- Integración con Mercado Pago: QR, botones de pago, Point y checkout; también facturación de transferencias.
- **Modo automático o manual**, elección del punto de venta, facturas o proformas, productos/servicios.
- **Notas de crédito automáticas** ante devoluciones.
- **Excluir ítems** del comprobante: costo de envío, intereses de Mercado Pago u otros ítems por descripción.
- Opción "excluir transferencias" (advierten que, si no, se facturan movimientos que hiciste vos mismo).
- Soporta **dos cuentas de Mercado Pago**.
- La primera importación tarda hasta 2 horas; si la integración entra en error hay que reactivarla a mano.

### Tributo Simple
- Alta en monotributo, facturación electrónica, automatización de la facturación mensual, comprobantes personalizados, agenda de clientes, envío por mail o WhatsApp, **recategorización semestral**.
- Integraciones con Mercado Libre, Tiendanube, Empretienda y Mercado Pago: se conecta por OAuth; **desde cada cobro acreditado revisás el monto y generás la factura** (es semiautomático, no factura solo).
- Plan "Asistente Contable" con contador; precio a consultar; 20% de descuento con débito automático.

### declar.ar
- Plan gratis sin límite de comprobantes; Plus $25.110/mes (hasta 5 usuarios).
- **Avisos por mail al 80%, 90% y 100% del tope**, incluso en el plan gratis.
- Facturación por audio.

### ARCA (herramientas oficiales gratuitas)
- **Facturador:** tiques y notas de crédito C desde el celular o la web; tope por comprobante.
- **Monitor de Facturación:** barra de progreso de lo facturado contra el tope y alertas.
- **Recategorización simplificada:** precarga la facturación anual; el contribuyente confirma o corrige (también desde ARCA Móvil).
- **Recategorización de oficio (sistema MOREO):** cruza lo acreditado en billeteras contra lo facturado. Hay 15 días hábiles para apelar desde la notificación, vía "Presentaciones Digitales".

### Acont (para estudios)
- Facturación en nombre de los clientes, **individual o en lotes desde Excel**; notifica al cliente con copia de la factura.
- **Alertas de riesgo de exclusión** y de otros problemas.
- **Recategorización automática o asistida** (según elija el estudio).
- **Deuda y generación de VEPs.**
- **App opcional para el monotributista con la marca del estudio**, incluida en el precio.
- Canales de comunicación con el cliente organizados y asistidos con IA.
- **Precio:** ~USD 1 + IVA pesificado por cliente/mes, se ajusta solo según la cantidad de clientes; 60 días de prueba.

### SOS Contador (para estudios)
- **Control automático de topes de facturación y también de compras**, con el consumo por categoría.
- **Alertas por mail de riesgo de exclusión**, con el CUIT y el nombre en el asunto.
- **Simulación de recategorización con un clic** para distintas categorías.
- **Consulta automatizada de deuda en CCMA.**
- Importa ventas y compras desde "Mis Comprobantes" de ARCA.
- Panel con alertas de vencimientos.

### items. (estudio automatizado)
- **Detecta qué clientes deben recategorizarse antes del plazo.**
- Vencimientos de ARCA, ARBA y AGIP controlados automáticamente.
- Control de cuotas y deuda en CCMA.
- **Procesamiento de resúmenes bancarios sin carga manual.**
- **Notificaciones del Domicilio Fiscal Electrónico (DFE).**

### Cuonti (para estudios)
- Facturación electrónica, control automático de topes, alertas de recategorización, dashboard con métricas y alertas, calendario fiscal con avisos automáticos; además sueldos y F.931.
- Plan gratis con lo esencial; planes pagos según cantidad de empresas y módulos.

### Aconpy (para estudios)
- Panel de monotributo: categoría, montos máximos y facturación actual por cliente.
- Gestión de tareas; importación automática de comprobantes con solo el CUIT del cliente.

## 3. Matriz de funciones

✅ = lo tiene · ◐ = parcial/semiautomático · — = no encontrado (puede existir y no estar documentado)

| Función | Facturitas | Tramitito | YoFacturo | Facturante | Trib. Simple | Acont | SOS | items. |
|---|---|---|---|---|---|---|---|---|
| Facturar por WhatsApp / audio | ✅ | ✅ | — | — | — | — | — | — |
| Cola si ARCA está caído | ✅ | ✅ | — | — | — | — | — | — |
| Facturación masiva (Excel) | ✅ | ✅ | — | — | — | ✅ | — | — |
| Facturas recurrentes | — | ✅ | — | — | ✅ | — | — | — |
| Facturar cobros de Mercado Pago automáticamente | ✅ | — | ✅ | ✅ | ◐ | — | — | — |
| Facturar transferencias de Mercado Pago | — | — | ✅ | ✅ | — | — | — | — |
| Reglas para excluir lo que no es venta | — | — | ✅ | ◐ | — | — | — | — |
| Vista previa antes de facturar automáticamente | — | — | ✅ | — | — | — | — | — |
| Nota de crédito automática por devolución | — | — | — | ✅ | — | — | — | — |
| Alertas de tope de facturación | — | ✅ | — | — | — | ✅ | ✅ | ✅ |
| Control de tope de compras | — | — | — | — | — | — | ✅ | — |
| Simulación de recategorización | — | — | — | — | ✅ | ✅ | ✅ | ✅ |
| Deuda CCMA / VEP | — | — | — | — | — | ✅ | ✅ | ✅ |
| Notificaciones del DFE | — | — | — | — | — | — | — | ✅ |
| Resúmenes bancarios | ◐ | — | — | — | — | — | — | ✅ |
| Panel de cartera para el contador | — | ✅ | ◐ | — | — | ✅ | ✅ | ✅ |
| App para el cliente con marca del estudio | — | — | — | — | — | ✅ | — | — |
| **Acreditado en billetera vs. facturado (cruce tipo MOREO)** | — | — | — | — | — | — | — | — |

## 4. Qué conviene tomar ("inspirarnos")

**Facturación**
1. **Cola cuando ARCA está caído**, con reintento automático (Facturitas, Tramitito). Imprescindible: ARCA se cae seguido.
2. **Facturar por WhatsApp con texto o audio** (Facturitas, Tramitito, declar.ar). Para la fase 2 o 3; la vía web alcanza para arrancar.
3. **Facturación masiva desde Excel** (Facturitas, Acont). Útil para el estudio cuando un cliente trae las ventas en planilla.
4. **Facturas recurrentes por cliente** (Tramitito). Clientes de servicios con abono mensual.
5. **Envío automático de la factura** al comprador por mail o WhatsApp.

**Mercado Pago**
6. **Reglas de exclusión** (YoFacturo): cuentas propias, monto mínimo, remitentes. Encaja con la "bandeja diaria" que planteamos.
7. **Excluir envío e intereses de Mercado Pago** del importe facturado (Facturante).
8. **Vista previa antes de activar lo automático** (YoFacturo): muestra qué se habría facturado en los últimos días sin emitir nada. Ideal para el alta de cada cliente.
9. **Modo manual / automático por cliente** (Facturante, YoFacturo): el contador decide el nivel de confianza.
10. **Nota de crédito automática** cuando hay un contracargo o devolución en Mercado Pago (Facturante).
11. **Soporte de más de una cuenta de Mercado Pago** por CUIT (Facturante).

**Control del monotributo**
12. **Alertas escalonadas del tope** (75/90/100 en Tramitito; 80/90/100 en declar.ar).
13. **Digest por WhatsApp al contador** con el estado de cada cliente (Tramitito).
14. **Control del tope de compras/gastos** además de ventas (SOS): también es causal de exclusión.
15. **Simulación de recategorización con un clic** y **lista de quién debe recategorizarse** antes del vencimiento (SOS, items., Acont).
16. **Deuda en CCMA y generación de VEP** (Acont, SOS, items.).
17. **Monitoreo de notificaciones del Domicilio Fiscal Electrónico** (items.).

**Relación estudio–cliente**
18. **App con la marca de tu estudio** (Acont): refuerza que el servicio es del estudio, no de un tercero. Coincide con tu objetivo de "mejorar mi servicio".

## 5. Dónde podemos mejorar lo que hay

1. **Cruce "acreditado vs. facturado" como lo hace ARCA.** No encontré ningún competidor que lo ofrezca, y es justo lo que ARCA usa desde 2026 para recategorizar de oficio y excluir (MOREO). La app puede mostrar por cliente y por mes: cuánto entró en Mercado Pago, cuánto se facturó y la brecha. Separar por tipo de cobro (QR/Point/tarjeta vs. transferencia), porque ARCA aclaró que consideró los cobros comerciales con QR o tarjeta.
2. **Kit de defensa ante una recategorización de oficio.** Detectar la notificación en el DFE, iniciar la **cuenta regresiva de 15 días hábiles para apelar** y armar el soporte con los movimientos que el cliente ya marcó como "no venta" en la bandeja diaria (transferencias propias, préstamos, reintegros). Ningún competidor une estas piezas.
3. **Proyección, no solo foto.** Los competidores avisan cuando ya estás al 75–90%. Nosotros podemos decir "a este ritmo, superás el tope en marzo", con la fecha de la próxima recategorización y **cuánto pasaría a pagar de cuota** si sube de categoría.
4. **Bandeja diaria que aprende.** Combinar el modo manual y las reglas de YoFacturo: cada vez que el cliente marca algo como "no venta", proponer una regla ("¿excluir siempre las transferencias de Juan Pérez?").
5. **El contador como aprobador.** Las apps B2C facturan solas; las de estudios no se conectan a Mercado Pago. Nuestro diferencial es unir las dos cosas: el cliente confirma su bandeja y el contador ve las excepciones, la brecha y los riesgos de toda la cartera.
6. **Conexión con tu flujo mensual.** Los datos de facturación del período pueden alimentar directamente la Liquidación Impositiva Mensual que ya armás para cada cliente.

## 6. Precios de referencia

Aunque la app es para uso interno, sirven para dimensionar cuánto vale el servicio si después lo cobrás como un extra:

| Producto | Precio |
|---|---|
| Facturitas | $14.999/mes (bot) · $34.999/mes (con facturación automática) |
| Tramitito contadores | $12.900–$19.900/mes o $34.900–$99.900/mes (páginas contradictorias) |
| YoFacturo | $20.000/mes (Emprendedor) |
| declar.ar | Gratis · Plus $25.110/mes |
| Acont | ~USD 1 + IVA por cliente/mes |
| Tributo Simple | A consultar |

## 7. Fuentes

- [Facturitas – sitio](https://www.facturitas.app/) · [facturación automática](https://www.facturitas.app/automatica) · [precios](https://help.facturitas.app/es/articles/13299396-precios-para-monotributistas)
- [iProUP – Facturitas y Mercado Pago](https://www.iproup.com/startups/69692-app-monotributistas-iaemitir-facturas-whatsapp-mercado-pago-tienda-nube-facturitas)
- [iProfesional – Facturitas por WhatsApp](https://www.iprofesional.com/impuestos/425395-arca-monotributo-la-herramienta-digital-que-permite-generar-facturas-por-whatsapp)
- [Tramitito – sitio](https://tramitito.app/) · [contadores](https://tramitito.app/contadores) · [precios](https://tramitito.app/precios) · [varios CUIT](https://tramitito.app/blog/software-facturacion-contador-varios-clientes)
- [Infonegocios – Tramitito](https://infonegocios.info/plus/tramitito-la-app-argentina-que-factura-en-arca-con-un-mensaje-de-chat-en-10-segundos-y-avisa-antes-de-que-te-pases-de-categoria)
- [YoFacturo – transferencias de Mercado Pago](https://yo-facturo.com/facturar-transferencias-mercado-pago/) · [Point y QR](https://yo-facturo.com/mercado-pago-point-y-qr/) · [API](https://yo-facturo.com/dev/referencia/transferencias-mercado-pago/index.md) · [multi-CUIT](https://yo-facturo.com/add-ons/multi-taxpayer/)
- [Facturante – facturación automática con Mercado Pago](https://facturante.ladesk.com/161561-Facturante---Mercado-Pago-C%C3%B3mo-facturar-de-forma-autom%C3%A1tica) · [transferencias](https://ayuda.facturante.com/777917-M%C3%A1s-control-para-tu-negocio-ahora-pod%C3%A9s-facturar-transferencias-de-Mercado-Pago) · [excluir envío](https://ayuda.facturante.com/371812-Facturante---Mercado-Pago-C%C3%B3mo-excluir-el-costo-de-env%C3%ADo-en-el-Comprobante) · [dos cuentas](https://ayuda.facturante.com/503137-C%C3%B3mo-facturar-desde-dos-cuentas-de-Mercado-Pago)
- [Tributo Simple – plataforma](https://tributosimple.com/argentina) · [integración Mercado Pago](https://tributosimple.com/automatiza-la-facturacion-de-mercado-pago-con-tributo-simple/)
- [declar.ar – sitio](https://declar.ar/) · [comparativa](https://declar.ar/blog/mejor-software-facturacion-monotributistas/)
- [Acont – precios](https://acont.com.ar/precios/) · [Contadores en Red – qué es Acont](https://contadoresenred.com/ia-aplicada-a-la-profesion-los-monotributistas-pueden-ser-clientes-muy-rentables-usando-la-tecnologia-adecuada-que-es-acont/)
- [SOS Contador – módulo monotributo](https://blogdelcontador.com.ar/news-46050-monotributo-en-sos-contador-control-recategorizacion-y-alertas-todo-integrado-en-una-sola-plataforma) · [ayuda](https://ayuda.sos-contador.com.ar/menu-monotributo/monotributo)
- [items.](https://www.items.com.ar/) · [Cuonti](https://www.cuonti.com/) · [Contadores en Red – Aconpy](https://contadoresenred.com/el-futuro-llego-a-los-estudios-contables-conoce-todos-los-bots-inteligentes-que-hoy-automatizan-aconpy/)
- [ARCA – Monitor de Facturación](https://servicioscf.afip.gob.ar/publico/sitio/contenido/novedad/ver.aspx?id=4588) · [Facturador](https://www.arca.gob.ar/facturador/caracteristicas-y-funciones/que-es.asp)
- [iProfesional – ARCA controla billeteras virtuales](https://www.iprofesional.com/impuestos/448925-monotributo-arca-controla-billeteras-virtuales-avanza-con-recategorizaciones-y-exclusiones) · [aclaración oficial](https://www.iprofesional.com/impuestos/449054-monotributo-y-billeteras-virtuales-la-aclaracion-de-arca-por-recategorizaciones)
- [Cronista – movimientos que ARCA cruza](https://www.cronista.com/economia-politica/monotributo-los-movimientos-en-tu-billetera-virtual-que-arca-cruza-para-recategorizarte-de-oficio/) · [cómo apelar](https://www.cronista.com/economia-politica/billeteras-virtuales-como-pueden-apelar-los-monotributistas-si-arca-los-excluyo)
