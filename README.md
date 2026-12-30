# Armoniza-L.P-gestion-de-consultorio-medico-

Sistema web para la gestión integral de un **consultorio dental y médico en Bolivia**, construido bajo una arquitectura de **monolito modular en capas** (`Controller → Service → Repository → PostgreSQL`), con seguridad y privacidad clínica alineadas a **OWASP Top 10** y **OWASP ASVS**.

---

## Arquitectura y Stack Tecnológico

- **Frontend:** Next.js 15 (App Router) + React 19 + TypeScript + Odontograma Avanzado FDI en SVG.
- **Backend:** NestJS + TypeScript (API REST documentada con OpenAPI/Swagger en `/api/v1/docs`).
- **Base de datos:** PostgreSQL 16 + Prisma ORM + extensión `btree_gist` (anti-solapamiento `EXCLUDE USING gist`) + triggers SQL de inmutabilidad (*append-only*).
- **Infraestructura:** Docker, Docker Compose y proxy inverso **Caddy** (HTTPS automático en producción).
- **Calidad y Seguridad:** Jest (unitarias, arquitectura e integración con PostgreSQL), MSW v2, Playwright E2E, k6 rendimiento y OWASP ZAP.
- **CI/CD:** GitHub Actions bajo estrategia **GitFlow** y versionado semántico (*SemVer*).

### Módulos del Monolito Modular

| Módulo | Responsabilidad |
|---|---|
| `auth-usuarios` | Login Argon2id, JWT + refresh tokens rotativos, RBAC granular (`ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION`) |
| `auditoria` | Bitácora inmutable *append-only* de accesos clínicos, autenticación y caja (solo lectura `ADMIN`) |
| `pacientes` | CRUD administrativo y perfil médico versionado separado (inaccesible para `RECEPCION`) |
| `agenda` | Sillones/consultorios, horarios y citas con garantía anti-solapamiento en servicio y PostgreSQL |
| `historia-clinica` | Notas clínicas inmutables con correcciones versionadas y adjuntos validados por magic bytes |
| `odontologia` | Odontograma FDI avanzado (32 permanentes + 20 temporales, 5 caras), enlace temporal solo lectura para usuario final y planes de tratamiento en `BOB` |
| `consultas` | Plantillas JSON versionadas por especialidad con validación dinámica backend y consultas append-only |
| `caja` | Presupuestos, pagos parciales/totales en `BOB`, comprobante interno no fiscal, anulaciones auditadas (`ADMIN`) y cierre diario (`America/La_Paz`) |

---

## Estrategia GitFlow y Reglas de CI/CD (GitHub Actions)

Este repositorio sigue **GitFlow** estricto con fusiones explícitas (`git merge --no-ff`) para conservar trazabilidad completa de cada fase y despliegue:

```mermaid
gitGraph
    commit id: "first commit"
    branch develop
    checkout develop
    branch feature/fase-1-requerimientos
    commit id: "Fase 1"
    checkout develop
    merge feature/fase-1-requerimientos tag: "v0.1.0-fase-1"
    branch feature/fase-8-qa-cicd
    commit id: "Fases 2..8"
    checkout develop
    merge feature/fase-8-qa-cicd tag: "v0.8.0-fase-8"
    branch release/v1.0.0
    commit id: "CHANGELOG v1.0.0"
    checkout main
    merge release/v1.0.0 tag: "v1.0.0"
    checkout develop
    merge release/v1.0.0
```

### Ramas y Tags

| Rama / Tag | Propósito | Disparador en `.github/workflows/ci-cd.yml` |
|---|---|---|
| `main` | Producción estable. Solo recibe merges desde `release/*` o `hotfix/*` | CI completo (lint, unitarias, integración PostgreSQL 16, build Docker) + publicación de imágenes |
| `develop` | Integración continua de funcionalidades completadas (`feature/*`) | CI completo (lint, unitarias, integración PostgreSQL 16, build Docker) |
| `feature/fase-*` | Desarrollo aislado por fase o módulo (merge `--no-ff` hacia `develop`) | CI mediante Pull Request hacia `develop` |
| `release/vX.Y.Z` | Preparación de versión, congelado y QA de staging | CI completo + Staging QA (Playwright + OWASP ZAP + k6 si `ENABLE_STAGING_DEPLOY=true`) |
| `hotfix/vX.Y.Z` | Corrección urgente desde `main` (merge hacia `main` y `develop`) | CI completo + verificación de regresión |
| `v0.1.0-fase-1` .. `v0.8.0-fase-8` | Tags anotados de hito por cada fase congelada | Registro histórico auditable y CI |
| `v1.0.0` (SemVer `v*`) | Release oficial de producción sobre `main` | Publica imágenes versionadas (`:<tag>`, `:<sha>`) y habilita despliegue controlado con backup cifrado previo |

### Reglas de protección recomendadas en GitHub
1. Proteger `main` y `develop`: exigir Pull Request y checks obligatorios (`Etapas 1-2: Lint, Build y Pruebas Unitarias`, `Etapa 3: Integración PostgreSQL 16`, `Etapa 4: Build de Imágenes Docker`).
2. Configurar los entornos `staging` y `production` en *Settings → Environments* con revisores requeridos para `production` y los secretos descritos en `docs/fase-8-despliegue-y-operacion.md`.
3. Activar las variables de repositorio `ENABLE_STAGING_DEPLOY=true` y `ENABLE_PRODUCTION_DEPLOY=true` cuando los servidores destino estén aprovisionados.

---

## Guía de Ejecución Local y Operación

> **Seguridad:** Nunca subas archivos `.env` ni secretos reales al repositorio. Todos los datos de prueba y el *seed* de desarrollo son **100% ficticios** (`@consultorio.test`, CI y nombres sintéticos).

### Opción 1 (Recomendada): Docker Compose completo

Requisitos: Docker Engine y Docker Compose v2.

1. **Crear `.env` y generar secretos seguros:**
   ```bash
   cp .env.example .env
   chmod 600 .env

   # Generar secretos criptográficamente seguros y pegarlos en .env:
   openssl rand -base64 48   # -> JWT_ACCESS_SECRET (mínimo 32 caracteres)
   openssl rand -base64 32   # -> POSTGRES_PASSWORD (actualizar también en DATABASE_URL)
   ```

2. **Construir y levantar el stack completo (`postgres`, `backend`, `frontend` y proxy `caddy`):**
   ```bash
   docker compose up -d --build
   ```

3. **Aplicar esquema Prisma e invariantes SQL de PostgreSQL (`btree_gist` y triggers *append-only*):**
   ```bash
   docker compose exec backend npx prisma db push
   docker compose exec -T postgres psql -U consultorio -d consultorio_db -v ON_ERROR_STOP=1 \
     < backend/prisma/sql/0001_postgresql_invariants.sql
   ```
   *(Si cambiaste `POSTGRES_USER` o `POSTGRES_DB` en `.env`, sustituye `consultorio` y `consultorio_db` por tus valores.)*

4. **Crear la cuenta `ADMIN` inicial** (contraseña robusta de al menos 15 caracteres):
   ```bash
   docker compose exec \
     -e BOOTSTRAP_ADMIN_EMAIL="admin@consultorio.test" \
     -e BOOTSTRAP_ADMIN_NAME="Administrador del Consultorio" \
     -e BOOTSTRAP_ADMIN_PASSWORD="CambiarClaveAdmin2026!" \
     backend node dist/modules/auth-usuarios/provision-admin.js
   ```

5. **(Opcional — solo desarrollo) Cargar datos ficticios de prueba (*seed* idempotente):**
   El script `npm run db:seed:dev` está **bloqueado automáticamente en `NODE_ENV=production`** y crea usuarios (`ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION` en `@consultorio.test`), sillones/consultorios, horarios, plantillas clínicas, pacientes ficticios, odontograma v1 y plan de tratamiento en `BOB`:
   ```bash
   cd backend
   npm ci --ignore-scripts && npx prisma generate
   DATABASE_URL="postgresql://consultorio:<POSTGRES_PASSWORD>@127.0.0.1:5432/consultorio_db?schema=public" \
     npm run db:seed:dev
   cd ..
   ```

6. **URLs disponibles en local (vía proxy Caddy):**
   - **Frontend:** `http://localhost:8080`
   - **Odontograma Avanzado:** `http://localhost:8080/odontograma`
   - **API Healthcheck:** `http://localhost:8080/api/v1/health`
   - **Documentación OpenAPI (Swagger):** `http://localhost:8080/api/v1/docs`

7. **Logs y apagado:**
   ```bash
   # Ver logs en tiempo real
   docker compose logs -f

   # Detener y eliminar contenedores (conserva volúmenes de datos)
   docker compose down
   ```

---

### Opción 2: Modo desarrollo local (hot-reload)

Requisitos: Node.js 22 LTS y Docker (solo para PostgreSQL 16).

1. **Levantar únicamente PostgreSQL 16 y preparar la base local:**
   ```bash
   cp -n .env.example .env
   docker compose up -d postgres

   # Esquema Prisma + invariantes SQL
   export DATABASE_URL="postgresql://consultorio:<POSTGRES_PASSWORD>@127.0.0.1:5432/consultorio_db?schema=public"
   cd backend && npm ci --ignore-scripts && npx prisma generate && npx prisma db push
   cd ..
   docker compose exec -T postgres psql -U consultorio -d consultorio_db -v ON_ERROR_STOP=1 \
     < backend/prisma/sql/0001_postgresql_invariants.sql

   # (Opcional) Cargar datos ficticios de desarrollo (bloqueado en producción)
   cd backend && npm run db:seed:dev && cd ..
   ```

2. **Terminal 1 — Backend NestJS (hot-reload en `http://localhost:3001`):**
   ```bash
   cd backend
   export NODE_ENV=development
   export PORT=3001
   export DATABASE_URL="postgresql://consultorio:<POSTGRES_PASSWORD>@127.0.0.1:5432/consultorio_db?schema=public"
   export JWT_ACCESS_SECRET="$(openssl rand -base64 48)"
   export CORS_ORIGIN="http://localhost:3000"
   export ATTACHMENTS_STORAGE_DIR="./uploads"
   npm run start:dev
   ```
   - API local: `http://localhost:3001/api/v1/health`
   - Swagger local: `http://localhost:3001/api/v1/docs`

3. **Terminal 2 — Frontend Next.js (hot-reload en `http://localhost:3000`):**
   ```bash
   cd frontend
   npm ci --ignore-scripts
   NEXT_PUBLIC_API_URL="http://localhost:3001/api/v1" npm run dev
   ```
   - Frontend local: `http://localhost:3000` y `http://localhost:3000/odontograma`

---

### Ejecutar todas las pruebas y backups

#### 1. Backend — Unitarias, RBAC, Fronteras de Arquitectura y E2E en memoria (Jest)
```bash
cd backend
npm run lint
npm run build
npx jest --testPathIgnorePatterns="integration\.spec\.ts$"
```

#### 2. Backend — Integración real con PostgreSQL 16 (Docker)
Verifica rotación concurrente de sesiones, anti-solapamiento `EXCLUDE USING gist`, triggers *append-only*, índice único parcial de CI y flujo clínico/odontología/caja real contra PostgreSQL 16:
```bash
docker compose up -d postgres

export PG_USER="consultorio"
export PG_PASS="<POSTGRES_PASSWORD>"
export TEST_DATABASE_URL="postgresql://${PG_USER}:${PG_PASS}@127.0.0.1:5432/consultorio_test?schema=public"

docker compose exec -T postgres psql -U "$PG_USER" -d postgres -c "DROP DATABASE IF EXISTS consultorio_test;"
docker compose exec -T postgres psql -U "$PG_USER" -d postgres -c "CREATE DATABASE consultorio_test;"

cd backend
DATABASE_URL="$TEST_DATABASE_URL" npx prisma db push --skip-generate
docker compose exec -T postgres psql -U "$PG_USER" -d consultorio_test -v ON_ERROR_STOP=1 \
  < prisma/sql/0001_postgresql_invariants.sql

npx jest test/auth-agenda.integration.spec.ts test/clinical-caja-invariants.integration.spec.ts --runInBand
```

#### 3. Frontend — Jest + MSW y Playwright E2E
```bash
cd frontend
npm run lint
npm test
npm run build

# Playwright E2E (instalar Chromium una sola vez: npx playwright install --with-deps chromium)
npm run test:e2e
```
*(Para ejecutar únicamente pruebas UI locales sin backend activo usa `npx playwright test e2e/clinic-flow.spec.ts --grep-invert @fullstack`; para el flujo completo `@fullstack` contra Docker Compose, consulta las variables `E2E_*` en `docs/fase-8-despliegue-y-operacion.md`.)*

#### 4. Rendimiento (k6) y Seguridad Dinámica (OWASP ZAP)
- **Carga y latencia (k6):** `qa/k6/clinic-load.js` (objetivo p95 < 300 ms lecturas, p95 < 500 ms escrituras, error < 1% con 50 VUs).
- **DAST (OWASP ZAP Baseline/API):** `./qa/zap/run-zap-baseline.sh` (contra Docker Compose local o staging con datos ficticios).
- Ver comandos completos y variables en [docs/fase-8-despliegue-y-operacion.md](docs/fase-8-despliegue-y-operacion.md).

#### 5. Backups cifrados (AES-256-CBC + PBKDF2) y prueba de restauración aislada
```bash
export BACKUP_ENCRYPTION_KEY="$(openssl rand -base64 48)"  # Guardar en gestor de secretos externo
export BACKUP_DIR="./backups/postgres"

# Crear respaldo cifrado + checksum .sha256
./infra/scripts/backup-postgres.sh

# Verificar restauración en base temporal aislada (valida tablas, btree_gist y triggers)
LATEST_BACKUP="$(ls -1t "${BACKUP_DIR}"/*.dump.enc | head -n 1)"
./infra/scripts/restore-test.sh "$LATEST_BACKUP"
```

---

## Hoja de ruta por fases (Backend-First)

El proyecto evoluciona de forma incremental y auditada respetando las zonas congeladas de v1.0.0:

- **v1.1.0 (Backend-First):** Consolida el **100% de los servicios de backend**, el endpoint de integración `POST /api/v1/odontologia/planes/:planId/presupuesto` (`odontologia → caja`), los contratos OpenAPI/Swagger completos (`@ApiBody` en `auth` y `agenda`), el *seed* idempotente de desarrollo con datos ficticios (`npm run db:seed:dev`) y la suite de integración real con PostgreSQL 16 (`test/clinical-caja-invariants.integration.spec.ts` en Etapa 3 de CI), **antes** de ampliar la interfaz web. Toda la lógica y UI del odontograma avanzado de v1.0.0 permanece estrictamente protegida.
- **v1.2.0 (Expansión Frontend):** Implementación del resto de pantallas de usuario final y personal clínico (login, agenda, pacientes, historia clínica, consultas por especialidad, caja y auditoría) consumiendo los contratos backend ya estabilizados y verificados en v1.1.0.

Consulta la guía operativa completa, checklist OWASP Top 10 / ASVS, configuración Caddy HTTPS en producción y procedimientos de rollback en [docs/fase-8-despliegue-y-operacion.md](docs/fase-8-despliegue-y-operacion.md).
