import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import { ConsultasController } from './consultas.controller';
import {
  AppendConsultationCorrectionInput,
  ConsultasRepository,
  ConsultationRecord,
  ConsultationVersionRecord,
  ConsultationWithCurrentVersionRecord,
  ConsultationWithTemplateRecord,
  CreateConsultationWithVersionInput,
  CreateTemplateVersionInput,
  FindTemplatesFilter,
  SpecialtyTemplateRecord,
} from './consultas.repository';
import { ConsultasService } from './consultas.service';
import { TemplateSchemaDefinition } from './template-schema.validator';

class InMemoryHttpConsultasRepository {
  readonly templates = new Map<string, SpecialtyTemplateRecord>();
  readonly consultations = new Map<string, ConsultationRecord>();
  readonly versions: ConsultationVersionRecord[] = [];

  async findTemplates(filter: FindTemplatesFilter): Promise<SpecialtyTemplateRecord[]> {
    return Array.from(this.templates.values())
      .filter((t) => {
        if (filter.specialtyCode && t.specialtyCode !== filter.specialtyCode) return false;
        if (filter.isActive !== undefined && t.isActive !== filter.isActive) return false;
        return true;
      })
      .sort((a, b) => {
        const cmp = a.specialtyCode.localeCompare(b.specialtyCode);
        return cmp !== 0 ? cmp : b.versionNumber - a.versionNumber;
      });
  }

  async findTemplateById(templateId: string): Promise<SpecialtyTemplateRecord | null> {
    return this.templates.get(templateId) ?? null;
  }

  async createTemplateVersion(
    input: CreateTemplateVersionInput,
  ): Promise<SpecialtyTemplateRecord> {
    const maxVersion = Array.from(this.templates.values())
      .filter((t) => t.specialtyCode === input.specialtyCode)
      .reduce((max, t) => Math.max(max, t.versionNumber), 0);

    const record: SpecialtyTemplateRecord = {
      id: randomUUID(),
      specialtyCode: input.specialtyCode,
      name: input.name,
      versionNumber: maxVersion + 1,
      isActive: input.isActive,
      schemaJson: structuredClone(input.schemaJson) as unknown as Prisma.JsonValue,
      createdById: input.createdById,
      createdAt: new Date(),
    };
    this.templates.set(record.id, record);
    return record;
  }

  async updateTemplateStatus(
    templateId: string,
    isActive: boolean,
  ): Promise<SpecialtyTemplateRecord> {
    const existing = this.templates.get(templateId)!;
    const updated: SpecialtyTemplateRecord = { ...existing, isActive };
    this.templates.set(templateId, updated);
    return updated;
  }

  async findConsultationsByPatientId(
    patientId: string,
  ): Promise<ConsultationWithCurrentVersionRecord[]> {
    return Array.from(this.consultations.values())
      .filter((c) => c.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((consultation) => {
        const template = this.templates.get(consultation.templateId)!;
        const consultationVersions = this.versions
          .filter((v) => v.consultationId === consultation.id)
          .sort((a, b) => b.versionNumber - a.versionNumber);
        return {
          ...consultation,
          template: {
            id: template.id,
            specialtyCode: template.specialtyCode,
            name: template.name,
            versionNumber: template.versionNumber,
            isActive: template.isActive,
          },
          versionCount: consultationVersions.length,
          currentVersion: consultationVersions[0] ?? null,
        };
      });
  }

  async findConsultationByIdWithTemplate(
    consultationId: string,
  ): Promise<ConsultationWithTemplateRecord | null> {
    const consultation = this.consultations.get(consultationId);
    if (!consultation) return null;
    const template = this.templates.get(consultation.templateId);
    if (!template) return null;
    return { ...consultation, template };
  }

  async findVersionsByConsultationId(
    consultationId: string,
  ): Promise<ConsultationVersionRecord[]> {
    return this.versions
      .filter((v) => v.consultationId === consultationId)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async createConsultationWithFirstVersion(
    input: CreateConsultationWithVersionInput,
  ): Promise<ConsultationWithCurrentVersionRecord> {
    const template = this.templates.get(input.templateId)!;
    const now = new Date();
    const consultationId = randomUUID();
    const versionId = randomUUID();

    const version: ConsultationVersionRecord = {
      id: versionId,
      consultationId,
      versionNumber: 1,
      previousVersionId: null,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: null,
      authorId: input.authorId,
      createdAt: now,
    };

    const consultation: ConsultationRecord = {
      id: consultationId,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      templateId: input.templateId,
      currentVersionId: versionId,
      createdAt: now,
    };

    this.consultations.set(consultationId, consultation);
    this.versions.push(version);

    return {
      ...consultation,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: 1,
      currentVersion: version,
    };
  }

  async appendCorrectionVersion(
    input: AppendConsultationCorrectionInput,
  ): Promise<ConsultationWithCurrentVersionRecord | null> {
    const existing = this.consultations.get(input.consultationId);
    if (!existing) return null;

    const latest = this.versions
      .filter((v) => v.consultationId === input.consultationId)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!latest) return null;

    const version: ConsultationVersionRecord = {
      id: randomUUID(),
      consultationId: input.consultationId,
      versionNumber: latest.versionNumber + 1,
      previousVersionId: latest.id,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
    };

    this.versions.push(version);
    const updatedConsultation: ConsultationRecord = {
      ...existing,
      currentVersionId: version.id,
    };
    this.consultations.set(existing.id, updatedConsultation);

    const template = this.templates.get(existing.templateId)!;
    return {
      ...updatedConsultation,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: version.versionNumber,
      currentVersion: version,
    };
  }
}

const SAMPLE_SCHEMA_V1: TemplateSchemaDefinition = {
  sections: [
    {
      id: 'anamnesis',
      title: 'Anamnesis General',
      fields: [
        {
          key: 'presionArterial',
          label: 'Presión Arterial',
          type: 'text',
          required: true,
        },
        {
          key: 'frecuenciaCardiaca',
          label: 'Frecuencia Cardíaca (lpm)',
          type: 'number',
          required: true,
          min: 30,
          max: 220,
        },
        {
          key: 'requiereSeguimiento',
          label: 'Requiere Seguimiento',
          type: 'boolean',
          required: true,
        },
      ],
    },
  ],
};

describe('Consultas HTTP + RBAC Guards + ValidationPipe (Fase 7)', () => {
  let app: INestApplication;
  let repo: InMemoryHttpConsultasRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: {
    registrarEvento: jest.Mock;
    registrarAccesoClinico: jest.Mock;
  };

  const patientId = '60000000-0000-4000-8000-000000000601';

  const actors: Record<Role, { id: string; role: Role }> = {
    [Role.ADMIN]: { id: '10000000-0000-4000-8000-000000000101', role: Role.ADMIN },
    [Role.ODONTOLOGO]: { id: '10000000-0000-4000-8000-000000000102', role: Role.ODONTOLOGO },
    [Role.MEDICO]: { id: '10000000-0000-4000-8000-000000000103', role: Role.MEDICO },
    [Role.RECEPCION]: { id: '10000000-0000-4000-8000-000000000104', role: Role.RECEPCION },
  };

  const api = () => request(app.getHttpServer());
  const asRole = (req: request.Test, role: Role) => req.set('x-test-role', role);

  beforeAll(async () => {
    repo = new InMemoryHttpConsultasRepository();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ConsultasController],
      providers: [
        ConsultasService,
        { provide: ConsultasRepository, useValue: repo },
        { provide: PacientesService, useValue: pacientesMock },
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
    pacientesMock.requireActive.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('bloquea con 403 Forbidden a RECEPCION en plantillas y consultas, y a ADMIN en consultas clínicas', async () => {
    const fakeTemplateId = randomUUID();
    const fakeConsultationId = randomUUID();

    // RECEPCION bloqueado en plantillas y consultas
    await asRole(api().get('/api/v1/consultas/plantillas'), Role.RECEPCION).expect(403);
    await asRole(api().post('/api/v1/consultas/plantillas'), Role.RECEPCION)
      .send({
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Bloqueada',
        schemaJson: SAMPLE_SCHEMA_V1,
      })
      .expect(403);
    await asRole(
      api().patch(`/api/v1/consultas/plantillas/${fakeTemplateId}/estado`),
      Role.RECEPCION,
    )
      .send({ isActive: false })
      .expect(403);

    for (const forbiddenRole of [Role.RECEPCION, Role.ADMIN]) {
      await asRole(api().get(`/api/v1/consultas/paciente/${patientId}`), forbiddenRole).expect(403);
      await asRole(
        api().get(`/api/v1/consultas/${fakeConsultationId}/versiones`),
        forbiddenRole,
      ).expect(403);
      await asRole(api().post('/api/v1/consultas'), forbiddenRole)
        .send({
          patientId,
          templateId: fakeTemplateId,
          answersJson: {
            presionArterial: '120/80',
            frecuenciaCardiaca: 72,
            requiereSeguimiento: false,
          },
        })
        .expect(403);
      await asRole(
        api().post(`/api/v1/consultas/${fakeConsultationId}/correcciones`),
        forbiddenRole,
      )
        .send({
          correctionReason: 'Bloqueado',
          answersJson: {
            presionArterial: '120/80',
            frecuenciaCardiaca: 72,
            requiereSeguimiento: false,
          },
        })
        .expect(403);
    }
  });

  it('permite a ADMIN crear/gestionar plantillas (201/200) y bloquea gestión a MEDICO/ODONTOLOGO (403)', async () => {
    // MEDICO y ODONTOLOGO no pueden crear ni cambiar estado de plantillas
    for (const clinicalRole of [Role.MEDICO, Role.ODONTOLOGO]) {
      await asRole(api().post('/api/v1/consultas/plantillas'), clinicalRole)
        .send({
          specialtyCode: 'MEDICINA_GENERAL',
          name: 'No permitida',
          schemaJson: SAMPLE_SCHEMA_V1,
        })
        .expect(403);
    }

    // ADMIN crea plantilla v1 => 201
    const createRes = await asRole(api().post('/api/v1/consultas/plantillas'), Role.ADMIN)
      .send({
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Plantilla Medicina General Ficticia',
        schemaJson: SAMPLE_SCHEMA_V1,
      })
      .expect(201);

    expect(createRes.body.versionNumber).toBe(1);
    expect(createRes.body.isActive).toBe(true);
    const templateId = createRes.body.id as string;

    // MEDICO y ODONTOLOGO pueden leer plantillas filtradas => 200
    const medicoList = await asRole(
      api().get('/api/v1/consultas/plantillas?specialtyCode=MEDICINA_GENERAL&isActive=true'),
      Role.MEDICO,
    ).expect(200);
    expect(medicoList.body).toHaveLength(1);
    expect(medicoList.body[0].id).toBe(templateId);

    await asRole(
      api().get('/api/v1/consultas/plantillas?isActive=true'),
      Role.ODONTOLOGO,
    ).expect(200);

    // MEDICO no puede cambiar estado => 403
    await asRole(
      api().patch(`/api/v1/consultas/plantillas/${templateId}/estado`),
      Role.MEDICO,
    )
      .send({ isActive: false })
      .expect(403);

    // ADMIN desactiva y reactiva plantilla => 200
    const offRes = await asRole(
      api().patch(`/api/v1/consultas/plantillas/${templateId}/estado`),
      Role.ADMIN,
    )
      .send({ isActive: false })
      .expect(200);
    expect(offRes.body.isActive).toBe(false);

    const onRes = await asRole(
      api().patch(`/api/v1/consultas/plantillas/${templateId}/estado`),
      Role.ADMIN,
    )
      .send({ isActive: true })
      .expect(200);
    expect(onRes.body.isActive).toBe(true);
  });

  it('permite a MEDICO/ODONTOLOGO crear y corregir consultas dinámicas, rechaza 400 respuestas inválidas y devuelve 404 en DELETE/PUT', async () => {
    // ADMIN crea plantilla activa para prueba
    const tplRes = await asRole(api().post('/api/v1/consultas/plantillas'), Role.ADMIN)
      .send({
        specialtyCode: 'CARDIOLOGIA',
        name: 'Control Cardiológico Ficticio',
        schemaJson: SAMPLE_SCHEMA_V1,
      })
      .expect(201);
    const templateId = tplRes.body.id as string;

    // Falta campo obligatorio presionArterial => 400 con detalle de errores
    const badRes = await asRole(api().post('/api/v1/consultas'), Role.MEDICO)
      .send({
        patientId,
        templateId,
        answersJson: {
          frecuenciaCardiaca: 74,
          requiereSeguimiento: true,
        },
      })
      .expect(400);
    expect(badRes.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'presionArterial', code: 'REQUIRED' }),
      ]),
    );

    // MEDICO registra consulta válida => 201
    const createdRes = await asRole(api().post('/api/v1/consultas'), Role.MEDICO)
      .send({
        patientId,
        templateId,
        answersJson: {
          presionArterial: '122/78',
          frecuenciaCardiaca: 74,
          requiereSeguimiento: true,
        },
      })
      .expect(201);

    const consultationId = createdRes.body.id as string;
    const v1Id = createdRes.body.currentVersion.id as string;
    expect(createdRes.body.currentVersion.versionNumber).toBe(1);
    expect(createdRes.body.template.specialtyCode).toBe('CARDIOLOGIA');
    expect(createdRes.body.template.versionNumber).toBe(1);

    // ODONTOLOGO registra corrección append-only => 201
    const correctedRes = await asRole(
      api().post(`/api/v1/consultas/${consultationId}/correcciones`),
      Role.ODONTOLOGO,
    )
      .send({
        correctionReason: 'Interconsulta odontológica confirma frecuencia basal',
        answersJson: {
          presionArterial: '120/76',
          frecuenciaCardiaca: 70,
          requiereSeguimiento: false,
        },
      })
      .expect(201);

    expect(correctedRes.body.currentVersion.versionNumber).toBe(2);
    expect(correctedRes.body.currentVersion.previousVersionId).toBe(v1Id);

    // Listado e historial => 200
    const listRes = await asRole(
      api().get(`/api/v1/consultas/paciente/${patientId}`),
      Role.MEDICO,
    ).expect(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].currentVersion.versionNumber).toBe(2);

    const historyRes = await asRole(
      api().get(`/api/v1/consultas/${consultationId}/versiones`),
      Role.ODONTOLOGO,
    ).expect(200);
    expect(historyRes.body.versions).toHaveLength(2);
    expect(historyRes.body.versions[0].versionNumber).toBe(1);
    expect(historyRes.body.versions[1].versionNumber).toBe(2);

    // Inmutabilidad HTTP: DELETE y PUT no existen => 404 Not Found
    await asRole(api().delete(`/api/v1/consultas/${consultationId}`), Role.MEDICO).expect(404);
    await asRole(api().delete(`/api/v1/consultas/${consultationId}`), Role.ADMIN).expect(404);
    await asRole(api().put(`/api/v1/consultas/${consultationId}`), Role.MEDICO)
      .send({ answersJson: {} })
      .expect(404);
  });
});
