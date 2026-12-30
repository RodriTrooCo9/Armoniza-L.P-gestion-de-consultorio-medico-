import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import {
  MedicalProfileRecord,
  PacientesRepository,
  PatientAdminRecord,
} from './pacientes.repository';
import { PacientesService, PatientActor } from './pacientes.service';

describe('PacientesService (Fase 5)', () => {
  const receptionActor: PatientActor = {
    id: '11111111-1111-4111-8111-111111111111',
    role: Role.RECEPCION,
  };
  const adminActor: PatientActor = {
    id: '22222222-2222-4222-8222-222222222222',
    role: Role.ADMIN,
  };
  const dentistActor: PatientActor = {
    id: '33333333-3333-4333-8333-333333333333',
    role: Role.ODONTOLOGO,
  };
  const doctorActor: PatientActor = {
    id: '44444444-4444-4444-8444-444444444444',
    role: Role.MEDICO,
  };

  const patientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const profileV1Id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const profileV2Id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  function makePatient(overrides: Partial<PatientAdminRecord> = {}): PatientAdminRecord {
    return {
      id: patientId,
      ci: '7894561',
      ciComplement: '1A',
      firstName: 'Mateo',
      lastName: 'Quispe Ficticio',
      birthDate: new Date('1996-05-12T00:00:00.000Z'),
      sex: 'M',
      phone: '70123456',
      email: 'mateo.ficticio@example.test',
      address: 'Av. Arce 456, La Paz',
      guardianName: null,
      guardianPhone: null,
      isActive: true,
      createdAt: new Date('2026-01-10T12:00:00.000Z'),
      updatedAt: new Date('2026-01-10T12:00:00.000Z'),
      ...overrides,
    };
  }

  function makeMedicalProfile(
    overrides: Partial<MedicalProfileRecord> = {},
  ): MedicalProfileRecord {
    return {
      id: profileV1Id,
      patientId,
      versionNumber: 1,
      allergies: 'Penicilina',
      chronicConditions: 'Asma leve',
      currentMedications: 'Salbutamol inhalador',
      bloodType: 'O+',
      notes: 'Antecedente ficticio inicial',
      changeReason: 'Registro inicial',
      previousVersionId: null,
      createdById: dentistActor.id,
      createdAt: new Date('2026-01-11T10:00:00.000Z'),
      ...overrides,
    };
  }

  function makeAuditMock() {
    return {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditoriaService;
  }

  describe('requireActive (compatibilidad entre módulos)', () => {
    it('resuelve cuando el paciente existe y está activo', async () => {
      const repo = {
        isActive: jest.fn().mockResolvedValue({ id: patientId }),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      await expect(service.requireActive(patientId)).resolves.toBeUndefined();
    });

    it('lanza NotFoundException para paciente inactivo, inexistente o UUID inválido', async () => {
      const repo = {
        isActive: jest.fn().mockResolvedValue(null),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      await expect(service.requireActive(patientId)).rejects.toThrow(NotFoundException);
      await expect(service.requireActive('no-es-uuid')).rejects.toThrow(NotFoundException);
    });
  });

  describe('CRUD administrativo y unicidad parcial de CI', () => {
    it('crea un paciente con CI, complemento normalizado y tutor, y registra PACIENTE_CREADO', async () => {
      const created = makePatient({
        ci: '9123456',
        ciComplement: '1B',
        guardianName: 'Rosa Ficticia',
        guardianPhone: '76543210',
      });
      const repo = {
        findByCiAndComplement: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(created),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const result = await service.create(receptionActor, {
        ci: ' 9123456 ',
        ciComplement: ' 1b ',
        firstName: ' Mateo ',
        lastName: ' Quispe Ficticio ',
        guardianName: 'Rosa Ficticia',
        guardianPhone: '76543210',
      });

      expect(repo.findByCiAndComplement).toHaveBeenCalledWith('9123456', '1B');
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ci: '9123456',
          ciComplement: '1B',
          firstName: 'Mateo',
          lastName: 'Quispe Ficticio',
          guardianName: 'Rosa Ficticia',
        }),
      );
      expect(result.ciComplement).toBe('1B');
      expect((result as unknown as Record<string, unknown>).medicalProfile).toBeUndefined();
      expect(audit.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PACIENTE_CREADO',
          module: 'pacientes',
          resourceType: 'PATIENT',
          resourceId: created.id,
          patientId: created.id,
          actor: receptionActor,
        }),
      );
    });

    it('rechaza CI + complemento duplicado con ConflictException', async () => {
      const repo = {
        findByCiAndComplement: jest.fn().mockResolvedValue({ id: 'existing-id' }),
        create: jest.fn(),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      await expect(
        service.create(receptionActor, {
          ci: '7894561',
          ciComplement: '1A',
          firstName: 'Duplicado',
          lastName: 'Ficticio',
        }),
      ).rejects.toThrow(ConflictException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('convierte error P2002 de Prisma en ConflictException ante concurrencia de CI', async () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.5.0',
      });
      const repo = {
        findByCiAndComplement: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockRejectedValue(p2002),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      await expect(
        service.create(receptionActor, {
          ci: '7894561',
          firstName: 'Carrera',
          lastName: 'Ficticia',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rechaza complemento de CI sin número de CI', async () => {
      const repo = {
        findByCiAndComplement: jest.fn(),
        create: jest.fn(),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      await expect(
        service.create(receptionActor, {
          ciComplement: '1A',
          firstName: 'Sin',
          lastName: 'Carnet',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('desactiva lógicamente al paciente y audita PACIENTE_DESACTIVADO', async () => {
      const existing = makePatient({ isActive: true });
      const deactivated = makePatient({ isActive: false });
      const repo = {
        findById: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue(deactivated),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const updated = await service.update(adminActor, patientId, { isActive: false });

      expect(updated.isActive).toBe(false);
      expect(audit.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PACIENTE_DESACTIVADO',
          module: 'pacientes',
          resourceType: 'PATIENT',
          resourceId: patientId,
          patientId,
          metadata: expect.objectContaining({
            previousActive: true,
            newActive: false,
          }),
        }),
      );
    });

    it('actualiza datos de contacto y audita PACIENTE_ACTUALIZADO', async () => {
      const existing = makePatient({ phone: '70123456' });
      const updatedRecord = makePatient({ phone: '79998888' });
      const repo = {
        findById: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue(updatedRecord),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const result = await service.update(receptionActor, patientId, { phone: '79998888' });

      expect(result.phone).toBe('79998888');
      expect(audit.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PACIENTE_ACTUALIZADO',
          patientId,
        }),
      );
    });

    it('limita paginación de listado a máximo 100 y retorna solo campos administrativos', async () => {
      const repo = {
        findMany: jest.fn().mockResolvedValue({ items: [makePatient()], total: 1 }),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      const page = await service.list({ q: 'Quispe', limit: 500, offset: -5 });

      expect(repo.findMany).toHaveBeenCalledWith({
        q: 'Quispe',
        isActive: undefined,
        limit: 100,
        offset: 0,
      });
      expect(page.limit).toBe(100);
      expect(page.offset).toBe(0);
      expect(page.items).toHaveLength(1);
      expect('medicalProfile' in page.items[0]).toBe(false);
    });
  });

  describe('Separación de DTO por rol en getById (CU-02)', () => {
    it('RECEPCION y ADMIN nunca reciben medicalProfile ni disparan lectura clínica', async () => {
      const repo = {
        findById: jest.fn().mockResolvedValue(makePatient()),
        findLatestMedicalProfile: jest.fn().mockResolvedValue(makeMedicalProfile()),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      for (const actor of [receptionActor, adminActor]) {
        const res = await service.getById(actor, patientId, { includeMedicalProfile: true });
        expect('medicalProfile' in res).toBe(false);
        expect('allergies' in res).toBe(false);
      }

      expect(repo.findLatestMedicalProfile).not.toHaveBeenCalled();
      expect(audit.registrarAccesoClinico).not.toHaveBeenCalled();
    });

    it('ODONTOLOGO y MEDICO reciben medicalProfile y registran PATIENT_MEDICAL_PROFILE_READ', async () => {
      const profile = makeMedicalProfile();
      const repo = {
        findById: jest.fn().mockResolvedValue(makePatient()),
        findLatestMedicalProfile: jest.fn().mockResolvedValue(profile),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const res = await service.getById(dentistActor, patientId);

      expect('medicalProfile' in res).toBe(true);
      if ('medicalProfile' in res) {
        expect(res.medicalProfile?.allergies).toBe('Penicilina');
        expect(res.medicalProfile?.versionNumber).toBe(1);
      }
      expect(audit.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PATIENT_MEDICAL_PROFILE_READ',
          module: 'pacientes',
          resourceType: 'PATIENT_MEDICAL_PROFILE',
          resourceId: profile.id,
          patientId,
          actor: dentistActor,
        }),
      );
    });
  });

  describe('Perfil médico versionado append-only (RF-07)', () => {
    it('crea nueva versión enlazada a la anterior y registra PATIENT_MEDICAL_PROFILE_CREATED', async () => {
      const v2 = makeMedicalProfile({
        id: profileV2Id,
        versionNumber: 2,
        previousVersionId: profileV1Id,
        allergies: 'Penicilina y látex',
        changeReason: 'Se reportó alergia al látex',
        createdById: doctorActor.id,
      });
      const repo = {
        findById: jest.fn().mockResolvedValue(makePatient({ isActive: true })),
        appendMedicalProfileVersion: jest.fn().mockResolvedValue(v2),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const created = await service.createMedicalProfileVersion(doctorActor, patientId, {
        allergies: 'Penicilina y látex',
        bloodType: 'o+',
        changeReason: 'Se reportó alergia al látex',
      });

      expect(repo.appendMedicalProfileVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          patientId,
          allergies: 'Penicilina y látex',
          bloodType: 'O+',
          changeReason: 'Se reportó alergia al látex',
          createdById: doctorActor.id,
        }),
      );
      expect(created.versionNumber).toBe(2);
      expect(created.previousVersionId).toBe(profileV1Id);
      expect(audit.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PATIENT_MEDICAL_PROFILE_CREATED',
          module: 'pacientes',
          resourceType: 'PATIENT_MEDICAL_PROFILE',
          resourceId: profileV2Id,
          patientId,
          actor: doctorActor,
        }),
      );
    });

    it('rechaza acceso de RECEPCION y ADMIN en capa de servicio (defensa en profundidad)', async () => {
      const repo = {
        findById: jest.fn(),
        findLatestMedicalProfile: jest.fn(),
        findMedicalProfileHistory: jest.fn(),
        appendMedicalProfileVersion: jest.fn(),
      } as unknown as PacientesRepository;
      const service = new PacientesService(repo, makeAuditMock());

      for (const actor of [receptionActor, adminActor]) {
        await expect(service.getLatestMedicalProfile(actor, patientId)).rejects.toThrow(
          ForbiddenException,
        );
        await expect(service.getMedicalProfileHistory(actor, patientId)).rejects.toThrow(
          ForbiddenException,
        );
        await expect(
          service.createMedicalProfileVersion(actor, patientId, { allergies: 'Ninguna' }),
        ).rejects.toThrow(ForbiddenException);
      }
    });

    it('consulta última versión e historial completo auditando ambos accesos clínicos', async () => {
      const v2 = makeMedicalProfile({
        id: profileV2Id,
        versionNumber: 2,
        previousVersionId: profileV1Id,
      });
      const v1 = makeMedicalProfile();
      const repo = {
        findById: jest.fn().mockResolvedValue(makePatient()),
        findLatestMedicalProfile: jest.fn().mockResolvedValue(v2),
        findMedicalProfileHistory: jest.fn().mockResolvedValue([v2, v1]),
      } as unknown as PacientesRepository;
      const audit = makeAuditMock();
      const service = new PacientesService(repo, audit);

      const latest = await service.getLatestMedicalProfile(dentistActor, patientId);
      const history = await service.getMedicalProfileHistory(doctorActor, patientId);

      expect(latest?.versionNumber).toBe(2);
      expect(history.map((v) => v.versionNumber)).toEqual([2, 1]);
      expect(audit.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PATIENT_MEDICAL_PROFILE_READ',
          resourceId: profileV2Id,
          patientId,
        }),
      );
      expect(audit.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PATIENT_MEDICAL_PROFILE_HISTORY_READ',
          patientId,
          metadata: { versionsReturned: 2 },
        }),
      );
    });
  });
});
