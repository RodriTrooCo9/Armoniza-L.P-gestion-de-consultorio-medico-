# Fase 2: Modelo de Datos y Diagrama Entidad-Relación

**Estado:** Pendiente de aprobación para congelar y pasar a Fase 3 (Estructura de carpetas y Docker Compose).  
**Base de datos:** PostgreSQL 16 + Prisma ORM + extensión `btree_gist`.

---

## 1. Decisiones de diseño del modelo de datos

1. **Sede única (v1):** Se omite `branch_id` para evitar complejidad prematura; si en el futuro se requieren sucursales, se incorpora como dimensión transversal en una v2.
2. **Identificadores UUID:** Todas las tablas usan `UUID` como clave primaria para evitar enumeración secuencial de recursos sensibles (OWASP API1).
3. **Separación física de datos clínicos y administrativos del paciente:** `patients` contiene solo datos demográficos/contacto (accesibles a `RECEPCION`), mientras que `patient_medical_profiles` guarda alergias y antecedentes de forma versionada (inaccesibles a `RECEPCION`).
4. **Inmutabilidad clínica (patrón Entidad Raíz + Versiones append-only):** `clinical_notes`, `odontograms` y `consultations` actúan como contenedores estables; su contenido vive en `clinical_note_versions`, `odontogram_versions` y `consultation_versions` con `version_number`, `previous_version_id`, `author_id`, `correction_reason` y `created_at` (sin `UPDATE` ni `DELETE`).
5. **Historia clínica unificada con auditoría:** `ODONTOLOGO` y `MEDICO` pueden leer el historial clínico completo del paciente; cada lectura y escritura queda registrada en `audit_logs`.
6. **Prevención de solapamientos a nivel de motor PostgreSQL:** `appointments` incorpora dos restricciones `EXCLUDE USING gist` sobre `tstzrange(starts_at, ends_at, '[)')` (una para `professional_id` y otra para `resource_id`) filtradas con `WHERE (status <> 'CANCELADA')`.
7. **Precisión monetaria y zona horaria:** Todos los montos en `BOB` usan `DECIMAL(12,2)`. Todas las fechas/horas usan `TIMESTAMPTZ` en UTC (presentadas en `America/La_Paz`).
8. **Adjuntos clínicos:** Metadatos en `clinical_attachments` (con hash `sha256` y `storage_key`); binarios en volumen local Docker servidos únicamente vía backend autenticado y auditado.

---

## 2. Diagrama Entidad-Relación (Mermaid)

```mermaid
erDiagram
    %% ===== MODULO: auth-usuarios =====
    users {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar full_name
        enum role "ADMIN|ODONTOLOGO|MEDICO|RECEPCION"
        varchar specialty
        varchar professional_license
        boolean is_active
        int failed_login_attempts
        timestamptz locked_until
        timestamptz created_at
        timestamptz updated_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        varchar token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        uuid replaced_by_token_id
        varchar ip_address
        varchar user_agent
        timestamptz created_at
    }

    %% ===== MODULO: pacientes =====
    patients {
        uuid id PK
        varchar ci
        varchar ci_complement
        varchar first_name
        varchar last_name
        date birth_date
        varchar sex
        varchar phone
        varchar email
        varchar address
        varchar guardian_name
        varchar guardian_phone
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    patient_medical_profiles {
        uuid id PK
        uuid patient_id FK
        int version_number
        boolean is_current
        text allergies
        text chronic_conditions
        text current_medications
        varchar blood_type
        text notes
        varchar change_reason
        uuid previous_version_id
        uuid created_by_id
        timestamptz created_at
    }

    %% ===== MODULO: agenda =====
    resources {
        uuid id PK
        varchar name UK
        enum type "SILLON|CONSULTORIO"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    professional_schedules {
        uuid id PK
        uuid professional_id
        int day_of_week "0-6"
        time start_time
        time end_time
        boolean is_active
    }

    appointments {
        uuid id PK
        uuid patient_id
        uuid professional_id
        uuid resource_id FK
        timestamptz starts_at
        timestamptz ends_at
        enum status "PROGRAMADA|CONFIRMADA|EN_ATENCION|ATENDIDA|CANCELADA|NO_ASISTIO"
        varchar admin_reason
        varchar cancel_reason
        uuid created_by_id
        timestamptz created_at
        timestamptz updated_at
    }

    %% ===== MODULO: historia-clinica =====
    clinical_notes {
        uuid id PK
        uuid patient_id
        uuid appointment_id
        enum note_type "EVOLUCION|DIAGNOSTICO|RECETA|INTERCONSULTA"
        uuid current_version_id
        timestamptz created_at
    }

    clinical_note_versions {
        uuid id PK
        uuid clinical_note_id FK
        int version_number
        uuid previous_version_id
        varchar title
        text content
        varchar diagnosis_code
        jsonb prescription_json
        varchar correction_reason
        uuid author_id
        timestamptz created_at
    }

    clinical_attachments {
        uuid id PK
        uuid patient_id
        uuid clinical_note_id FK
        varchar original_filename
        varchar storage_key UK
        varchar mime_type
        int size_bytes
        varchar sha256
        uuid uploaded_by_id
        timestamptz created_at
    }

    %% ===== MODULO: odontologia =====
    odontograms {
        uuid id PK
        uuid patient_id UK
        uuid current_version_id
        timestamptz created_at
    }

    odontogram_versions {
        uuid id PK
        uuid odontogram_id FK
        uuid appointment_id
        int version_number
        uuid previous_version_id
        enum dentition_type "PERMANENTE|TEMPORAL|MIXTA"
        text summary_notes
        varchar correction_reason
        uuid author_id
        timestamptz created_at
    }

    odontogram_tooth_entries {
        uuid id PK
        uuid odontogram_version_id FK
        varchar tooth_code "FDI 11-48, 51-85"
        enum surface "PIEZA_COMPLETA|VESTIBULAR|LINGUAL_PALATINA|MESIAL|DISTAL|OCLUSAL_INCISAL"
        varchar condition_code
        varchar notes
    }

    treatment_plans {
        uuid id PK
        uuid patient_id
        uuid author_id
        varchar title
        enum status "BORRADOR|PROPUESTO|EN_PROCESO|COMPLETADO|CANCELADO"
        timestamptz created_at
        timestamptz updated_at
    }

    treatment_plan_items {
        uuid id PK
        uuid treatment_plan_id FK
        varchar tooth_code
        enum surface
        varchar procedure_name
        decimal estimated_price_bob
        enum status "PROPUESTO|EN_PROCESO|COMPLETADO|CANCELADO"
        timestamptz completed_at
        timestamptz created_at
        timestamptz updated_at
    }

    %% ===== MODULO: consultas =====
    specialty_templates {
        uuid id PK
        varchar specialty_code
        varchar name
        int version_number
        boolean is_active
        jsonb schema_json
        uuid created_by_id
        timestamptz created_at
    }

    consultations {
        uuid id PK
        uuid patient_id
        uuid appointment_id
        uuid template_id FK
        uuid current_version_id
        timestamptz created_at
    }

    consultation_versions {
        uuid id PK
        uuid consultation_id FK
        int version_number
        uuid previous_version_id
        jsonb answers_json
        varchar correction_reason
        uuid author_id
        timestamptz created_at
    }

    %% ===== MODULO: caja =====
    budgets {
        uuid id PK
        uuid patient_id
        uuid treatment_plan_id
        enum status "BORRADOR|APROBADO|PARCIALMENTE_PAGADO|PAGADO|ANULADO"
        decimal subtotal_bob
        decimal discount_bob
        decimal total_bob
        decimal paid_total_bob
        decimal balance_bob
        uuid created_by_id
        timestamptz created_at
        timestamptz updated_at
    }

    budget_items {
        uuid id PK
        uuid budget_id FK
        uuid treatment_plan_item_id
        varchar description
        int quantity
        decimal unit_price_bob
        decimal total_bob
    }

    payments {
        uuid id PK
        uuid budget_id FK
        uuid patient_id
        varchar receipt_number UK
        decimal amount_bob
        enum method "EFECTIVO|QR|TRANSFERENCIA|TARJETA"
        varchar reference
        enum status "REGISTRADO|ANULADO"
        varchar void_reason
        uuid voided_by_id
        timestamptz voided_at
        uuid received_by_id
        timestamptz paid_at
        timestamptz created_at
    }

    %% ===== MODULO: auditoria =====
    audit_logs {
        uuid id PK
        uuid actor_user_id
        varchar actor_role
        varchar action
        varchar module
        varchar resource_type
        uuid resource_id
        uuid patient_id
        varchar ip_address
        varchar user_agent
        jsonb metadata_json
        timestamptz created_at
    }

    %% ===== RELACIONES INTERNAS POR MODULO =====
    users ||--o{ refresh_tokens : "posee"
    patients ||--o{ patient_medical_profiles : "versiona"
    resources ||--o{ appointments : "asigna"
    clinical_notes ||--|{ clinical_note_versions : "versiona"
    clinical_notes ||--o{ clinical_attachments : "adjunta"
    odontograms ||--|{ odontogram_versions : "versiona"
    odontogram_versions ||--o{ odontogram_tooth_entries : "detalla"
    treatment_plans ||--o{ treatment_plan_items : "contiene"
    specialty_templates ||--o{ consultations : "estructura"
    consultations ||--|{ consultation_versions : "versiona"
    budgets ||--o{ budget_items : "detalla"
    budgets ||--o{ payments : "recibe"
```

> **Nota de monolito modular:** Las relaciones entre módulos distintos (por ejemplo `appointments.patient_id → patients.id` o `budgets.treatment_plan_id → treatment_plans.id`) se modelan como **referencias por UUID** validadas mediante el `Service` del módulo dueño. En PostgreSQL pueden mantenerse sin acoplamiento de joins entre repositorios para preservar el límite modular y facilitar una extracción futura si algún día hiciera falta.

---

## 3. Restricciones SQL críticas en PostgreSQL (Migración personalizada)

Además del esquema Prisma, se aplicará una migración SQL explícita para reforzar invariantes en el motor de base de datos:

```sql
-- 1. Extensión para índices GiST con igualdad + rangos de tiempo
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 2. Validar que ends_at > starts_at
ALTER TABLE appointments
  ADD CONSTRAINT chk_appointments_time_order
  CHECK (ends_at > starts_at);

-- 3. Prohibir citas cruzadas para el mismo profesional (excepto canceladas)
ALTER TABLE appointments
  ADD CONSTRAINT ex_appointments_no_overlap_professional
  EXCLUDE USING gist (
    professional_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status <> 'CANCELADA');

-- 4. Prohibir citas cruzadas para el mismo sillón/consultorio (excepto canceladas)
ALTER TABLE appointments
  ADD CONSTRAINT ex_appointments_no_overlap_resource
  EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status <> 'CANCELADA');

-- 5. Unicidad parcial de CI en pacientes cuando existe CI
CREATE UNIQUE INDEX uq_patients_ci_complement
  ON patients (ci, COALESCE(ci_complement, ''))
  WHERE ci IS NOT NULL;

-- 6. Unicidad de versión por entidad clínica
CREATE UNIQUE INDEX uq_clinical_note_version
  ON clinical_note_versions (clinical_note_id, version_number);

CREATE UNIQUE INDEX uq_odontogram_version
  ON odontogram_versions (odontogram_id, version_number);

CREATE UNIQUE INDEX uq_consultation_version
  ON consultation_versions (consultation_id, version_number);

CREATE UNIQUE INDEX uq_specialty_template_version
  ON specialty_templates (specialty_code, version_number);
```

---

## 4. Índices recomendados para rendimiento (k6 / consultas frecuentes)

- `patients (last_name, first_name)` y `patients (phone)` para búsqueda rápida en recepción.
- `appointments (starts_at, ends_at)` y `appointments (professional_id, starts_at)` para vistas de agenda diaria/semanal.
- `clinical_notes (patient_id, created_at DESC)` para cargar el historial del paciente.
- `odontogram_tooth_entries (odontogram_version_id, tooth_code, surface)` (único por versión + pieza + cara).
- `budgets (patient_id, status)` y `payments (paid_at)` para saldos y cierre diario de caja.
- `audit_logs (patient_id, created_at DESC)`, `audit_logs (actor_user_id, created_at DESC)` y `audit_logs (module, action, created_at DESC)`.

---

## 5. Verificación de cobertura contra Fase 1

| Requisito de Fase 1 | Cobertura en el modelo |
|---|---|
| `RF-01..04` Auth, Argon2, refresh rotativo, bloqueo | `users`, `refresh_tokens` |
| `RF-05..08` Pacientes, CI, tutor, alergias separadas | `patients`, `patient_medical_profiles` |
| `RF-09..12` Sillones, horarios, anti-solapamiento | `resources`, `professional_schedules`, `appointments` + `EXCLUDE USING gist` |
| `RF-13..16` Historia clínica inmutable y adjuntos | `clinical_notes`, `clinical_note_versions`, `clinical_attachments` |
| `RF-17..20` Odontograma FDI por pieza/cara + plan | `odontograms`, `odontogram_versions`, `odontogram_tooth_entries`, `treatment_plans`, `treatment_plan_items` |
| `RF-21..23` Formularios configurables por especialidad | `specialty_templates`, `consultations`, `consultation_versions` |
| `RF-24..27` Presupuestos, pagos parciales, anulaciones | `budgets`, `budget_items`, `payments` |
| `RF-28..30` Auditoría inmutable append-only | `audit_logs` |
