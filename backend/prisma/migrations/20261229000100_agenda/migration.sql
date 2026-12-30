-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'ODONTOLOGO', 'MEDICO', 'RECEPCION');

-- CreateEnum
CREATE TYPE "ResourceType" AS ENUM ('SILLON', 'CONSULTORIO');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PROGRAMADA', 'CONFIRMADA', 'EN_ATENCION', 'ATENDIDA', 'CANCELADA', 'NO_ASISTIO');

-- CreateEnum
CREATE TYPE "ClinicalNoteType" AS ENUM ('EVOLUCION', 'DIAGNOSTICO', 'RECETA', 'INTERCONSULTA');

-- CreateEnum
CREATE TYPE "DentitionType" AS ENUM ('PERMANENTE', 'TEMPORAL', 'MIXTA');

-- CreateEnum
CREATE TYPE "ToothSurface" AS ENUM ('PIEZA_COMPLETA', 'VESTIBULAR', 'LINGUAL_PALATINA', 'MESIAL', 'DISTAL', 'OCLUSAL_INCISAL');

-- CreateEnum
CREATE TYPE "TreatmentPlanStatus" AS ENUM ('BORRADOR', 'PROPUESTO', 'EN_PROCESO', 'COMPLETADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "TreatmentPlanItemStatus" AS ENUM ('PROPUESTO', 'EN_PROCESO', 'COMPLETADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "BudgetStatus" AS ENUM ('BORRADOR', 'APROBADO', 'PARCIALMENTE_PAGADO', 'PAGADO', 'ANULADO');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('EFECTIVO', 'QR', 'TRANSFERENCIA', 'TARJETA');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('REGISTRADO', 'ANULADO');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(180) NOT NULL,
    "role" "Role" NOT NULL,
    "specialty" VARCHAR(120),
    "professional_license" VARCHAR(80),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(255) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "replaced_by_token_id" UUID,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "ci" VARCHAR(32),
    "ci_complement" VARCHAR(16),
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "birth_date" DATE,
    "sex" VARCHAR(20),
    "phone" VARCHAR(32),
    "email" VARCHAR(255),
    "address" VARCHAR(300),
    "guardian_name" VARCHAR(180),
    "guardian_phone" VARCHAR(32),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_medical_profiles" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "allergies" TEXT,
    "chronic_conditions" TEXT,
    "current_medications" TEXT,
    "blood_type" VARCHAR(10),
    "notes" TEXT,
    "change_reason" VARCHAR(300),
    "previous_version_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_medical_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resources" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "ResourceType" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "professional_schedules" (
    "id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "professional_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PROGRAMADA',
    "admin_reason" VARCHAR(250),
    "cancel_reason" VARCHAR(300),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_notes" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "note_type" "ClinicalNoteType" NOT NULL,
    "current_version_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinical_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_note_versions" (
    "id" UUID NOT NULL,
    "clinical_note_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "previous_version_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT NOT NULL,
    "diagnosis_code" VARCHAR(32),
    "prescription_json" JSONB,
    "correction_reason" VARCHAR(300),
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinical_note_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_attachments" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "clinical_note_id" UUID,
    "original_filename" VARCHAR(255) NOT NULL,
    "storage_key" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinical_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "odontograms" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "current_version_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "odontograms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "odontogram_versions" (
    "id" UUID NOT NULL,
    "odontogram_id" UUID NOT NULL,
    "appointment_id" UUID,
    "version_number" INTEGER NOT NULL,
    "previous_version_id" UUID,
    "dentition_type" "DentitionType" NOT NULL DEFAULT 'PERMANENTE',
    "summary_notes" TEXT,
    "correction_reason" VARCHAR(300),
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "odontogram_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "odontogram_tooth_entries" (
    "id" UUID NOT NULL,
    "odontogram_version_id" UUID NOT NULL,
    "tooth_code" VARCHAR(4) NOT NULL,
    "surface" "ToothSurface" NOT NULL,
    "condition_code" VARCHAR(64) NOT NULL,
    "notes" VARCHAR(300),

    CONSTRAINT "odontogram_tooth_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_plans" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "TreatmentPlanStatus" NOT NULL DEFAULT 'BORRADOR',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "treatment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_plan_items" (
    "id" UUID NOT NULL,
    "treatment_plan_id" UUID NOT NULL,
    "tooth_code" VARCHAR(4),
    "surface" "ToothSurface",
    "procedure_name" VARCHAR(200) NOT NULL,
    "estimated_price_bob" DECIMAL(12,2) NOT NULL,
    "status" "TreatmentPlanItemStatus" NOT NULL DEFAULT 'PROPUESTO',
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "treatment_plan_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialty_templates" (
    "id" UUID NOT NULL,
    "specialty_code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "version_number" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "schema_json" JSONB NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "specialty_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultations" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "template_id" UUID NOT NULL,
    "current_version_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultation_versions" (
    "id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "previous_version_id" UUID,
    "answers_json" JSONB NOT NULL,
    "correction_reason" VARCHAR(300),
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultation_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budgets" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "treatment_plan_id" UUID,
    "status" "BudgetStatus" NOT NULL DEFAULT 'BORRADOR',
    "subtotal_bob" DECIMAL(12,2) NOT NULL,
    "discount_bob" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total_bob" DECIMAL(12,2) NOT NULL,
    "paid_total_bob" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "balance_bob" DECIMAL(12,2) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_items" (
    "id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "treatment_plan_item_id" UUID,
    "description" VARCHAR(250) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price_bob" DECIMAL(12,2) NOT NULL,
    "total_bob" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "budget_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "receipt_number" VARCHAR(40) NOT NULL,
    "amount_bob" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" VARCHAR(120),
    "status" "PaymentStatus" NOT NULL DEFAULT 'REGISTRADO',
    "void_reason" VARCHAR(300),
    "voided_by_id" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "received_by_id" UUID NOT NULL,
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_role" VARCHAR(32),
    "action" VARCHAR(80) NOT NULL,
    "module" VARCHAR(50) NOT NULL,
    "resource_type" VARCHAR(80) NOT NULL,
    "resource_id" UUID,
    "patient_id" UUID,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "metadata_json" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_role_is_active_idx" ON "users"("role", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_expires_at_idx" ON "refresh_tokens"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "patients_last_name_first_name_idx" ON "patients"("last_name", "first_name");

-- CreateIndex
CREATE INDEX "patients_phone_idx" ON "patients"("phone");

-- CreateIndex
CREATE INDEX "patient_medical_profiles_patient_id_version_number_idx" ON "patient_medical_profiles"("patient_id", "version_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "patient_medical_profiles_patient_id_version_number_key" ON "patient_medical_profiles"("patient_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "resources_name_key" ON "resources"("name");

-- CreateIndex
CREATE INDEX "professional_schedules_professional_id_day_of_week_idx" ON "professional_schedules"("professional_id", "day_of_week");

-- CreateIndex
CREATE INDEX "appointments_starts_at_ends_at_idx" ON "appointments"("starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "appointments_professional_id_starts_at_idx" ON "appointments"("professional_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_resource_id_starts_at_idx" ON "appointments"("resource_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_patient_id_starts_at_idx" ON "appointments"("patient_id", "starts_at" DESC);

-- CreateIndex
CREATE INDEX "clinical_notes_patient_id_created_at_idx" ON "clinical_notes"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "clinical_notes_appointment_id_idx" ON "clinical_notes"("appointment_id");

-- CreateIndex
CREATE INDEX "clinical_note_versions_clinical_note_id_version_number_idx" ON "clinical_note_versions"("clinical_note_id", "version_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "clinical_note_versions_clinical_note_id_version_number_key" ON "clinical_note_versions"("clinical_note_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_attachments_storage_key_key" ON "clinical_attachments"("storage_key");

-- CreateIndex
CREATE INDEX "clinical_attachments_patient_id_created_at_idx" ON "clinical_attachments"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "odontograms_patient_id_key" ON "odontograms"("patient_id");

-- CreateIndex
CREATE INDEX "odontogram_versions_odontogram_id_version_number_idx" ON "odontogram_versions"("odontogram_id", "version_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "odontogram_versions_odontogram_id_version_number_key" ON "odontogram_versions"("odontogram_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "odontogram_tooth_entries_odontogram_version_id_tooth_code_s_key" ON "odontogram_tooth_entries"("odontogram_version_id", "tooth_code", "surface");

-- CreateIndex
CREATE INDEX "treatment_plans_patient_id_created_at_idx" ON "treatment_plans"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "treatment_plan_items_treatment_plan_id_idx" ON "treatment_plan_items"("treatment_plan_id");

-- CreateIndex
CREATE INDEX "specialty_templates_specialty_code_is_active_idx" ON "specialty_templates"("specialty_code", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "specialty_templates_specialty_code_version_number_key" ON "specialty_templates"("specialty_code", "version_number");

-- CreateIndex
CREATE INDEX "consultations_patient_id_created_at_idx" ON "consultations"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "consultations_appointment_id_idx" ON "consultations"("appointment_id");

-- CreateIndex
CREATE INDEX "consultation_versions_consultation_id_version_number_idx" ON "consultation_versions"("consultation_id", "version_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "consultation_versions_consultation_id_version_number_key" ON "consultation_versions"("consultation_id", "version_number");

-- CreateIndex
CREATE INDEX "budgets_patient_id_status_idx" ON "budgets"("patient_id", "status");

-- CreateIndex
CREATE INDEX "budget_items_budget_id_idx" ON "budget_items"("budget_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_receipt_number_key" ON "payments"("receipt_number");

-- CreateIndex
CREATE INDEX "payments_budget_id_idx" ON "payments"("budget_id");

-- CreateIndex
CREATE INDEX "payments_patient_id_paid_at_idx" ON "payments"("patient_id", "paid_at" DESC);

-- CreateIndex
CREATE INDEX "payments_paid_at_idx" ON "payments"("paid_at");

-- CreateIndex
CREATE INDEX "audit_logs_patient_id_created_at_idx" ON "audit_logs"("patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_module_action_created_at_idx" ON "audit_logs"("module", "action", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_medical_profiles" ADD CONSTRAINT "patient_medical_profiles_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_note_versions" ADD CONSTRAINT "clinical_note_versions_clinical_note_id_fkey" FOREIGN KEY ("clinical_note_id") REFERENCES "clinical_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_attachments" ADD CONSTRAINT "clinical_attachments_clinical_note_id_fkey" FOREIGN KEY ("clinical_note_id") REFERENCES "clinical_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "odontogram_versions" ADD CONSTRAINT "odontogram_versions_odontogram_id_fkey" FOREIGN KEY ("odontogram_id") REFERENCES "odontograms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "odontogram_tooth_entries" ADD CONSTRAINT "odontogram_tooth_entries_odontogram_version_id_fkey" FOREIGN KEY ("odontogram_version_id") REFERENCES "odontogram_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plan_items" ADD CONSTRAINT "treatment_plan_items_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "specialty_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_versions" ADD CONSTRAINT "consultation_versions_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Invariantes de PostgreSQL que Prisma Schema no expresa de forma nativa.
-- Se aplican en la migración inicial al levantar PostgreSQL (Fase 3).
-- ============================================================================

-- 1. Extensión para restricciones de exclusión con rangos de tiempo
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 2. Integridad temporal y anti-solapamiento en agenda (appointments)
ALTER TABLE appointments
  ADD CONSTRAINT chk_appointments_time_order
  CHECK (ends_at > starts_at);

ALTER TABLE appointments
  ADD CONSTRAINT ex_appointments_no_overlap_professional
  EXCLUDE USING gist (
    professional_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status <> 'CANCELADA');

ALTER TABLE appointments
  ADD CONSTRAINT ex_appointments_no_overlap_resource
  EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status <> 'CANCELADA');

-- 3. Unicidad parcial de CI en pacientes (solo cuando CI está presente)
CREATE UNIQUE INDEX uq_patients_ci_complement
  ON patients (ci, COALESCE(ci_complement, ''))
  WHERE ci IS NOT NULL;

-- 4. Reglas de montos no negativos en caja
ALTER TABLE budgets
  ADD CONSTRAINT chk_budgets_amounts_non_negative
  CHECK (
    subtotal_bob >= 0
    AND discount_bob >= 0
    AND total_bob >= 0
    AND paid_total_bob >= 0
    AND balance_bob >= 0
  );

ALTER TABLE payments
  ADD CONSTRAINT chk_payments_amount_positive
  CHECK (amount_bob > 0);

-- 5. Inmutabilidad estricta (append-only) para tablas clínicas versionadas y auditoría
CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es inmutable (append-only): operación % prohibida.', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE TRIGGER trg_immutable_patient_medical_profiles
  BEFORE UPDATE OR DELETE ON patient_medical_profiles
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE TRIGGER trg_immutable_clinical_note_versions
  BEFORE UPDATE OR DELETE ON clinical_note_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE TRIGGER trg_immutable_odontogram_versions
  BEFORE UPDATE OR DELETE ON odontogram_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE TRIGGER trg_immutable_odontogram_tooth_entries
  BEFORE UPDATE OR DELETE ON odontogram_tooth_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE TRIGGER trg_immutable_consultation_versions
  BEFORE UPDATE OR DELETE ON consultation_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();
