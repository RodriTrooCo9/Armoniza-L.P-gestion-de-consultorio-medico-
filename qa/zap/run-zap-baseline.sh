#!/usr/bin/env bash
set -euo pipefail

# Verificación automatizada de seguridad pasiva (Baseline + OpenAPI) con OWASP ZAP en Docker.
# Ejecutar únicamente contra entornos locales o de staging con datos 100% ficticios.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RULES_FILE="${SCRIPT_DIR}/rules.tsv"
REPORT_DIR="${ZAP_REPORT_DIR:-${SCRIPT_DIR}/reports}"

ZAP_IMAGE="${ZAP_IMAGE:-ghcr.io/zaproxy/zaproxy:stable}"
ZAP_TARGET_URL="${ZAP_TARGET_URL:-http://proxy:80}"
ZAP_OPENAPI_URL="${ZAP_OPENAPI_URL:-${ZAP_TARGET_URL%/}/api/v1/docs-json}"
ZAP_DOCKER_NETWORK="${ZAP_DOCKER_NETWORK:-consultorio_net}"
ZAP_ALLOW_EXTERNAL_STAGING="${ZAP_ALLOW_EXTERNAL_STAGING:-false}"

if [[ ! -f "${RULES_FILE}" ]]; then
  echo "[ERROR] No se encontró el archivo de reglas ZAP: ${RULES_FILE}" >&2
  exit 1
fi

# Guardia de seguridad: restringir ejecución a destinos locales/Docker salvo autorización explícita de staging.
is_local_target() {
  local url="$1"
  [[ "${url}" =~ ^https?://(proxy|localhost|127\.0\.0\.1|host\.docker\.internal)(:[0-9]+)?(/.*)?$ ]]
}

if ! is_local_target "${ZAP_TARGET_URL}" && [[ "${ZAP_ALLOW_EXTERNAL_STAGING}" != "true" ]]; then
  echo "[ERROR] Destino '${ZAP_TARGET_URL}' no es local/staging autorizado." >&2
  echo "        Usa un entorno de pruebas ficticio o exporta ZAP_ALLOW_EXTERNAL_STAGING=true." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker es requerido para ejecutar ${ZAP_IMAGE}." >&2
  exit 1
fi

mkdir -p "${REPORT_DIR}"

DOCKER_NET_ARGS=()
if [[ -n "${ZAP_DOCKER_NETWORK}" ]]; then
  if docker network inspect "${ZAP_DOCKER_NETWORK}" >/dev/null 2>&1; then
    DOCKER_NET_ARGS=(--network "${ZAP_DOCKER_NETWORK}")
  else
    echo "[WARN] La red Docker '${ZAP_DOCKER_NETWORK}' no existe; se usará red por defecto." >&2
  fi
fi

# Códigos de salida de ZAP: 0 = sin alertas, 2 = solo advertencias (WARN), 1/3 = fallos (FAIL/error).
run_zap_check() {
  local label="$1"
  shift
  local status=0

  echo "=== [ZAP] Iniciando ${label} ==="
  set +e
  "$@"
  status=$?
  set -e

  if [[ "${status}" -eq 0 ]]; then
    echo "=== [ZAP] ${label}: OK (sin alertas críticas ni advertencias) ==="
    return 0
  elif [[ "${status}" -eq 2 ]]; then
    echo "=== [ZAP] ${label}: OK con advertencias (WARN). Revisar reporte en ${REPORT_DIR} ==="
    return 0
  else
    echo "=== [ZAP] ${label}: FALLO (código ${status}). Revisar reportes en ${REPORT_DIR} ===" >&2
    return "${status}"
  fi
}

# 1. Revisión pasiva Baseline sobre frontend + cabeceras del proxy Caddy (http://proxy:80)
run_zap_check "Baseline Web y Cabeceras (${ZAP_TARGET_URL})" \
  docker run --rm \
    "${DOCKER_NET_ARGS[@]}" \
    -v "${SCRIPT_DIR}:/zap/wrk:rw" \
    -v "${REPORT_DIR}:/zap/reports:rw" \
    "${ZAP_IMAGE}" \
    zap-baseline.py \
      -t "${ZAP_TARGET_URL}" \
      -c rules.tsv \
      -r /zap/reports/zap-baseline-report.html \
      -J /zap/reports/zap-baseline-report.json \
      -w /zap/reports/zap-baseline-report.md \
      -I

# 2. Revisión pasiva OpenAPI sobre la especificación Swagger REST (/api/v1/docs-json)
run_zap_check "Verificación OpenAPI REST (${ZAP_OPENAPI_URL})" \
  docker run --rm \
    "${DOCKER_NET_ARGS[@]}" \
    -v "${SCRIPT_DIR}:/zap/wrk:rw" \
    -v "${REPORT_DIR}:/zap/reports:rw" \
    "${ZAP_IMAGE}" \
    zap-api-scan.py \
      -t "${ZAP_OPENAPI_URL}" \
      -f openapi \
      -S \
      -c rules.tsv \
      -r /zap/reports/zap-openapi-report.html \
      -J /zap/reports/zap-openapi-report.json \
      -w /zap/reports/zap-openapi-report.md \
      -I

echo "=== [ZAP] Reportes generados en: ${REPORT_DIR} ==="
