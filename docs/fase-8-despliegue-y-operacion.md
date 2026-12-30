# Fase 8: Despliegue, Seguridad Operativa, Pruebas y Runbook (Bolivia)

**Proyecto:** Sistema Web para Consultorio Dental y Médico (Bolivia)  
**Arquitectura:** Monolito modular en capas (`Controller → Service → Repository → PostgreSQL`), frontend Next.js + backend NestJS + PostgreSQL 16 + Caddy + Docker Compose.  
**Contexto operativo:** Moneda `BOB` (`DECIMAL(12,2)`), almacenamiento en `UTC` con presentación en `America/La_Paz`, datos de prueba 100% ficticios.

---

## 1. Checklist OWASP Top 10 (2021) y OWASP ASVS Verificado

Cada control está implementado y verificado en archivos reales del repositorio:

| Categoría OWASP Top 10 / ASVS | Control implementado en el sistema | Evidencia en el repositorio |
|---|---|---|
| **A01 Broken Access Control** (ASVS V4) | Denegar por defecto mediante cadena global `StaffAuthGuard → RolesGuard → PermissionsGuard`. Roles cerrados (`ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION`). `RECEPCION` no accede a datos clínicos ni odontograma (DTOs diferenciados). Separación observación (`ODONTOGRAM_READ`) vs modificación (`ODONTOGRAM_WRITE`) según ADR-002. | `backend/src/app.module.ts`, `backend/src/platform/auth/permissions.ts`, `backend/src/platform/auth/rbac.guards.ts`, `backend/src/platform/auth/rbac.decorators.ts`, `backend/test/rbac-http.spec.ts`, `docs/architecture/adr-002-rbac-granular-odontograma-avanzado.md` |
| **A02 Cryptographic Failures** (ASVS V2, V6) | Contraseñas hasheadas exclusivamente con **Argon2id** (`memoryCost: 19456`, `timeCost: 2`). Refresh tokens rotativos almacenados como digest **SHA-256** (nunca en texto plano). Validación estricta de `JWT_ACCESS_SECRET` (mínimo 32 bytes, rechaza placeholders). Respaldos cifrados con **AES-256-CBC + PBKDF2 (200.000 iteraciones)** y TLS automático en Caddy. | `backend/src/modules/auth-usuarios/auth.service.ts`, `infra/scripts/backup-postgres.sh`, `infra/caddy/Caddyfile` |
| **A03 Injection** (ASVS V5) | Consultas SQL parametrizadas mediante Prisma ORM. `ValidationPipe` global con `whitelist: true`, `forbidNonWhitelisted: true` y `transform: true`. Validación estricta de tipos MIME, firma binaria (*magic bytes*) y límite de 10 MB en adjuntos clínicos. Validación contra esquema de versión de plantilla en `consultas`. | `backend/src/main.ts`, `backend/src/modules/historia-clinica/storage.adapter.ts`, `backend/src/modules/consultas/*` |
| **A04 Insecure Design** (ASVS V1, V4) | Aislamiento modular en capas con prueba automatizada de fronteras (prohibido importar `Repository` de otro módulo o crear ciclos). Anti-solapamiento de citas en `Service` + `EXCLUDE USING gist` en PostgreSQL. Versionado clínico inmutable + triggers `prevent_immutable_mutation()`. | `backend/test/architecture-boundaries.spec.ts`, `backend/prisma/sql/0001_postgresql_invariants.sql`, `backend/src/modules/agenda/*` |
| **A05 Security Misconfiguration** (ASVS V14) | `helmet()` y CORS restrictivo (`CORS_ORIGIN`) en NestJS. Cabeceras de endurecimiento en Caddy (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, remoción de `-Server`). Imágenes Docker multi-stage ejecutadas como usuarios sin privilegios (`appuser`, `nextuser`). Sin secretos en el repositorio. | `backend/src/main.ts`, `infra/caddy/Caddyfile`, `backend/Dockerfile`, `frontend/Dockerfile`, `.env.example` |
| **A06 Vulnerable & Outdated Components** (ASVS V14) | Node.js 22 LTS, PostgreSQL 16 Alpine, Caddy 2.8 Alpine. Instalaciones reproducibles en CI con `npm ci --ignore-scripts`, acciones de GitHub versionadas explícitamente y auditoría periódica de dependencias (`npm audit`). | `.github/workflows/ci-cd.yml`, `backend/package-lock.json`, `frontend/package-lock.json` |
| **A07 Identification & Authentication Failures** (ASVS V2, V3) | Bloqueo temporal progresivo tras 5 intentos fallidos de login, rotación atómica de refresh tokens ante peticiones concurrentes, invalidación total de sesiones al cambiar contraseña o cerrar sesión, y verificación de cuenta activa (`isActive`). | `backend/src/modules/auth-usuarios/auth.service.ts`, `backend/test/auth-agenda.integration.spec.ts` |
| **A08 Software & Data Integrity Failures** (ASVS V10) | Pipeline CI/CD con `permissions: contents: read`, imágenes etiquetadas de forma inmutable por SHA de commit (`${{ github.sha }}`), verificación de integridad `.sha256` en backups y restauración aislada antes de aprobar backups. | `.github/workflows/ci-cd.yml`, `infra/scripts/backup-postgres.sh`, `infra/scripts/restore-test.sh` |
| **A09 Security Logging & Monitoring Failures** (ASVS V7) | Bitácora append-only (`audit_logs`) protegida por trigger PostgreSQL `trg_immutable_audit_logs` (prohibido `UPDATE`/`DELETE`). Registra autenticación, lecturas y escrituras clínicas, odontograma, consultas, adjuntos y caja sin persistir contraseñas ni tokens. | `backend/src/modules/auditoria/*`, `backend/prisma/sql/0001_postgresql_invariants.sql` |
| **A10 SSRF** (ASVS V12) | Ningún endpoint realiza solicitudes HTTP hacia URLs controladas por el usuario; los adjuntos clínicos se leen/escriben mediante `StorageAdapter` restringido a claves UUID validadas (`SAFE_STORAGE_KEY_REGEX`). | `backend/src/modules/historia-clinica/storage.adapter.ts` |

---

## 2. Despliegue en Producción (Caddy + HTTPS Automático en Bolivia)

### 2.1 Requisitos previos del servidor
- Servidor Linux (Ubuntu 22.04/24.04 LTS o Debian 12) con Docker Engine y Docker Compose v2.
- Puertos `80/TCP` y `443/TCP` abiertos hacia Internet para validación ACME (Let's Encrypt) y tráfico HTTPS; puerto `5432` **cerrado** al exterior (accesible solo en red interna Docker o loopback).
- Registro DNS `A` (y opcionalmente `AAAA`) apuntando al servidor para el dominio boliviano (ejemplo: `consultorio.tudominio.bo`).

### 2.2 Gestión segura de variables de entorno (`.env`)
Copiar `.env.example` a `.env` en el directorio de despliegue con permisos restringidos (`chmod 600 .env`) y reemplazar todos los valores de ejemplo:

```bash
cp .env.example .env
chmod 600 .env

# Generar secretos criptográficamente seguros (48 bytes aleatorios)
openssl rand -base64 48   # -> JWT_ACCESS_SECRET
openssl rand -base64 32   # -> POSTGRES_PASSWORD
openssl rand -base64 48   # -> BACKUP_ENCRYPTION_KEY (guardar en gestor de secretos externo)
```

Valores recomendados en producción (Bolivia):
- `NODE_ENV=production`
- `TZ=UTC` en contenedores `postgres` y `backend` (la interfaz y reportes presentan horas en `America/La_Paz`).
- `CORS_ORIGIN=https://consultorio.tudominio.bo`
- `NEXT_PUBLIC_API_URL=https://consultorio.tudominio.bo/api/v1`
- `PROXY_HTTP_PORT=80` y `PROXY_HTTPS_PORT=443`
- **Nunca** subir `.env` ni `BACKUP_ENCRYPTION_KEY` al repositorio Git.

### 2.3 Habilitar HTTPS automático con Caddy
El archivo `infra/caddy/Caddyfile` del repositorio está congelado para entorno local (`:80`). En el servidor de producción se monta un archivo local no versionado (por ejemplo `/etc/consultorio/Caddyfile.prod`) mediante un compose override de producción sin alterar `docker-compose.yml`:

```caddyfile
consultorio.tudominio.bo {
	encode gzip zstd

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}

	@api path /api/*
	handle @api {
		reverse_proxy backend:3001
	}

	handle {
		reverse_proxy frontend:3000
	}
}
```

Caddy emitirá y renovará automáticamente el certificado TLS de Let's Encrypt, persistido en el volumen Docker `caddy_data`.

### 2.4 Inicialización de base de datos y administrador inicial
En el primer despliegue (o tras cambios de esquema aprobados):

```bash
# 1. Levantar PostgreSQL y esperar estado healthy
docker compose up -d postgres

# 2. Aplicar esquema Prisma e invariantes PostgreSQL (btree_gist y triggers append-only)
docker compose run --rm backend npx prisma db push
docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
  < backend/prisma/sql/0001_postgresql_invariants.sql

# 3. Aprovisionar cuenta ADMIN inicial (contraseña >= 15 caracteres, nunca en historial)
docker compose run --rm \
  -e INITIAL_ADMIN_EMAIL="admin@tudominio.bo" \
  -e INITIAL_ADMIN_NAME="Administrador del Consultorio" \
  -e INITIAL_ADMIN_PASSWORD="<clave-robusta-temporal>" \
  backend npm run auth:provision-admin

# 4. Levantar todos los servicios y verificar salud
docker compose up -d
curl -fsS https://consultorio.tudominio.bo/api/v1/health
# Respuesta esperada: {"status":"ok","database":"up","timestampUtc":"..."}
```

---

## 3. Ejecución Local de Todas las Suites de Pruebas

> **Regla invariante:** Todas las pruebas emplean exclusivamente **datos ficticios** (correos `@example.test`, nombres y CI sintéticos). Nunca usar datos reales de pacientes en entornos de desarrollo, CI o staging.

### 3.1 Backend — Unitarias, RBAC, Fronteras de Arquitectura y E2E en memoria (Jest)
```bash
cd backend
npm ci --ignore-scripts
npx prisma validate && npx prisma generate
npm run lint
npm run build
npx jest --testPathIgnorePatterns="integration\.spec\.ts$"
```
Incluye:
- `test/architecture-boundaries.spec.ts` (aislamiento modular y grafo acíclico).
- `test/rbac-http.spec.ts` y `src/platform/auth/rbac.spec.ts` (matriz RBAC y `RECEPCION` bloqueado).
- `test/full-clinic-flow.e2e.spec.ts` (flujo integral de clínica en memoria).
- Pruebas unitarias de `auth-usuarios`, `auditoria`, `pacientes`, `agenda`, `historia-clinica`, `odontologia`, `consultas` y `caja`.

### 3.2 Backend — Integración real con PostgreSQL 16 (Docker)
```bash
# 1. Levantar PostgreSQL 16 local (o contenedor dedicado de pruebas)
docker compose up -d postgres

# 2. Crear base temporal de pruebas, aplicar esquema Prisma e invariantes SQL
export TEST_DATABASE_URL="postgresql://consultorio:dev_only_change_me@127.0.0.1:5432/consultorio_test?schema=public"
docker compose exec -T postgres psql -U consultorio -d postgres -c "DROP DATABASE IF EXISTS consultorio_test;"
docker compose exec -T postgres psql -U consultorio -d postgres -c "CREATE DATABASE consultorio_test;"

cd backend
DATABASE_URL="$TEST_DATABASE_URL" npx prisma db push --skip-generate
docker compose exec -T postgres psql -U consultorio -d consultorio_test -v ON_ERROR_STOP=1 \
  < prisma/sql/0001_postgresql_invariants.sql

# 3. Ejecutar integración de sesiones, rotación concurrente y anti-solapamiento de agenda
npx jest test/auth-agenda.integration.spec.ts --runInBand
```

### 3.3 Frontend — Pruebas Unitarias y de Componentes (Jest + MSW)
```bash
cd frontend
npm ci --ignore-scripts
npm run lint
npm test
npm run build
```

### 3.4 Frontend — Pruebas E2E de Navegador (Playwright)
```bash
cd frontend
npx playwright install --with-deps chromium

# Solo pruebas UI locales (levanta Next.js automáticamente en http://localhost:3000)
npx playwright test e2e/clinic-flow.spec.ts --grep-invert @fullstack

# Flujo completo UI + @fullstack contra Docker Compose / Staging (datos ficticios)
PLAYWRIGHT_BASE_URL="http://localhost:8080" \
PLAYWRIGHT_SKIP_WEBSERVER=1 \
E2E_API_URL="http://localhost:8080/api/v1" \
E2E_ADMIN_EMAIL="admin.qa@consultorio.test" \
E2E_ADMIN_PASSWORD="<clave-admin-ficticia>" \
E2E_ODONTO_EMAIL="odontologo.qa@consultorio.test" \
E2E_ODONTO_PASSWORD="<clave-odonto-ficticia>" \
  npx playwright test e2e/clinic-flow.spec.ts
```

### 3.5 Rendimiento y Carga (k6)
Objetivos de aceptación (RNF-06): **p95 < 300 ms en lecturas**, **p95 < 500 ms en escrituras**, tasa de error **< 1%** con **50 usuarios virtuales concurrentes**.

```bash
docker run --rm --network host \
  -e BASE_URL="http://localhost:8080/api/v1" \
  -e K6_ADMIN_EMAIL="admin.qa@consultorio.test" \
  -e K6_ADMIN_PASSWORD="<clave-admin-ficticia>" \
  -e K6_ODONTO_EMAIL="odontologo.qa@consultorio.test" \
  -e K6_ODONTO_PASSWORD="<clave-odonto-ficticia>" \
  -v "$(pwd)/qa/k6:/scripts:ro" \
  grafana/k6:0.56.0 run /scripts/clinic-load.js
```

### 3.6 Seguridad Dinámica DAST (OWASP ZAP Baseline/API)
```bash
chmod +x qa/zap/run-zap-baseline.sh

# Contra Docker Compose local (usa por defecto ZAP_TARGET_URL=http://proxy:80 en red consultorio_net)
./qa/zap/run-zap-baseline.sh

# Contra entorno Staging externo (datos 100% ficticios)
ZAP_TARGET_URL="https://staging.consultorio.tudominio.bo" \
ZAP_OPENAPI_URL="https://staging.consultorio.tudominio.bo/api/v1/docs-json" \
ZAP_ALLOW_EXTERNAL_STAGING="true" \
  ./qa/zap/run-zap-baseline.sh
```

---

## 4. Pipeline CI/CD (GitHub Actions)

El workflow `.github/workflows/ci-cd.yml` ejecuta 6 etapas encadenadas con `permissions: contents: read` por defecto:

1. **Etapas 1–2 (`lint-and-unit`):** Valida `schema.prisma`, ejecuta `npm ci --ignore-scripts`, `lint`, `build` y pruebas unitarias/arquitectura/MSW en `backend` y `frontend`.
2. **Etapa 3 (`integration-postgres`):** Levanta servicio `postgres:16-alpine`, aplica `prisma db push` + `0001_postgresql_invariants.sql` y corre `test/auth-agenda.integration.spec.ts`.
3. **Etapa 4 (`docker-build`):** Valida `docker compose config -q`, sintaxis de `infra/scripts/*.sh` y construye imágenes Docker etiquetadas con `${{ github.sha }}` (publicándolas en GHCR en `push` a `main`).
4. **Etapa 5 (`staging-qa-security-perf`):** Compuerta de entorno `staging` (en `main` o `workflow_dispatch`) que ejecuta Playwright E2E, OWASP ZAP baseline y carga k6 con datos ficticios, subiendo los reportes como artefactos.
5. **Etapa 6 (`production-deploy`):** Protegida por rama `main` + aprobación manual en el entorno GitHub `production`. Ejecuta `infra/scripts/backup-postgres.sh` antes de desplegar las imágenes fijadas por SHA, valida `/api/v1/health` y dispara `infra/scripts/rollback.sh` automáticamente si el healthcheck falla.

### Secretos requeridos en GitHub Actions
- **Entorno `staging`:** `STAGING_BASE_URL`, `STAGING_API_URL`, `STAGING_ADMIN_EMAIL`, `STAGING_ADMIN_PASSWORD`, `STAGING_ODONTO_EMAIL`, `STAGING_ODONTO_PASSWORD`.
- **Entorno `production`:** `PROD_SSH_HOST`, `PROD_SSH_USER`, `PROD_SSH_KEY`, `PROD_SSH_PORT` (opcional, por defecto `22`), `PROD_DEPLOY_DIR`, `PROD_HEALTH_URL`, `PROD_NEXT_PUBLIC_API_URL`, `BACKUP_ENCRYPTION_KEY`.

---

## 5. Estrategia de Backups Cifrados y Prueba Semanal de Restauración

### 5.1 Respaldo diario cifrado (`infra/scripts/backup-postgres.sh`)
- **Formato:** `pg_dump -Fc` (comprimido, compatible con `pg_restore` selectivo).
- **Cifrado:** `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt` tomando la clave exclusivamente desde `BACKUP_ENCRYPTION_KEY` (falla de inmediato si no existe; nunca se expone en argumentos de proceso).
- **Integridad:** Genera y valida archivo `.sha256` por cada backup.
- **Retención:** Purga archivos locales más antiguos que `BACKUP_RETENTION_DAYS` (por defecto **14 días**). Se recomienda sincronizar `./backups/postgres/*.dump.enc*` hacia almacenamiento externo cifrado (S3/Backblaze/servidor secundario) y almacenar `BACKUP_ENCRYPTION_KEY` en un gestor de secretos separado del backup.

Ejecución manual:
```bash
export BACKUP_ENCRYPTION_KEY='<clave-desde-gestor-de-secretos>'
export BACKUP_DIR='/var/backups/consultorio/postgres'
export BACKUP_RETENTION_DAYS=14
./infra/scripts/backup-postgres.sh
```

### 5.2 Verificación semanal de restauración (`infra/scripts/restore-test.sh`)
Un backup no probado no es un backup confiable. Cada semana se restaura el respaldo más reciente en la base temporal aislada `consultorio_restore_verify`, verificando:
1. Checksum `.sha256` íntegro.
2. Descifrado correcto con `BACKUP_ENCRYPTION_KEY`.
3. Presencia de las tablas nucleares (`users`, `patients`, `appointments`, `clinical_note_versions`, `odontogram_versions`, `consultation_versions`, `budgets`, `payments`, `audit_logs`, etc.).
4. Presencia de la extensión `btree_gist`, las 2 restricciones `EXCLUDE USING gist` de agenda y los 6 triggers de inmutabilidad append-only.
5. Eliminación limpia y garantizada de `consultorio_restore_verify` al terminar (incluso ante errores).

Ejecución manual:
```bash
export BACKUP_ENCRYPTION_KEY='<clave-desde-gestor-de-secretos>'
./infra/scripts/restore-test.sh /var/backups/consultorio/postgres/consultorio_db_YYYYMMDDTHHMMSSZ.dump.enc
```

### 5.3 Programación recomendada en `cron` (servidor de producción)
Horarios expresados en `America/La_Paz` (`UTC-4`):

```cron
# Cargar variables desde archivo root-only (/etc/consultorio/backup.env con chmod 600)
# Backup diario cifrado a las 02:00 hora de Bolivia (06:00 UTC)
0 6 * * * root set -a && . /etc/consultorio/backup.env && set +a && cd /opt/consultorio && ./infra/scripts/backup-postgres.sh >> /var/log/consultorio-backup.log 2>&1

# Prueba semanal de restauración aislada: domingos a las 03:30 hora de Bolivia (07:30 UTC)
30 7 * * 0 root set -a && . /etc/consultorio/backup.env && set +a && cd /opt/consultorio && LATEST="$(ls -1t "${BACKUP_DIR}"/*.dump.enc | head -n 1)" && ./infra/scripts/restore-test.sh "$LATEST" >> /var/log/consultorio-restore-test.log 2>&1
```

---

## 6. Procedimiento de Rollback

### 6.1 Rollback rápido de aplicación (`infra/scripts/rollback.sh`)
Cuando una nueva versión presenta errores de arranque o regresiones en API/UI sin cambios incompatibles de base de datos:

```bash
cd /opt/consultorio
BACKEND_IMAGE="ghcr.io/<org>/<repo>/consultorio-backend" \
FRONTEND_IMAGE="ghcr.io/<org>/<repo>/consultorio-frontend" \
HEALTH_URL="https://consultorio.tudominio.bo/api/v1/health" \
  ./infra/scripts/rollback.sh <COMMIT_SHA_ANTERIOR>
```

El script:
1. Genera un override temporal de Compose (sin editar `docker-compose.yml` congelado) fijando ambas imágenes al `TARGET_TAG`.
2. Descarga las imágenes si no están en caché local y recrea `backend` y `frontend`.
3. Espera hasta que `/api/v1/health` responda `"status":"ok"` (si falla, imprime los últimos logs del backend y sale con error).
4. Muestra el procedimiento paso a paso si además se requiere revertir la base de datos.

### 6.2 Rollback de base de datos (si hubo migración incompatible)
1. Validar primero el respaldo previo al despliegue con `./infra/scripts/restore-test.sh <archivo>.dump.enc`.
2. Detener escrituras: `docker compose stop backend`.
3. Verificar checksum y restaurar sobre la base activa con `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_KEY -in <archivo>.dump.enc | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl --exit-on-error`.
4. Revertir aplicación con `./infra/scripts/rollback.sh <COMMIT_SHA_ANTERIOR>` y confirmar `GET /api/v1/health` (`status: ok`, `database: up`).
