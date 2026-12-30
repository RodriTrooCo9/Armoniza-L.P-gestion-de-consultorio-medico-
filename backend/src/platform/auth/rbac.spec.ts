import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import {
  canModifyOdontogram,
  getRoleCapabilities,
  hasPermission,
  Permission,
} from './permissions';
import { PERMISSIONS_KEY, ROLES_KEY } from './rbac.decorators';
import { PermissionsGuard, RolesGuard } from './rbac.guards';

function mockContext(user?: { id: string; role: Role }): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RBAC y Permisos Granulares (Fase 4 + ADR-002)', () => {
  describe('Matriz de permisos por rol', () => {
    it('RECEPCION nunca tiene acceso a notas clínicas, alergias, odontograma, consultas ni auditoría', () => {
      const forbiddenForReception: Permission[] = [
        Permission.CLINICAL_RECORD_READ,
        Permission.CLINICAL_RECORD_WRITE,
        Permission.PATIENTS_MEDICAL_READ,
        Permission.PATIENTS_MEDICAL_WRITE,
        Permission.ODONTOGRAM_READ,
        Permission.ODONTOGRAM_WRITE,
        Permission.TREATMENT_PLAN_READ,
        Permission.TREATMENT_PLAN_WRITE,
        Permission.CONSULTATIONS_READ,
        Permission.CONSULTATIONS_WRITE,
        Permission.CONSULTATIONS_TEMPLATE_MANAGE,
        Permission.AUDIT_READ,
        Permission.USERS_MANAGE,
        Permission.CAJA_VOID,
      ];

      for (const perm of forbiddenForReception) {
        expect(hasPermission(Role.RECEPCION, perm)).toBe(false);
      }

      // Sí tiene acceso operativo administrativo
      expect(hasPermission(Role.RECEPCION, Permission.PATIENTS_ADMIN_READ)).toBe(true);
      expect(hasPermission(Role.RECEPCION, Permission.AGENDA_WRITE)).toBe(true);
      expect(hasPermission(Role.RECEPCION, Permission.CAJA_WRITE)).toBe(true);
    });

    it('Odontograma avanzado: solo ADMIN y ODONTOLOGO pueden modificar; MEDICO solo observa', () => {
      expect(canModifyOdontogram(Role.ADMIN)).toBe(true);
      expect(canModifyOdontogram(Role.ODONTOLOGO)).toBe(true);
      expect(canModifyOdontogram(Role.MEDICO)).toBe(false);
      expect(canModifyOdontogram(Role.RECEPCION)).toBe(false);

      expect(hasPermission(Role.MEDICO, Permission.ODONTOGRAM_READ)).toBe(true);
      expect(hasPermission(Role.MEDICO, Permission.ODONTOGRAM_WRITE)).toBe(false);

      const medicoCaps = getRoleCapabilities(Role.MEDICO);
      expect(medicoCaps.canReadOdontogram).toBe(true);
      expect(medicoCaps.canModifyOdontogram).toBe(false);

      const odontoCaps = getRoleCapabilities(Role.ODONTOLOGO);
      expect(odontoCaps.canReadOdontogram).toBe(true);
      expect(odontoCaps.canModifyOdontogram).toBe(true);
    });

    it('Auditoría y gestión de usuarios son exclusivas de ADMIN', () => {
      expect(hasPermission(Role.ADMIN, Permission.AUDIT_READ)).toBe(true);
      expect(hasPermission(Role.ADMIN, Permission.USERS_MANAGE)).toBe(true);

      for (const role of [Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION]) {
        expect(hasPermission(role, Permission.AUDIT_READ)).toBe(false);
        expect(hasPermission(role, Permission.USERS_MANAGE)).toBe(false);
      }
    });
  });

  describe('RolesGuard y PermissionsGuard', () => {
    it('RolesGuard rechaza con 403 Forbidden si el rol no coincide', () => {
      const reflector = {
        getAllAndOverride: jest.fn((key: unknown) => {
          if (key === ROLES_KEY) return [Role.ADMIN];
          return undefined;
        }),
      } as unknown as Reflector;

      const guard = new RolesGuard(reflector);

      expect(() =>
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000001', role: Role.RECEPCION })),
      ).toThrow(ForbiddenException);

      expect(
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000002', role: Role.ADMIN })),
      ).toBe(true);
    });

    it('PermissionsGuard bloquea ODONTOGRAM_WRITE para MEDICO y RECEPCION, y permite a ODONTOLOGO y ADMIN', () => {
      const reflector = {
        getAllAndOverride: jest.fn((key: unknown) => {
          if (key === PERMISSIONS_KEY) return [Permission.ODONTOGRAM_WRITE];
          return undefined;
        }),
      } as unknown as Reflector;

      const guard = new PermissionsGuard(reflector);

      expect(() =>
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000003', role: Role.MEDICO })),
      ).toThrow(ForbiddenException);

      expect(() =>
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000004', role: Role.RECEPCION })),
      ).toThrow(ForbiddenException);

      expect(
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000005', role: Role.ODONTOLOGO })),
      ).toBe(true);

      expect(
        guard.canActivate(mockContext({ id: '00000000-0000-4000-8000-000000000006', role: Role.ADMIN })),
      ).toBe(true);
    });
  });
});
