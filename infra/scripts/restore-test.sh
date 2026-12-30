#!/usr/bin/env bash
# ============================================================================
# Verificación aislada de restauración — Consultorio Dental y Médico (Bolivia)
# Verifica checksum SHA-256, descifra un backup .dump.enc, lo restaura en la
# base temporal 'consultorio_restore_verify', comprueba tablas, extensión
# btree_gist, restricciones anti-solapamiento y triggers append-only, y elimina
# la base temporal limpiamente al finalizar.
# ============================================================================

set -euo pipefail
umask 077

usage() {
  echo "Uso: BACKUP_ENCRYPTION_KEY=... $0 <ruta/al/backup.dump.enc>" >&2
}

if [ $# -lt 1 ] || [ -z "${1:-}" ]; then
  usage
  exit 1
fi

BACKUP_FILE="$1"

if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "ERROR: La variable de entorno BACKUP_ENCRYPTION_KEY es obligatoria." >&2
  exit 1
fi

if [ ! -f "$BACKUP_FILE" ]; then
  echo "ERROR: Archivo de backup no encontrado: ${BACKUP_FILE}" >&2
  exit 1
fi

CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [ ! -f "$CHECKSUM_FILE" ]; then
  echo "ERROR: Archivo de checksum SHA-256 no encontrado: ${CHECKSUM_FILE}" >&2
  exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-consultorio}"
VERIFY_DB="${VERIFY_DB:-consultorio_restore_verify}"

# Validar identificador seguro para evitar inyección en DDL
if ! [[ "$VERIFY_DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
  echo "ERROR: VERIFY_DB inválido: '${VERIFY_DB}'." >&2
  exit 1
fi

for cmd in docker openssl sha256sum; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Comando requerido no encontrado en PATH: ${cmd}" >&2
    exit 1
  fi
done

psql_admin() {
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "$1"
}

psql_verify() {
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
    psql -U "$POSTGRES_USER" -d "$VERIFY_DB" -v ON_ERROR_STOP=1 -tAc "$1"
}

DB_CREATED=0
cleanup() {
  if [ "$DB_CREATED" -eq 1 ]; then
    echo "[restore-test] Limpiando base temporal '${VERIFY_DB}'..."
    psql_admin "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${VERIFY_DB}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
    psql_admin "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null 2>&1 || true
    DB_CREATED=0
  fi
}
trap cleanup EXIT

# 1. Verificar integridad SHA-256 del backup cifrado
echo "[restore-test] Verificando checksum SHA-256 de ${BACKUP_FILE}..."
BACKUP_DIR="$(dirname "$BACKUP_FILE")"
CHECKSUM_BASENAME="$(basename "$CHECKSUM_FILE")"
(
  cd "$BACKUP_DIR"
  sha256sum -c "$CHECKSUM_BASENAME"
)

# 2. Crear base temporal aislada
echo "[restore-test] Creando base de verificación aislada '${VERIFY_DB}'..."
psql_admin "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${VERIFY_DB}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
psql_admin "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null
psql_admin "CREATE DATABASE \"${VERIFY_DB}\";" >/dev/null
DB_CREATED=1

# 3. Descifrar en flujo y restaurar en la base temporal (sin escribir plano en disco)
echo "[restore-test] Descifrando y restaurando backup en '${VERIFY_DB}'..."
export BACKUP_ENCRYPTION_KEY
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass env:BACKUP_ENCRYPTION_KEY \
  -in "$BACKUP_FILE" \
  | docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
      pg_restore -U "$POSTGRES_USER" -d "$VERIFY_DB" --no-owner --no-acl --exit-on-error

# 4. Verificar tablas nucleares del monolito modular
echo "[restore-test] Verificando tablas principales del dominio..."
REQUIRED_TABLES=(
  users
  patients
  patient_medical_profiles
  appointments
  clinical_note_versions
  odontogram_versions
  odontogram_tooth_entries
  consultation_versions
  budgets
  payments
  audit_logs
)

for tbl in "${REQUIRED_TABLES[@]}"; do
  EXISTS="$(psql_verify "SELECT to_regclass('public.${tbl}') IS NOT NULL;")"
  if [ "$EXISTS" != "t" ]; then
    echo "ERROR: Tabla requerida ausente tras la restauración: public.${tbl}" >&2
    exit 1
  fi
done

# 5. Verificar extensión btree_gist
echo "[restore-test] Verificando extensión btree_gist..."
HAS_BTREE_GIST="$(psql_verify "SELECT count(*) FROM pg_extension WHERE extname = 'btree_gist';")"
if [ "${HAS_BTREE_GIST:-0}" -lt 1 ]; then
  echo "ERROR: La extensión 'btree_gist' no está presente en la base restaurada." >&2
  exit 1
fi

# 6. Verificar restricciones EXCLUDE USING gist (anti-solapamiento de agenda)
echo "[restore-test] Verificando restricciones anti-solapamiento de agenda..."
REQUIRED_CONSTRAINTS=(
  ex_appointments_no_overlap_professional
  ex_appointments_no_overlap_resource
)

for con in "${REQUIRED_CONSTRAINTS[@]}"; do
  CON_COUNT="$(psql_verify "SELECT count(*) FROM pg_constraint WHERE conname = '${con}';")"
  if [ "${CON_COUNT:-0}" -lt 1 ]; then
    echo "ERROR: Restricción PostgreSQL ausente tras la restauración: ${con}" >&2
    exit 1
  fi
done

# 7. Verificar triggers de inmutabilidad append-only
echo "[restore-test] Verificando triggers de inmutabilidad (append-only)..."
REQUIRED_TRIGGERS=(
  trg_immutable_audit_logs
  trg_immutable_patient_medical_profiles
  trg_immutable_clinical_note_versions
  trg_immutable_odontogram_versions
  trg_immutable_odontogram_tooth_entries
  trg_immutable_consultation_versions
)

for trg in "${REQUIRED_TRIGGERS[@]}"; do
  TRG_COUNT="$(psql_verify "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname = '${trg}';")"
  if [ "${TRG_COUNT:-0}" -lt 1 ]; then
    echo "ERROR: Trigger append-only ausente tras la restauración: ${trg}" >&2
    exit 1
  fi
done

TABLE_TOTAL="$(psql_verify "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
echo "[restore-test] Verificación EXITOSA: ${TABLE_TOTAL} tablas públicas, btree_gist, 2 restricciones anti-solapamiento y 6 triggers append-only confirmados."

# 8. Eliminar explícitamente la base temporal y confirmar limpieza
cleanup
echo "[restore-test] Base temporal '${VERIFY_DB}' eliminada limpiamente."
