-- Lo recibido por CVU se había dado por "cuenta propia" con el documento del titular, que no es el del
-- remitente. Esas filas no tienen mail del pagador; vuelven a quedar a confirmar.
UPDATE "movimientos" SET "tipo" = 'cvu', "estado" = 'pendiente', "motivo" = NULL, "pagador_doc" = NULL
WHERE "motivo" = 'cuenta_propia' AND "pagador_email" IS NULL;
