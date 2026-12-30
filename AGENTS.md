---
description: Reglas maestras de negocio, arquitectura de monolito modular y control de zonas congeladas para todos los agentes del proyecto.
---

# AGENTS.md — Reglas del Proyecto (Consultorio Dental y Médico, Bolivia)

Todo agente, subagente o worker que trabaje en este repositorio **debe respetar estas reglas sin excepción**.

## 1. Arquitectura obligatoria (NO negociable)

- **Estilo:** Monolito modular en capas con frontend (Next.js + TS) y backend (NestJS + TS) separados. **Prohibido introducir microservicios.**
- **Capas internas por módulo:** `Controller → Service → Repository → PostgreSQL (Prisma)`.
- **Regla de aislamiento modular:**
  - Un módulo **solo** puede interactuar con otro invocando su **`Service` público** (o contrato/interfaz exportada).
  - **Prohibido** importar el `Repository`, entidades internas o acceder directamente a tablas Prisma de otro módulo.
  - El grafo de dependencias entre módulos debe permanecer **acíclico**.
- **Alcance v1 (fuera de alcance):** No implementar ni agregar dependencias de facturación SIAT, Redis/BullMQ ni inventario salvo aprobación explícita del usuario.

## 2. Reglas de negocio congeladas (Invariantes)

1. **Seguridad y privacidad clínica (OWASP Top 10 / ASVS):**
   - Roles cerrados: `ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION`.
   - Permisos validados **siempre en el backend** (denegar por defecto).
   - `RECEPCION` **nunca** puede ver notas clínicas, diagnósticos, recetas, odontograma, consultas de especialidad ni alergias/antecedentes. Usar DTOs diferenciados.
   - Contraseñas hasheadas exclusivamente con **Argon2id**.
   - Secretos y credenciales solo en variables de entorno; jamás en el repositorio.
2. **Agenda sin solapamientos:**
   - Prohibido permitir dos citas activas (`status <> 'CANCELADA'`) que se superpongan para el **mismo profesional** o el **mismo sillón/consultorio**.
   - Debe garantizarse tanto en lógica de `Service` como en PostgreSQL (`EXCLUDE USING gist`).
3. **Inmutabilidad, versionado clínico y odontograma avanzado:**
   - Las historias clínicas, perfiles médicos, odontogramas y consultas **nunca se borran ni se sobrescriben**.
   - Toda corrección crea una nueva versión enlazada a la anterior conservando autor, fecha/hora (UTC) y motivo.
   - **Odontograma avanzado (separación observación vs edición):** el usuario final / vista de observación solo puede **ver y consultar** los detalles del odontograma (`ODONTOGRAM_READ`, modo solo lectura); únicamente los profesionales autorizados / administradores clínicos (`ODONTOLOGO`, `ADMIN`) pueden **modificar y alterar** sus detalles (`ODONTOGRAM_WRITE`), generando siempre una nueva versión auditada. `RECEPCION` sigue sin acceso a datos clínicos ni al odontograma.
4. **Auditoría inmutable (append-only):**
   - Registrar automáticamente accesos de lectura y modificaciones sobre historia clínica, odontograma, consultas y adjuntos, además de eventos de autenticación y caja.
   - La tabla `audit_logs` es solo inserción; prohibido exponer `UPDATE` o `DELETE`.
5. **Contexto Bolivia y datos de prueba:**
   - Moneda en `BOB` (`DECIMAL(12,2)`, nunca `Float`), timestamps en UTC presentados en `America/La_Paz`.
   - Todas las pruebas (Jest, MSW, Playwright, k6) deben usar **exclusivamente datos ficticios**.

## 3. Control de zonas congeladas (No tocar áreas ya concretas)

Para evitar retrabajo y regresiones entre fases o múltiples agentes:

| Área / Artefacto | Estado | Política para agentes |
|---|---|---|
| `docs/fase-1-requerimientos.md` | **CONGELADA (v1)** | Solo lectura. No modificar requisitos ni matriz RBAC sin orden explícita del usuario. |
| `docs/architecture/adr-*.md` | **CONGELADA** | Inmutable una vez aceptada. Cambios requieren un nuevo ADR que reemplace al anterior. |
| `docs/fase-2-modelo-datos.md`, `backend/prisma/schema.prisma`, `backend/prisma/sql/0001_postgresql_invariants.sql` | **CONGELADA (Fase 2)** | Aprobada y validada con `prisma validate`. Cambios posteriores requieren nueva migración Prisma + justificación aprobada. |
| `docker-compose.yml`, `infra/caddy/Caddyfile`, `backend/test/architecture-boundaries.spec.ts` | **CONGELADA (Fase 3)** | Aprobada y verificada (`nest build`, `next build`, `docker compose config`, Jest). No alterar sin justificación aprobada. |
| `backend/src/platform/auth/*`, `backend/src/modules/auth-usuarios/*`, `backend/src/modules/auditoria/*`, `docs/architecture/adr-002-rbac-granular-odontograma-avanzado.md` | **CONGELADA (Fase 4)** | Aprobada y verificada (RBAC granular, auditoría append-only y gestión de usuarios). No alterar sin justificación aprobada. |
| `backend/src/modules/pacientes/*`, `backend/src/modules/agenda/*` | **CONGELADA (Fase 5)** | Aprobada y verificada (pacientes, perfiles médicos versionados y agenda sin solapamientos). No alterar sin justificación aprobada. |
| `backend/src/modules/historia-clinica/*`, `backend/src/modules/odontologia/*`, `frontend/src/components/odontograma/*`, `frontend/src/app/odontograma/*` | **CONGELADA (Fase 6)** | Aprobada y verificada (historia clínica inmutable, adjuntos, odontograma FDI avanzado y planes de tratamiento). No alterar sin justificación aprobada. |
| `backend/src/modules/consultas/*`, `backend/src/modules/caja/*` | **CONGELADA (Fase 7)** | Aprobada y verificada (plantillas dinámicas por especialidad, consultas versionadas, presupuestos BOB, pagos, cierre de caja y anulaciones auditadas). No alterar sin justificación aprobada. |
| `.github/workflows/ci-cd.yml`, `infra/scripts/*`, `qa/*`, `frontend/e2e/*`, `frontend/src/test/*`, `backend/test/full-clinic-flow.e2e.spec.ts`, `docs/fase-8-despliegue-y-operacion.md` | **CONGELADA (Fase 8)** | Aprobada y verificada (backend 19/19 suites 108/108 tests, frontend MSW 5/5 tests + build, Playwright, k6, ZAP, CI/CD y scripts de backup/restauración/rollback). No alterar sin justificación aprobada. |
| **Excepción quirúrgica aprobada — v1.1.0 Backend-First** (`README.md`, `POST /odontologia/planes/:planId/presupuesto`, DTOs `@ApiBody` Swagger en `auth`/`agenda`, `backend/prisma/seed.ts`, `backend/test/clinical-caja-invariants.integration.spec.ts` y Etapa 3 de `.github/workflows/ci-cd.yml`) | **APROBADA EXPLÍCITAMENTE (v1.1.0)** | Adiciones quirúrgicas autorizadas explícitamente por el usuario para consolidar el backend antes de expandir el frontend en v1.2.0. **Prohibido** alterar toda la lógica y UI del odontograma (`fdi-catalog.ts`, `odontologia.repository.ts`, endpoints/permisos `ODONTOGRAM_READ`/`ODONTOGRAM_WRITE`, enlace de observación, `frontend/src/components/odontograma/*`, `frontend/src/app/odontograma/*`) y cualquier otro módulo o archivo congelado de v1.0. |
| Módulos aprobados en fases futuras | **Se congelan al cerrar fase** | Cuando un módulo pase sus pruebas y sea aprobado, **no refactorizar ni editar sus archivos** al trabajar en otros módulos; consumirlo solo por su `Service` público. |

## 4. Forma de trabajo

- Ejecutar **una fase a la vez** y esperar aprobación del usuario antes de avanzar.
- Explicar brevemente cada decisión relevante en español.
- Todo código entregado debe incluir pruebas y ejecutarse (o indicar cómo ejecutarlo si el entorno no lo permite).
