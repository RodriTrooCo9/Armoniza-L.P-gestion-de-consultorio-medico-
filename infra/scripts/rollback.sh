#!/usr/bin/env bash
# ============================================================================
# Rollback de aplicación — Consultorio Dental y Médico (Bolivia)
# Revierte los contenedores 'backend' y 'frontend' a una etiqueta de imagen
# anterior (TARGET_TAG) sin modificar docker-compose.yml, verifica
# /api/v1/health y muestra el procedimiento de restauración de BD si aplica.
# ============================================================================

set -euo pipefail

usage() {
  echo "Uso: $0 <TARGET_TAG>" >&2
  echo "Variables opcionales: BACKEND_IMAGE, FRONTEND_IMAGE, HEALTH_URL, COMPOSE_FILE, HEALTH_TIMEOUT_SECONDS" >&2
}

TARGET_TAG="${1:-${TARGET_TAG:-}}"
if [ -z "$TARGET_TAG" ]; then
  echo "ERROR: Debes indicar TARGET_TAG (ej. commit SHA previo o etiqueta semver)." >&2
  usage
  exit 1
fi

if ! [[ "$TARGET_TAG" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo "ERROR: TARGET_TAG contiene caracteres no permitidos: '${TARGET_TAG}'." >&2
  exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io}"
IMAGE_NAMESPACE="${IMAGE_NAMESPACE:-consultorio}"
BACKEND_IMAGE="${BACKEND_IMAGE:-${IMAGE_REGISTRY}/${IMAGE_NAMESPACE}/consultorio-backend}"
FRONTEND_IMAGE="${FRONTEND_IMAGE:-${IMAGE_REGISTRY}/${IMAGE_NAMESPACE}/consultorio-frontend}"
HEALTH_URL="${HEALTH_URL:-http://localhost:8080/api/v1/health}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-90}"
HEALTH_INTERVAL_SECONDS="${HEALTH_INTERVAL_SECONDS:-3}"

if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: 'docker' no está disponible en PATH." >&2
  exit 1
fi

http_get() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 5 "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- --timeout=5 "$1"
  else
    echo "ERROR: Se requiere 'curl' o 'wget' para verificar ${HEALTH_URL}." >&2
    return 1
  fi
}

OVERRIDE_FILE="$(mktemp .compose.rollback.XXXXXX.yml)"
cleanup() {
  rm -f "$OVERRIDE_FILE"
}
trap cleanup EXIT

cat > "$OVERRIDE_FILE" <<YAML
services:
  backend:
    image: ${BACKEND_IMAGE}:${TARGET_TAG}
  frontend:
    image: ${FRONTEND_IMAGE}:${TARGET_TAG}
YAML

echo "[rollback] Revirtiendo backend y frontend a la etiqueta '${TARGET_TAG}'..."
echo "[rollback]   Backend : ${BACKEND_IMAGE}:${TARGET_TAG}"
echo "[rollback]   Frontend: ${FRONTEND_IMAGE}:${TARGET_TAG}"

# Intentar pull si la imagen no está en caché local
if ! docker image inspect "${BACKEND_IMAGE}:${TARGET_TAG}" >/dev/null 2>&1; then
  docker pull "${BACKEND_IMAGE}:${TARGET_TAG}"
fi
if ! docker image inspect "${FRONTEND_IMAGE}:${TARGET_TAG}" >/dev/null 2>&1; then
  docker pull "${FRONTEND_IMAGE}:${TARGET_TAG}"
fi

# Recrear servicios de aplicación sin alterar postgres ni proxy Caddy
docker compose -f "$COMPOSE_FILE" -f "$OVERRIDE_FILE" \
  up -d --no-build --force-recreate backend frontend

echo "[rollback] Esperando respuesta saludable en ${HEALTH_URL} (máx. ${HEALTH_TIMEOUT_SECONDS}s)..."
DEADLINE=$(( $(date +%s) + HEALTH_TIMEOUT_SECONDS ))
HEALTHY=0

while [ "$(date +%s)" -le "$DEADLINE" ]; do
  RESPONSE="$(http_get "$HEALTH_URL" 2>/dev/null || true)"
  if printf '%s' "$RESPONSE" | grep -q '"status":"ok"'; then
    HEALTHY=1
    echo "[rollback] Healthcheck OK: ${RESPONSE}"
    break
  fi
  sleep "$HEALTH_INTERVAL_SECONDS"
done

if [ "$HEALTHY" -ne 1 ]; then
  echo "ERROR: El backend no respondió 'status: ok' dentro de ${HEALTH_TIMEOUT_SECONDS}s." >&2
  echo "[rollback] Últimos logs del contenedor backend:" >&2
  docker compose -f "$COMPOSE_FILE" logs --tail=50 backend >&2 || true
  exit 1
fi

printf '%s\n' "$TARGET_TAG" > .deployed_tag
echo "[rollback] Rollback de aplicación completado exitosamente hacia '${TARGET_TAG}'."

cat <<'DB_ROLLBACK_INSTRUCTIONS'

==============================================================================
PROCEDIMIENTO SI TAMBIÉN REQUIERES ROLLBACK DE BASE DE DATOS (POSTGRESQL)
==============================================================================
Ejecuta los siguientes pasos únicamente si el despliegue fallido aplicó
migraciones o cambios de datos incompatibles con TARGET_TAG:

1. Validar el backup cifrado previo al despliegue antes de tocar producción:
   export BACKUP_ENCRYPTION_KEY='<clave-desde-gestor-de-secretos>'
   ./infra/scripts/restore-test.sh ./backups/postgres/<archivo>.dump.enc

2. Detener escrituras de la API (manteniendo PostgreSQL activo):
   docker compose stop backend

3. Descifrar y restaurar el backup verificado sobre la base activa:
   (cd ./backups/postgres && sha256sum -c <archivo>.dump.enc.sha256)
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
     -pass env:BACKUP_ENCRYPTION_KEY \
     -in ./backups/postgres/<archivo>.dump.enc \
     | docker compose exec -T postgres pg_restore \
         -U "${POSTGRES_USER:-consultorio}" \
         -d "${POSTGRES_DB:-consultorio_db}" \
         --clean --if-exists --no-owner --no-acl --exit-on-error

4. Reiniciar backend y validar salud e integridad:
   docker compose start backend
   curl -fsS http://localhost:8080/api/v1/health
==============================================================================
DB_ROLLBACK_INSTRUCTIONS
