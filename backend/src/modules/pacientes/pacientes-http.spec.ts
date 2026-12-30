import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesController } from './pacientes.controller';
import {
  AppendMedicalProfileInput,
  CreatePatientRecordInput,
  FindPatientsFilter,
  MedicalProfileRecord,
  PacientesRepository,
  PatientAdminRecord,
  UpdatePatientRecordInput,
} from './pacientes.repository';
import { PacientesService } from './pacientes.service';

class InMemoryPacientesRepository {
  readonly patients = new Map<string, PatientAdminRecord>();
  readonly profiles: MedicalProfileRecord[] = [];

  async isActive(id: string) {
    const p = this.patients.get(id);
    return p && p.isActive ? { id: p.id } : null;
  }

  async findById(id: string) {
    return this.patients.get(id) ?? null;
  }

  async findMany(filter: FindPatientsFilter) {
    let list = Array.from(this.patients.values());

    if (filter.isActive !== undefined) {
      list = list.filter((p) => p.isActive === filter.isActive);
    }

    const q = filter.q?.trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      list = list.filter((p) =>
        tokens.every((token) =>
          [p.firstName, p.lastName, p.ci ?? '', p.phone ?? ''].some((field) =>
            field.toLowerCase().includes(token),
          ),
        ),
      );
    }

    list.sort((a, b) => a.lastName.localeCompare(b.lastName));
    return {
      items: list.slice(filter.offset, filter.offset + filter.limit),
      total: list.length,
    };
  }

  async findByCiAndComplement(ci: string, ciComplement: string | null, excludeId?: string) {
    for (const p of this.patients.values()) {
      if (excludeId && p.id === excludeId) continue;
      if (p.ci === ci && (p.ciComplement ?? '') === (ciComplement ?? '')) {
        return { id: p.id };
      }
    }
    return null;
  }

  async create(data: CreatePatientRecordInput): Promise<PatientAdminRecord> {
    const now = new Date();
    const record: PatientAdminRecord = {
      id: randomUUID(),
      ...data,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.patients.set(record.id, record);
    return record;
  }

  async update(id: string, data: UpdatePatientRecordInput): Promise<PatientAdminRecord> {
    const existing = this.patients.get(id)!;
    const updated: PatientAdminRecord = {
      ...existing,
      ...data,
      updatedAt: new Date(),
    };
    this.patients.set(id, updated);
    return updated;
  }

  async findLatestMedicalProfile(patientId: string): Promise<MedicalProfileRecord | null> {
    const versions = this.profiles
      .filter((p) => p.patientId === patientId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return versions[0] ?? null;
  }

  async findMedicalProfileHistory(patientId: string): Promise<MedicalProfileRecord[]> {
    return this.profiles
      .filter((p) => p.patientId === patientId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async appendMedicalProfileVersion(
    input: AppendMedicalProfileInput,
  ): Promise<MedicalProfileRecord> {
    const latest = await this.findLatestMedicalProfile(input.patientId);
    const created: MedicalProfileRecord = {
      id: randomUUID(),
      patientId: input.patientId,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      previousVersionId: latest?.id ?? null,
      allergies: input.allergies,
      chronicConditions: input.chronicConditions,
      currentMedications: input.currentMedications,
      bloodType: input.bloodType,
      notes: input.notes,
      changeReason: input.changeReason,
      createdById: input.createdById,
      createdAt: new Date(),
    };
    this.profiles.push(created);
    return created;
  }
}

describe('Pacientes HTTP + RBAC Guards + ValidationPipe (Fase 5)', () => {
  let app: INestApplication;
  let repo: InMemoryPacientesRepository;
  let auditMock: { registrarEvento: jest.Mock; registrarAccesoClinico: jest.Mock };

  const actors: Record<Role, { id: string; role: Role }> = {
    [Role.ADMIN]: { id: '10000000-0000-4000-8000-000000000001', role: Role.ADMIN },
    [Role.ODONTOLOGO]: { id: '10000000-0000-4000-8000-000000000002', role: Role.ODONTOLOGO },
    [Role.MEDICO]: { id: '10000000-0000-4000-8000-000000000003', role: Role.MEDICO },
    [Role.RECEPCION]: { id: '10000000-0000-4000-8000-000000000004', role: Role.RECEPCION },
  };

  const api = () => request(app.getHttpServer());
  const asRole = (req: request.Test, role: Role) => req.set('x-test-role', role);

  beforeAll(async () => {
    repo = new InMemoryPacientesRepository();
    auditMock = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [PacientesController],
      providers: [
        PacientesService,
        { provide: PacientesRepository, useValue: repo },
        { provide: AuditoriaService, useValue: auditMock },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(
      (
        req: { headers: Record<string, string | undefined>; user?: { id: string; role: Role } },
        _res: unknown,
        next: () => void,
      ) => {
        const headerRole = req.headers['x-test-role'] as Role | undefined;
        if (headerRole && actors[headerRole]) {
          req.user = actors[headerRole];
        }
        next();
      },
    );
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    auditMock.registrarEvento.mockClear();
    auditMock.registrarAccesoClinico.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('permite alta administrativa, búsqueda y validación de unicidad CI + complemento (409)', async () => {
    const createRes = await asRole(api().post('/api/v1/pacientes'), Role.RECEPCION)
      .send({
        ci: '6543210',
        ciComplement: '1a',
        firstName: 'Camila',
        lastName: 'Vargas Ficticia',
        phone: '71112222',
        guardianName: 'Jorge Vargas',
        guardianPhone: '73334444',
      })
      .expect(201);

    expect(createRes.body.ci).toBe('6543210');
    expect(createRes.body.ciComplement).toBe('1A');
    expect('medicalProfile' in createRes.body).toBe(false);
    expect(auditMock.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PACIENTE_CREADO', patientId: createRes.body.id }),
    );

    // Duplicado exacto de (ci, ciComplement) => 409 Conflict
    await asRole(api().post('/api/v1/pacientes'), Role.RECEPCION)
      .send({
        ci: '6543210',
        ciComplement: '1A',
        firstName: 'Otra',
        lastName: 'Persona',
      })
      .expect(409);

    // Campos clínicos no permitidos en DTO administrativo => 400 por forbidNonWhitelisted
    await asRole(api().post('/api/v1/pacientes'), Role.RECEPCION)
      .send({
        firstName: 'Invalido',
        lastName: 'Ficticio',
        allergies: 'Penicilina',
      })
      .expect(400);

    // Búsqueda paginada devuelve solo campos administrativos
    const listRes = await asRole(api().get('/api/v1/pacientes'), Role.RECEPCION)
      .query({ q: '6543210', isActive: 'true', limit: '10', offset: '0' })
      .expect(200);

    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].firstName).toBe('Camila');
    expect('medicalProfile' in listRes.body.items[0]).toBe(false);

    // Límite mayor a 100 rechazado por ValidationPipe
    await asRole(api().get('/api/v1/pacientes'), Role.RECEPCION)
      .query({ limit: '101' })
      .expect(400);
  });

  it('separa DTO en GET /pacientes/:id y bloquea /perfil-medico con 403 para RECEPCION y ADMIN', async () => {
    const patient = (
      await asRole(api().post('/api/v1/pacientes'), Role.RECEPCION)
        .send({
          ci: '7778889',
          firstName: 'Diego',
          lastName: 'Torrico Ficticio',
          phone: '74445555',
        })
        .expect(201)
    ).body;

    // RECEPCION y ADMIN reciben 403 en endpoints de perfil médico
    for (const role of [Role.RECEPCION, Role.ADMIN]) {
      await asRole(api().get(`/api/v1/pacientes/${patient.id}/perfil-medico`), role).expect(403);
      await asRole(
        api().get(`/api/v1/pacientes/${patient.id}/perfil-medico/historial`),
        role,
      ).expect(403);
      await asRole(api().post(`/api/v1/pacientes/${patient.id}/perfil-medico`), role)
        .send({ allergies: 'No autorizado' })
        .expect(403);
    }

    // ODONTOLOGO crea versión 1 del perfil médico
    const v1 = (
      await asRole(api().post(`/api/v1/pacientes/${patient.id}/perfil-medico`), Role.ODONTOLOGO)
        .send({
          allergies: 'Alergia a sulfas',
          bloodType: 'a+',
          changeReason: 'Evaluación inicial',
        })
        .expect(201)
    ).body;

    expect(v1.versionNumber).toBe(1);
    expect(v1.previousVersionId).toBeNull();
    expect(v1.bloodType).toBe('A+');
    expect(v1.createdById).toBe(actors[Role.ODONTOLOGO].id);
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PATIENT_MEDICAL_PROFILE_CREATED',
        resourceId: v1.id,
        patientId: patient.id,
      }),
    );

    // MEDICO crea versión 2 append-only enlazada a versión 1
    const v2 = (
      await asRole(api().post(`/api/v1/pacientes/${patient.id}/perfil-medico`), Role.MEDICO)
        .send({
          allergies: 'Alergia a sulfas y penicilina',
          chronicConditions: 'Rinitis alérgica',
          bloodType: 'A+',
          changeReason: 'Actualización en consulta médica',
        })
        .expect(201)
    ).body;

    expect(v2.versionNumber).toBe(2);
    expect(v2.previousVersionId).toBe(v1.id);
    expect(v2.createdById).toBe(actors[Role.MEDICO].id);

    auditMock.registrarAccesoClinico.mockClear();

    // RECEPCION en GET /pacientes/:id recibe CERO campos clínicos (aun con query param)
    const receptionDetail = (
      await asRole(api().get(`/api/v1/pacientes/${patient.id}`), Role.RECEPCION)
        .query({ includeMedicalProfile: 'true' })
        .expect(200)
    ).body;

    expect(receptionDetail.id).toBe(patient.id);
    expect('medicalProfile' in receptionDetail).toBe(false);
    expect('allergies' in receptionDetail).toBe(false);
    expect('chronicConditions' in receptionDetail).toBe(false);
    expect(auditMock.registrarAccesoClinico).not.toHaveBeenCalled();

    // ADMIN en GET /pacientes/:id también recibe solo DTO administrativo
    const adminDetail = (
      await asRole(api().get(`/api/v1/pacientes/${patient.id}`), Role.ADMIN).expect(200)
    ).body;
    expect('medicalProfile' in adminDetail).toBe(false);
    expect(auditMock.registrarAccesoClinico).not.toHaveBeenCalled();

    // ODONTOLOGO en GET /pacientes/:id recibe última versión (v2) y audita lectura clínica
    const dentistDetail = (
      await asRole(api().get(`/api/v1/pacientes/${patient.id}`), Role.ODONTOLOGO).expect(200)
    ).body;

    expect(dentistDetail.medicalProfile.id).toBe(v2.id);
    expect(dentistDetail.medicalProfile.versionNumber).toBe(2);
    expect(dentistDetail.medicalProfile.allergies).toBe('Alergia a sulfas y penicilina');
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PATIENT_MEDICAL_PROFILE_READ',
        resourceId: v2.id,
        patientId: patient.id,
      }),
    );

    // MEDICO consulta /perfil-medico y /perfil-medico/historial
    const latestRes = (
      await asRole(api().get(`/api/v1/pacientes/${patient.id}/perfil-medico`), Role.MEDICO).expect(
        200,
      )
    ).body;
    expect(latestRes.versionNumber).toBe(2);

    const historyRes = (
      await asRole(
        api().get(`/api/v1/pacientes/${patient.id}/perfil-medico/historial`),
        Role.MEDICO,
      ).expect(200)
    ).body;
    expect(historyRes).toHaveLength(2);
    expect(historyRes.map((item: { versionNumber: number }) => item.versionNumber)).toEqual([2, 1]);
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PATIENT_MEDICAL_PROFILE_HISTORY_READ',
        patientId: patient.id,
      }),
    );
  });

  it('soporta actualización, desactivación lógica y no expone borrado físico (DELETE)', async () => {
    const patient = (
      await asRole(api().post('/api/v1/pacientes'), Role.ADMIN)
        .send({
          firstName: 'Elena',
          lastName: 'Condori Ficticia',
          phone: '75556666',
        })
        .expect(201)
    ).body;

    const updated = (
      await asRole(api().patch(`/api/v1/pacientes/${patient.id}`), Role.RECEPCION)
        .send({ phone: '76667777' })
        .expect(200)
    ).body;
    expect(updated.phone).toBe('76667777');
    expect(auditMock.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PACIENTE_ACTUALIZADO', patientId: patient.id }),
    );

    const deactivated = (
      await asRole(api().patch(`/api/v1/pacientes/${patient.id}`), Role.ADMIN)
        .send({ isActive: false })
        .expect(200)
    ).body;
    expect(deactivated.isActive).toBe(false);
    expect(auditMock.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PACIENTE_DESACTIVADO', patientId: patient.id }),
    );

    // No existe endpoint DELETE físico
    await asRole(api().delete(`/api/v1/pacientes/${patient.id}`), Role.ADMIN).expect(404);
  });
});
