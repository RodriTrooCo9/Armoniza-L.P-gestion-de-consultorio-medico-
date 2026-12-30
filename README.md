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

## Ejecución Local Rápida

```bash
cp .env.example .env
# Configurar contraseñas y secretos JWT en .env (nunca subir .env al repositorio)
docker compose up -d --build
docker compose exec backend npx prisma db push
docker compose exec -T postgres psql -U consultorio -d consultorio_db < backend/prisma/sql/0001_postgresql_invariants.sql
```

- **Frontend / Odontograma Avanzado:** `http://localhost:8080` y `http://localhost:8080/odontograma`
- **API Health:** `http://localhost:8080/api/v1/health`
- **Documentación OpenAPI (Swagger):** `http://localhost:8080/api/v1/docs`

Consulta la guía operativa completa, pruebas (Jest, MSW, Playwright, k6, OWASP ZAP), backups cifrados y rollback en [docs/fase-8-despliegue-y-operacion.md](docs/fase-8-despliegue-y-operacion.md).
