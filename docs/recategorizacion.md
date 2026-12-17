# Recategorización del monotributo: lo confirmado y lo abierto

_Investigado el 16/12/2026. Sirve de base para la ficha del cliente (`lib/categorias/ficha.ts`) y el tablero (`lib/categorias/tablero.ts`)._

Cada dato lleva su fuente. "Leído" significa que el texto se abrió y se leyó; lo que no pudo abrirse se dice en la sección de fuentes.
Las citas son paráfrasis; para el texto exacto, ir a la fuente.

## 1. Confirmado en textos oficiales

### Calendario y ventana de ingresos
- **Cuándo se recategoriza:** dos veces por año, en febrero y en agosto, **hasta el día 5** (RG 4309/2018, art. 20, con la redacción de la RG 5546/2024, vigente desde el 1/1/2025). Antes era hasta el 20 de enero y de julio. Si el día 5 es feriado o inhábil, pasa al siguiente día hábil.
- **Qué se evalúa:** los ingresos brutos y la energía eléctrica de los **12 meses anteriores a la finalización de cada semestre calendario**, más superficie y alquileres devengados (RG 4309, art. 19; Anexo de la Ley 24.977, art. 9). Entonces:
  - en febrero se mira **enero a diciembre** del año anterior;
  - en agosto se mira **julio a junio**.
  Es lo que ya usa `proximaRecategorizacion` en `lib/categorias/ficha.ts`.
- **Desde cuándo rige la categoría nueva:** a partir del segundo mes inmediato siguiente al último mes del semestre (Anexo, art. 9). Es decir, la cuota de la categoría nueva se paga desde febrero (cierre de diciembre) o desde agosto (cierre de junio).
- **Si no se recategoriza** cuando se debe, se ratifica la categoría declarada antes (RG 4309, art. 21, último párrafo), y ARCA puede recategorizar de oficio (art. 22).

### Quién queda exceptuado: "semestre calendario completo"
- La recategorización **solo procede si el contribuyente actuó como mínimo un semestre calendario completo** (Decreto 1/2010, art. 14, texto del Decreto 601/2018). La RG 4309, art. 21, exceptúa a quien inicia actividades "hasta que no haya transcurrido un semestre calendario completo".
- No es "menos de 6 meses desde el alta", como lo resume la prensa. Es haber estado en el régimen durante todo un semestre enero-junio o julio-diciembre.
- Ejemplos (alta en cualquier día del mes; ver el punto 2 sobre el mes de alta):

| Alta en | Primer semestre completo | Primera recategorización |
|---|---|---|
| enero | enero a junio | agosto del mismo año |
| febrero a junio | julio a diciembre | febrero del año siguiente |
| julio | julio a diciembre | febrero del año siguiente |
| agosto a diciembre | enero a junio siguiente | agosto del año siguiente |

### Anualización para quien lleva menos de 12 meses
Fuente principal: ARCA, Consultas frecuentes, **ID 139425** ("Si no transcurrieron 12 meses desde el inicio de actividad, ¿cómo debe realizarse el cálculo…"), publicada el 10/08/2023, que cita el art. 12 de la Ley 24.977 y el art. 15 del Decreto 1/2010. Leída en el navegador el 16/12/2026.
- Si no pasaron 12 meses desde el inicio, **se anualizan los parámetros**, pero solo si ya transcurrió al menos un semestre calendario completo. O sea, con entre 6 y 11 meses desde el inicio.
- **Fórmula:** se suman los ingresos de los meses transcurridos desde el inicio de actividad hasta el cierre del semestre por el que se recategoriza, se divide por la cantidad de esos meses y se multiplica por 12.
- **Mes de alta:** cuenta como mes entero. El ejemplo de ARCA es inicio en mayo, cierre en diciembre: **8 meses** (mayo a diciembre).
- Si al momento de la recategorización todavía no pasó un semestre completo, **se mantiene la categoría inicial** hasta la siguiente recategorización.
- Los textos legales concuerdan en lo esencial: Anexo, art. 12 (pasados 6 meses se anualizan ingresos, energía y alquileres) y Decreto, art. 15 (la anualización solo se hace si el período termina al cierre de un semestre calendario completo; si no coincide, rige la categoría inicial hasta la primera recategorización; si la proyección anual excluye al contribuyente, queda en la categoría K hasta la próxima recategorización, texto de los Decretos 601/2018 y 661/2024).
- **Categoría inicial:** según superficie y, si corresponde, el alquiler pactado; si no hay datos, "estimación razonable" (Anexo, art. 12, primer párrafo).

### Exclusión y recategorización de oficio
- La exclusión se mide con los ingresos de "los últimos 12 meses inmediatos anteriores a cada nuevo ingreso" (Anexo, art. 20, inciso a). Es un cálculo móvil, no solo en febrero y agosto.
- **De oficio** (RG 4309, art. 23, texto de la RG 5546/2024): si las compras, gastos, bienes o acreditaciones bancarias superan el tope de la categoría, la categoría nueva se determina sobre esa suma **más 20%** (servicios, obras y locaciones) o **más 30%** (venta de cosas muebles). Esto es la base del cruce "acreditado vs. facturado" de la Fase 4.
- La notificación llega al Domicilio Fiscal Electrónico dentro de los 10 días hábiles posteriores al plazo del art. 20 (art. 26, texto de la RG 5637/2025); descargo de 10 días (art. 25); apelación a los 15 días de la notificación (art. 28). La recategorización de oficio produce efectos por semestre desde los períodos devengados de agosto y febrero (art. 32).
- Quien fue recategorizado de oficio no puede modificar la nueva categoría hasta la siguiente recategorización semestral (art. 24).

## 2. Aclarado por Carlos (16/12/2026) y descartado

Dato dado por Carlos (criterio del estudio, no hallazgo de norma; ningún texto leído lo dice expresamente):
- **Alta a mitad de mes:** si en el alta se eligió el período de inicio de actividades en ese mes, ese mes cuenta completo, sin importar el día. Queda resuelto el antiguo punto sobre "mes de adhesión" (Anexo, art. 17) frente a "día de adhesión" (Decreto, art. 34).
- **Energía eléctrica y alquileres:** se prorratean (anualizan) igual que los ingresos, como manda el art. 12.

Descartado por ahora, para afinar más adelante: la vigencia exacta de la consulta ID 139425 (es de 2023 y anterior al Decreto 661/2024) y la vigencia del texto del Anexo (el leído llega a la Ley 27.743, B.O. 8/7/2024; falta confirmar si hay cambios posteriores, p. ej. Decreto 955/2024).

## 3. Puntos que siguen abiertos

1. **De dónde sale la fecha de alta en el monotributo.** Hoy el único dato es `clientes.inicioActividades` (manual, solo para el PDF de la factura) y no tiene por qué coincidir con el alta en el monotributo. Ver "Qué devuelve la constancia" abajo.
2. **Comparar con el portal de ARCA** (opcional): en febrero de 2027, con un cliente de menos de 12 meses, ARCA muestra su propio cálculo en el portal de recategorización; sirve para contrastarlo con el de la ficha antes del día 5.

### Qué devuelve la constancia (esquema público de ARCA, 16/12/2026)

Leído del WSDL público de `personaServiceA5` (`getPersona_v2`). Es la estructura posible; **los valores reales no se vieron todavía** porque el certificado está solo en Render (la computadora local no tiene `.env` ni `.secrets`).

- **datosGenerales:** nombre/razón social, tipoPersona, tipoClave, estadoClave, esSucesion, mesCierre, domicilioFiscal (dirección, localidad, provincia, código postal, tipo), dependencia (oficina), fechaContratoSocial y fechaFallecimiento (fechas completas, no aplican a una persona humana activa), y **caracterizacion** (descripción, `fechaSolicitud` y `periodo`).
- **datosMonotributo:**
  - `categoriaMonotributo`: descripción, idCategoria, idImpuesto, **`periodo`** (AAAAMM).
  - `actividadMonotributista` y `actividad`: descripción, idActividad, nomenclador, orden, **`periodo`**.
  - **`impuesto`**: descripción, idImpuesto, **estadoImpuesto**, **motivo**, **`periodo`**.
  - `componenteDeSociedad`: solo si integra una sociedad.
- **datosRegimenGeneral:** actividad, categoriaAutonomo, impuesto, regimen (si tiene).
- **Errores y metadata:** errorConstancia, errorMonotributo, errorRegimenGeneral; fecha y servidor.

Candidatos para la fecha de alta: el `periodo` del `impuesto` Monotributo (idImpuesto 20), el `periodo` de la actividad monotributista y el `fechaSolicitud`/`periodo` de la caracterización. No hay un campo que diga "fecha de inscripción" ni "alta en el monotributo" por su nombre. El `periodo` de la categoría es probablemente desde cuándo rige la categoría actual (cambia con cada recategorización), no el alta. Hay que mirar un caso real para saber cuál sirve.

**Pista de la app de escritorio de Carlos ("ARCA - Central de Inteligencia v2", Python, mismo servicio `getPersona_v2`)**, revisada sin ejecutarla el 16/12/2026. Lee los mismos campos y los interpreta así (interpretación de aquella app, **sin verificar con datos reales**):
- **Fecha Inicio Actividades** = `periodo` de la actividad (la muestra como "desde MM/AAAA"; sin actividad dice "SIN ACTIVIDAD").
- **Alta Histórica** (`alta_monotributo_hist`) = `periodo` del primer impuesto del monotributo (lo muestra como "alta MM/AAAA").
- **Vigencia Categoría** = `periodo` de `categoriaMonotributo`.
- También saca condición de IVA, empleador, regímenes y caracterizaciones, y convierte AAAAMM a MM/AAAA.
Coincide con los candidatos de arriba. La app tiene una vista solo para el contador, **Ver constancia de ARCA** en la ficha del cliente (`/clientes/[id]/constancia`), que muestra todo lo que devuelve ARCA y las fechas candidatas a alta. Falta confirmarlo con un cliente real: correr aquella app (que ya usa el certificado .p12) sobre un cliente cuya fecha de alta se conozca.

**Primer caso real (16/12/2026, Navajas, categoría A, servicios):** Carlos lo dio de alta en mayo de 2026 y la constancia devolvió `202605` en el período del impuesto Monotributo (idImpuesto 20, estado AC), en el de la actividad y en el de la categoría. **El período del impuesto coincide con el alta real.** Como los tres valen igual en un cliente que nunca se recategorizó, este caso no permite distinguir cuál de los tres es la fuente: el de la categoría debería cambiar cuando se recategorice, el del impuesto y el de la actividad no tendrían por qué. Conviene confirmarlo con un cliente de más antigüedad antes de depender de la categoría. El campo `motivo` del impuesto vino como "INSCRIPCIÓN NO TRAMITADA EN AGENCIA" (no es un error: describe cómo se hizo la inscripción). La constancia trae el domicilio con la Ñ como `&#209;` (la app todavía no lo decodifica).

**Caso de cálculo con ese cliente:** alta en mayo, así que el primer semestre completo es julio a diciembre y la primera recategorización es en febrero de 2027, con 8 meses (mayo a diciembre, mayo entero). Facturado hasta el 16/12: $14.934.240,55; anualizado = 14.934.240,55 ÷ 8 × 12 = **$22.401.360,83**, que cae en la categoría **C** (tope $24.670.494,31 de la escala vigente en la app) por ingresos, sin contar superficie, energía ni alquileres. Es un piso: diciembre está incompleto, y pasaría a D si lo facturado de mayo a diciembre superara unos $16,45 millones (unos $1,5 millones más). Cálculo hecho a mano, no por la app.

Lo que la app guarda hoy: nombre, domicilio, categoría y actividad. Descarta los `periodo` y el estado del impuesto, que son justamente lo que podría servir (también `estadoImpuesto`/`motivo`, útiles para detectar bajas o exclusiones).

## 4. Afirmaciones recibidas y su estado

| Afirmación | Estado |
|---|---|
| Plazo hasta el 5 de febrero y 5 de agosto (RG 5546/2024) | Confirmada en la norma |
| Ventana de 12 meses al cierre de cada semestre | Confirmada |
| "Menos de 6 meses" no recategoriza | **Imprecisa**: la norma dice semestre calendario completo |
| Fórmula total ÷ meses × 12, mes de alta entero | Confirmada en ARCA, consulta ID 139425 (2023; vigencia a afinar). No figura en la ley ni en el decreto |
| Anualización solo con entre 6 y 11 meses de actividad | Confirmada en la misma consulta |
| De oficio con +20% / +30%, notificación en 10 días hábiles, apelación en 15 | Confirmada (RG 4309, arts. 23, 26 y 28) |
| "El mes de alta cuenta entero sin importar el día" | Confirmada solo para el ejemplo de ARCA y confirmada por Carlos (alta en el período elegido = mes completo) |

## 5. Lo que hace la app (implementado el 16/12/2026)

- **Campo `clientes.alta_monotributo`** (mes AAAAMM, migración 0016). Se carga a mano en «Editar datos del cliente» (campo de mes) y se completa solo con «Completar datos desde ARCA» y al crear desde el padrón, **solo si está vacío** (nunca pisa una carga manual). El valor que propone el padrón es el período más antiguo del impuesto Monotributo.
- **Ficha** (`armarFicha`, `situacionDeAlta` en `lib/categorias/ficha.ts`):
  - sin alta cargada, o alta anterior al período evaluado: la regla de siempre (con un aviso si falta el alta);
  - alta con **6 a 11 meses** hasta el cierre del semestre (mes de alta entero): **anualiza**: ingresos desde el alta ÷ meses × 12. La energía y los alquileres cargados se multiplican por 12 ÷ meses (criterio de Carlos); la superficie no. Si la proyección supera la K, queda en la **K** hasta la próxima recategorización;
  - alta con **menos de 6 meses** (no completó un semestre calendario): **mantiene la categoría inicial**, no se calcula otra y no se la marca como excluida.
- **Tablero:** el semáforo usa lo mismo; "Quedaría excluido" ya no sale para quien no completó un semestre.
- Sigue aparte el pronóstico de "cuándo supera el tope" (ritmo de los últimos 3 meses), que no es la cuenta de ARCA.
- **Pendiente de contrastar:** si el período del impuesto es el alta también en un cliente más antiguo (la madre de Carlos), y qué calcula el portal de ARCA en febrero de 2027 para un caso como Navajas (mayo 2026: se espera categoría C).
- La Ñ y demás entidades (`&#209;`) de las respuestas de ARCA ahora se decodifican (`htmlEntities` en `lib/arca/xml.ts`).

## 6. Fuentes

Leídas el 16/12/2026:
- [ARCA, Consultas frecuentes, ID 139425](https://servicioscf.afip.gob.ar/publico/abc/ABCpaso2.aspx?id=139425) (anualización; cita art. 12 Ley 24.977 y art. 15 Dto. 1/10).
- [ARCA, recategorización (ayuda del monotributo)](https://arca.gob.ar/monotributo/ayuda/recategorizacion.asp): febrero y agosto, día 5, 12 meses; menos de 6 meses sin acción.
- [RG 4309/2018, texto en la biblioteca de ARCA](https://biblioteca.afip.gob.ar/search/query/norma.aspx?p=t:RAG|n:4309|o:3|a:2018|f:17/09/2018): se leyeron los artículos 1 a 53; el resto no.
- [Anexo de la Ley 24.977, texto actualizado](https://www.argentina.gob.ar/normativa/nacional/norma-51609/actualizacion) (arts. 9, 12, 13, 17 y 20).
- [Decreto 1/2010, texto actualizado en InfoLeg](https://servicios.infoleg.gob.ar/infolegInternet/anexos/160000-164999/162518/texact.htm) (arts. 14, 15, 34, 39 y 41).
- Prensa (secundaria): [BAE, 19/01/2026](https://www.baenegocios.com/economia/monotributo-2026-guia-rapida-para-la-primera-recategorizacion-del-ano-8616/).

No se pudieron leer: la [guía paso a paso en PDF](https://arca.gob.ar/guias/paso-a-paso/Recategorizacion-monotributo.pdf) (el texto extraído no trae nada sobre anualización), el artículo de Errepar (error 403), los artículos 54 a 104 de la RG 4309 y las leyes 26.565 y 27.430 en su texto original.
