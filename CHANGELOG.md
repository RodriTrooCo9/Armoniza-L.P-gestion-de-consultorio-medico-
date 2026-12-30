# Changelog — Armoniza L.P. Gestión de Consultorio Médico y Dental

Todos los cambios notables del proyecto se registran siguiendo **Semantic Versioning** y **GitFlow**.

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
