import { Role } from '@prisma/client';

/**
 * Permisos granulares del sistema (ver ADR-002 y AGENTS.md).
 * Todos los permisos se validan siempre en el backend (denegar por defecto).
 */
export enum Permission {
  USERS_MANAGE = 'users:manage',
  AUDIT_READ = 'audit:read',

  PATIENTS_ADMIN_READ = 'patients:admin:read',
  PATIENTS_ADMIN_WRITE = 'patients:admin:write',
  PATIENTS_MEDICAL_READ = 'patients:medical:read',
  PATIENTS_MEDICAL_WRITE = 'patients:medical:write',

  AGENDA_READ = 'agenda:read',
  AGENDA_WRITE = 'agenda:write',

  CLINICAL_RECORD_READ = 'clinical:read',
  CLINICAL_RECORD_WRITE = 'clinical:write',

  // Separación explícita observación vs modificación para odontograma avanzado (ADR-002)
  ODONTOGRAM_READ = 'odontogram:read',
  ODONTOGRAM_WRITE = 'odontogram:write',
  TREATMENT_PLAN_READ = 'treatment_plan:read',
  TREATMENT_PLAN_WRITE = 'treatment_plan:write',

  CONSULTATIONS_TEMPLATE_MANAGE = 'consultations:template:manage',
  CONSULTATIONS_READ = 'consultations:read',
  CONSULTATIONS_WRITE = 'consultations:write',

  CAJA_READ = 'caja:read',
  CAJA_WRITE = 'caja:write',
  CAJA_VOID = 'caja:void',
}

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = Object.freeze({
  [Role.ADMIN]: Object.freeze([
    Permission.USERS_MANAGE,
    Permission.AUDIT_READ,
    Permission.PATIENTS_ADMIN_READ,
    Permission.PATIENTS_ADMIN_WRITE,
    Permission.AGENDA_READ,
    Permission.AGENDA_WRITE,
    // Profesionales/admins autorizados a observar y modificar el odontograma avanzado (ADR-002)
    Permission.ODONTOGRAM_READ,
    Permission.ODONTOGRAM_WRITE,
    Permission.TREATMENT_PLAN_READ,
    Permission.TREATMENT_PLAN_WRITE,
    Permission.CONSULTATIONS_TEMPLATE_MANAGE,
    Permission.CAJA_READ,
    Permission.CAJA_WRITE,
    Permission.CAJA_VOID,
  ]),
  [Role.ODONTOLOGO]: Object.freeze([
    Permission.PATIENTS_ADMIN_READ,
    Permission.PATIENTS_ADMIN_WRITE,
    Permission.PATIENTS_MEDICAL_READ,
    Permission.PATIENTS_MEDICAL_WRITE,
    Permission.AGENDA_READ,
    Permission.AGENDA_WRITE,
    Permission.CLINICAL_RECORD_READ,
    Permission.CLINICAL_RECORD_WRITE,
    Permission.ODONTOGRAM_READ,
    Permission.ODONTOGRAM_WRITE,
    Permission.TREATMENT_PLAN_READ,
    Permission.TREATMENT_PLAN_WRITE,
    Permission.CONSULTATIONS_READ,
    Permission.CONSULTATIONS_WRITE,
    Permission.CAJA_READ,
    Permission.CAJA_WRITE,
  ]),
  [Role.MEDICO]: Object.freeze([
    Permission.PATIENTS_ADMIN_READ,
    Permission.PATIENTS_ADMIN_WRITE,
    Permission.PATIENTS_MEDICAL_READ,
    Permission.PATIENTS_MEDICAL_WRITE,
    Permission.AGENDA_READ,
    Permission.AGENDA_WRITE,
    Permission.CLINICAL_RECORD_READ,
    Permission.CLINICAL_RECORD_WRITE,
    // Médico puede observar el odontograma (historia unificada), pero no alterarlo
    Permission.ODONTOGRAM_READ,
    Permission.TREATMENT_PLAN_READ,
    Permission.CONSULTATIONS_READ,
    Permission.CONSULTATIONS_WRITE,
    Permission.CAJA_READ,
    Permission.CAJA_WRITE,
  ]),
  // RECEPCION NUNCA tiene acceso a notas clínicas, alergias, consultas ni odontograma
  [Role.RECEPCION]: Object.freeze([
    Permission.PATIENTS_ADMIN_READ,
    Permission.PATIENTS_ADMIN_WRITE,
    Permission.AGENDA_READ,
    Permission.AGENDA_WRITE,
    Permission.CAJA_READ,
    Permission.CAJA_WRITE,
  ]),
});

export interface RoleCapabilities {
  canReadOdontogram: boolean;
  canModifyOdontogram: boolean;
  canReadClinicalRecords: boolean;
  canWriteClinicalRecords: boolean;
  canReadMedicalProfile: boolean;
  canManageUsers: boolean;
  canReadAudit: boolean;
}

export function getPermissionsForRole(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return getPermissionsForRole(role).includes(permission);
}

export function canModifyOdontogram(role: Role): boolean {
  return hasPermission(role, Permission.ODONTOGRAM_WRITE);
}

export function getRoleCapabilities(role: Role): RoleCapabilities {
  return {
    canReadOdontogram: hasPermission(role, Permission.ODONTOGRAM_READ),
    canModifyOdontogram: hasPermission(role, Permission.ODONTOGRAM_WRITE),
    canReadClinicalRecords: hasPermission(role, Permission.CLINICAL_RECORD_READ),
    canWriteClinicalRecords: hasPermission(role, Permission.CLINICAL_RECORD_WRITE),
    canReadMedicalProfile: hasPermission(role, Permission.PATIENTS_MEDICAL_READ),
    canManageUsers: hasPermission(role, Permission.USERS_MANAGE),
    canReadAudit: hasPermission(role, Permission.AUDIT_READ),
  };
}
