---
description: Reglas de propiedad de tablas por módulo, dependencias permitidas/prohibidas y límites de modificación para agentes.
---

# Propiedad de Módulos y Reglas de Dependencia

## 1. Mapa de propiedad de tablas (Single Writer)

Cada módulo es el **único dueño** de sus tablas en PostgreSQL/Prisma:

| Módulo | Tablas que posee (único escritor) |
|---|---|
| `auth-usuarios` | `users`, `refresh_tokens` |
| `pacientes` | `patients`, `patient_medical_profiles` |
| `agenda` | `resources`, `professional_schedules`, `appointments` |
| `historia-clinica` | `clinical_notes`, `clinical_note_versions`, `clinical_attachments` |
| `odontologia` | `odontograms`, `odontogram_versions`, `odontogram_tooth_entries`, `treatment_plans`, `treatment_plan_items` |
| `consultas` | `specialty_templates`, `consultations`, `consultation_versions` |
| `caja` | `budgets`, `budget_items`, `payments` |
| `auditoria` | `audit_logs` |

## 2. Dependencias permitidas entre módulos (Grafo acíclico)

- `auditoria`: **0 dependencias** de otros módulos (módulo transversal de soporte; todos los demás pueden invocar `AuditoriaService.log(...)`).
- `auth-usuarios`: solo `auditoria`.
- `pacientes`: `auditoria`.
- `agenda`: `pacientes` (validar existencia), `auth-usuarios` (validar profesional activo), `auditoria`.
- `historia-clinica`: `pacientes`, `agenda` (opcional, validar cita), `auditoria`.
- `caja`: `pacientes`, `auditoria`.
- `odontologia`: `pacientes`, `agenda` (opcional), `caja` (crear presupuesto desde plan de tratamiento), `auditoria`.
- `consultas`: `pacientes`, `agenda` (opcional), `auditoria`.

## 3. Dependencias explícitamente prohibidas

- `caja` **NO** importa `odontologia`, `historia-clinica` ni `consultas`.
- `pacientes` **NO** importa `agenda`, `historia-clinica`, `odontologia`, `consultas` ni `caja`.
- `agenda` **NO** importa `historia-clinica`, `odontologia` ni `consultas`.
- Ningún módulo accede a `prisma.<tablaAjena>` fuera de su propio `Repository`.

## 4. Regla de no intervención en módulos congelados

Antes de editar un archivo fuera del módulo asignado a la fase actual:
1. Verifica si puedes resolverlo usando el `Service` público del módulo destino.
2. Si requiere cambiar un contrato público o esquema de una fase ya congelada, **detente y consulta al usuario** proponiendo el cambio mínimo o un nuevo ADR.
