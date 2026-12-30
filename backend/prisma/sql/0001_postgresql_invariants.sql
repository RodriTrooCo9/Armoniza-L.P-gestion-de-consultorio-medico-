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
