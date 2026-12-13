# Cargar una escala nueva del monotributo

ARCA actualiza topes y cuotas en **febrero y agosto**. La próxima es la de **febrero 2027**.

Las escalas están en `lib/categorias/escalas.ts`, con la fecha desde la que rige cada una. No se borran las anteriores: se agrega la nueva al final y la app la empieza a usar sola a partir de esa fecha, así que se puede cargar antes.

1. Abrí [la tabla oficial](https://www.arca.gob.ar/monotributo/categorias.asp) y comprobá el encabezado "Valores de aplicación desde el…".
2. En `escalas.ts`, copiá el último bloque de `ESCALAS`, pegalo debajo y cambiá `vigenteDesde` (AAAAMMDD) y los valores. El orden de las columnas está en el comentario del bloque.
3. En `tests/escalas.test.ts`, agregá los totales mensuales publicados para la escala nueva: así se detecta un número mal copiado en las cuotas. Los topes, superficie, energía y alquileres hay que revisarlos a mano.
4. Corré `npm test`, hacé commit y subilo.
