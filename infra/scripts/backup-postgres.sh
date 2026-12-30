#!/usr/bin/env bash
# ============================================================================
# Backup cifrado de PostgreSQL — Consultorio Dental y Médico (Bolivia)
# Genera pg_dump formato custom (-Fc), cifra con AES-256-CBC + PBKDF2
# (200.000 iteraciones), escribe checksum SHA-256 y aplica política de retención.
# ============================================================================

set -euo pipefail
umask 077

# 1. Falla inmediata si falta la clave de cifrado (nunca hardcodear)
if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "ERROR: La variable de entorno BACKUP_ENCRYPTION_KEY es obligatoria y no está definida." >&2
  echo "Ejemplo de generación segura: openssl rand -base64 48" >&2
  exit 1
fi

# 2. Configuración parametrizable (alineada a docker-compose.yml y .env.example)
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-consultorio}"
POSTGRES_DB="${POSTGRES_DB:-consultorio_db}"
BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

if ! [[ "$BACKUP_RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$BACKUP_RETENTION_DAYS" -lt 1 ]; then
  echo "ERROR: BACKUP_RETENTION_DAYS debe ser un entero positivo (recibido: '${BACKUP_RETENTION_DAYS}')." >&2
  exit 1
fi

# 3. Verificar dependencias requeridas
for cmd in docker openssl sha256sum find; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Comando requerido no encontrado en PATH: ${cmd}" >&2
    exit 1
  fi
done

mkdir -p "$BACKUP_DIR"

TIMESTAMP_UTC="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_BASENAME="${POSTGRES_DB}_${TIMESTAMP_UTC}.dump.enc"
BACKUP_FILE="${BACKUP_DIR}/${BACKUP_BASENAME}"
TMP_FILE="${BACKUP_FILE}.tmp"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

echo "[backup] Iniciando volcado cifrado de '${POSTGRES_DB}' (${TIMESTAMP_UTC})..."

# 4. Dump directo de PostgreSQL -> cifrado AES-256-CBC con PBKDF2 (clave por env, nunca en argv)
export BACKUP_ENCRYPTION_KEY
docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -pass env:BACKUP_ENCRYPTION_KEY \
      -out "$TMP_FILE"

if [ ! -s "$TMP_FILE" ]; then
  echo "ERROR: El archivo de respaldo generado está vacío." >&2
  exit 1
fi

mv "$TMP_FILE" "$BACKUP_FILE"

# 5. Generar y validar checksum SHA-256
(
  cd "$BACKUP_DIR"
  sha256sum "$BACKUP_BASENAME" > "${BACKUP_BASENAME}.sha256"
  sha256sum -c "${BACKUP_BASENAME}.sha256" >/dev/null
)

# 6. Purgar backups anteriores a BACKUP_RETENTION_DAYS
PRUNED_COUNT="$(
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name '*.dump.enc' -o -name '*.dump.enc.sha256' \) \
    -mtime +"$BACKUP_RETENTION_DAYS" -print -delete | wc -l
)"

BACKUP_SIZE="$(du -h "$BACKUP_FILE" | cut -f1)"
echo "[backup] Backup cifrado creado exitosamente: ${BACKUP_FILE} (${BACKUP_SIZE})"
echo "[backup] Checksum SHA-256 verificado: ${CHECKSUM_FILE}"
echo "[backup] Retención aplicada (${BACKUP_RETENTION_DAYS} días): ${PRUNED_COUNT} archivo(s) antiguo(s) eliminado(s)."
