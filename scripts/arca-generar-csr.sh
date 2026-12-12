#!/usr/bin/env bash
# Genera la clave privada y el pedido de certificado (CSR) para ARCA.
# Uso: npm run arca:csr -- <homologacion|produccion> <CUIT> "<Nombre o razón social>" [alias]
# La clave queda en .secrets/ (excluida de git) y NUNCA debe salir de ahí.
set -euo pipefail

AMBIENTE="${1:-}"
CUIT="${2:-}"
NOMBRE="${3:-}"
ALIAS="${4:-estudio-monotributo-${AMBIENTE}}"

if [[ "$AMBIENTE" != "homologacion" && "$AMBIENTE" != "produccion" ]] || [[ ! "$CUIT" =~ ^[0-9]{11}$ ]] || [[ -z "$NOMBRE" ]]; then
  echo "Uso: npm run arca:csr -- <homologacion|produccion> <CUIT de 11 dígitos> \"<Nombre>\" [alias]" >&2
  exit 1
fi

mkdir -p .secrets
chmod 700 .secrets
KEY=".secrets/arca-${AMBIENTE}.key"
CSR=".secrets/arca-${AMBIENTE}.csr"

if [[ -f "$KEY" ]]; then
  echo "Ya existe $KEY: no la piso. Borrala a mano si querés generar otra." >&2
else
  openssl genrsa -out "$KEY" 2048 2>/dev/null
  chmod 600 "$KEY"
fi

openssl req -new -key "$KEY" \
  -subj "/C=AR/O=${NOMBRE}/CN=${ALIAS}/serialNumber=CUIT ${CUIT}" \
  -out "$CSR"

echo "Clave privada: $KEY (no compartir)"
echo "Pedido de certificado: $CSR"
echo "Alias: $ALIAS"
echo
cat "$CSR"
