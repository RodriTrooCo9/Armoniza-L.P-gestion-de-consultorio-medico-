# Changelog — Armoniza L.P. Gestión de Consultorio Médico y Dental

Todos los cambios notables del proyecto se registran siguiendo **Semantic Versioning** y **GitFlow**.

## [1.1.0] — Consolidación Backend-First y README Operativo

### Hitos integrados en `develop` (tags por fase)
- **`v1.1.0-b1`** (`feature/b1-readme-ejecucion`):
  - Guía operativa completa en `README.md` (levantamiento con Docker Compose, desarrollo local con hot-reload, pruebas unitarias/integración/E2E/carga, backups cifrados, URLs en `:8080` y hoja de ruta Backend-First `v1.1.0` → `v1.2.0`).
  - Registro formal de la excepción quirúrgica aprobada Backend-First `v1.1.0` en `AGENTS.md` manteniendo congelados el odontograma y el resto de módulos de `v1.0`.
- **`v1.1.0-b2`** (`feature/b2-backend-contratos`):
  - Integración `odontologia → caja` (`RF-20`) vía `POST /api/v1/odontologia/planes/:planId/presupuesto`, consumiendo exclusivamente el `CajaService` público sin alterar el odontograma ni violar fronteras modulares (`54` rutas totales en OpenAPI).
  - Contratos OpenAPI `@ApiBody` en `auth-usuarios` y `agenda` para documentación interactiva completa en Swagger (`/api/v1/docs` y `/api/v1/docs-json`).
  - Pruebas unitarias y HTTP de `odontologia` ampliadas (**19/19 suites, 112/112 tests PASS**).
- **`v1.1.0-b3`** (`feature/b3-postgres-integration`):
  - Seed ficticio de desarrollo 100% idempotente (`backend/prisma/seed.ts`, `npm run db:seed:dev`) con guardia de seguridad en producción (`NODE_ENV=production` requiere `ALLOW_DEV_SEED=true`).
  - Suite de integración real sobre PostgreSQL 16 (`backend/test/clinical-caja-invariants.integration.spec.ts`) validando los 8 módulos, el flujo plan→presupuesto→pago→cierre de caja y el bloqueo SQL `UPDATE`/`DELETE` en las 6 tablas *append-only*.
  - Etapa 3 (`integration-postgres`) de `.github/workflows/ci-cd.yml` actualizada para ejecutar ambas suites de integración PostgreSQL (`2/2 suites, 6/6 tests PASS`).

## [1.0.2] — Hotfix OCI Tag GHCR (GitHub Actions)

- **`hotfix/v1.0.2`**:
  - Sanitizar el nombre de repositorio en minúsculas para cumplir el formato OCI de Docker/GHCR (eliminando guion final en `armoniza-l.p-gestion-de-consultorio-medico-`).

## [1.0.1] — Hotfix CI/CD (GitHub Actions)

- **`hotfix/v1.0.1`**:
  - Inyectar `DATABASE_URL` ficticia en el paso `npx prisma validate` de `lint-and-unit`.
  - Limpiar el parámetro `?schema=public` de `TEST_DATABASE_URL` antes de invocar `psql` (libpq) al aplicar `0001_postgresql_invariants.sql` en `integration-postgres`.

## [1.0.0] — Release Inicial de Producción (Fases 1–8)

### Hitos integrados en `develop` (tags por fase)
- **`v0.1.0-fase-1`**: Requerimientos funcionales y no funcionales (`RF-01..RF-30`, `RNF-01..RNF-07`), matriz RBAC, casos de uso (`CU-01..CU-08`) y `ADR-001`.
- **`v0.2.0-fase-2`**: Modelo de datos (20 tablas, 10 enums), diagrama ER Mermaid, esquema Prisma validado e invariantes SQL en PostgreSQL (`btree_gist`, `EXCLUDE USING gist`, triggers *append-only*).
- **`v0.3.0-fase-3`**: Estructura de monolito modular (NestJS + Next.js), `docker-compose.yml`, proxy Caddy con headers de seguridad y prueba de aptitud arquitectónica (`architecture-boundaries.spec.ts`).
- **`v0.4.0-fase-4`**: Autenticación Argon2id/JWT rotativo, RBAC granular (`ADR-002` con separación `ODONTOGRAM_READ` vs `ODONTOGRAM_WRITE`), gestión de usuarios (`ADMIN`) y auditoría *append-only*.
- **`v0.5.0-fase-5`**: Módulo `pacientes` (DTOs diferenciados para `RECEPCION` y perfil médico versionado) y módulo `agenda` (recursos, horarios, estados y anti-solapamiento).
- **`v0.6.0-fase-6`**: Módulo `historia-clinica` inmutable con adjuntos validados por magic bytes, módulo `odontologia` (catálogo FDI, odontograma versionado, enlace firmado solo lectura para usuario final, planes de tratamiento) y componente SVG interactivo en Next.js.
- **`v0.7.0-fase-7`**: Módulo `consultas` (plantillas JSON versionadas por especialidad con validación dinámica backend) y módulo `caja` (presupuestos, pagos parciales/totales en `BOB`, comprobante interno no fiscal, anulaciones auditadas por `ADMIN` y cierre diario en `America/La_Paz`).
- **`v0.8.0-fase-8`**: Pruebas frontend con Jest + MSW v2, E2E Playwright, carga k6, escaneo OWASP ZAP, E2E backend integral de los 8 módulos, pipeline CI/CD GitFlow en GitHub Actions, backups cifrados AES-256, verificación de restauración y script de rollback.
