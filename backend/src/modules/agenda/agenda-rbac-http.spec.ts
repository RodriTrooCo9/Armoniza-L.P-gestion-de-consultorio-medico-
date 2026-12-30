import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, ResourceType, Role } from '@prisma/client';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuthService } from '../auth-usuarios/auth.service';
import { PacientesService } from '../pacientes/pacientes.module';
import { AgendaController, AgendaStaffGuard } from './agenda.controller';
import { AgendaRepository } from './agenda.repository';
import { AgendaService } from './agenda.service';

describe('Agenda HTTP RBAC y validación (Fase 5)', () => {
  let app: INestApplication;
  const professionalId = '33333333-3333-4333-8333-333333333333';
  const resourceId = '44444444-4444-4444-8444-444444444444';
  const patientId = '55555555-5555-4555-8555-555555555555';
  const appointmentId = '66666666-6666-4666-8666-666666666666';
  const scheduleId = '77777777-7777-4777-8777-777777777777';

  const actors: Record<Role, { id: string; role: Role }> = {
    [Role.ADMIN]: { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN },
    [Role.ODONTOLOGO]: { id: '22222222-2222-4222-8222-222222222222', role: Role.ODONTOLOGO },
    [Role.MEDICO]: { id: '33333333-3333-4333-8333-333333333333', role: Role.MEDICO },
    [Role.RECEPCION]: { id: '44444444-4444-4444-8444-444444444444', role: Role.RECEPCION },
  };

  const sampleResource = {
    id: resourceId,
    name: 'Sillón Ficticio A',
    type: ResourceType.SILLON,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const sampleSchedule = {
    id: scheduleId,
    professionalId,
    dayOfWeek: 4,
    startTime: '08:00',
    endTime: '12:00',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const sampleAppointmentRecord = {
    id: appointmentId,
    patientId,
    professionalId,
    resourceId,
    startsAt: new Date('2040-01-12T14:00:00.000Z'),
    endsAt: new Date('2040-01-12T14:30:00.000Z'),
    status: AppointmentStatus.PROGRAMADA,
    adminReason: 'Control ficticio',
    cancelReason: null,
    createdById: actors[Role.RECEPCION].id,
    createdAt: new Date('2040-01-01T00:00:00.000Z'),
    updatedAt: new Date('2040-01-01T00:00:00.000Z'),
  };

  const sampleAppointmentSummary = {
    id: appointmentId,
    patientId,
    professionalId,
    resourceId,
    startsAt: new Date('2040-01-12T14:00:00.000Z'),
    endsAt: new Date('2040-01-12T14:30:00.000Z'),
    status: AppointmentStatus.PROGRAMADA,
    adminReason: 'Control ficticio',
    cancelReason: null,
  };

  let repo: Record<string, jest.Mock>;
  let auditoria: { registrarEvento: jest.Mock };

  const asRole = (role: Role, test: request.Test) => test.set('x-test-role', role);

  beforeAll(async () => {
    repo = {
      listResources: jest.fn().mockResolvedValue([sampleResource]),
      findResource: jest.fn().mockResolvedValue(sampleResource),
      findResourceByName: jest.fn().mockResolvedValue(null),
      createResource: jest.fn().mockResolvedValue(sampleResource),
      updateResource: jest.fn().mockResolvedValue({ ...sampleResource, name: 'Sillón Ficticio B' }),
      hasActiveResource: jest.fn().mockResolvedValue(true),
      listSchedules: jest.fn().mockResolvedValue([sampleSchedule]),
      findSchedule: jest.fn().mockResolvedValue(sampleSchedule),
      createSchedule: jest.fn().mockResolvedValue(sampleSchedule),
      updateSchedule: jest.fn().mockResolvedValue({ ...sampleSchedule, endTime: '13:00' }),
      schedules: jest.fn().mockResolvedValue([{ startTime: '09:00', endTime: '10:00' }]),
      find: jest.fn().mockResolvedValue(sampleAppointmentRecord),
      listAppointments: jest.fn().mockResolvedValue([sampleAppointmentSummary]),
      busyIntervals: jest.fn().mockResolvedValue([]),
      overlaps: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(sampleAppointmentSummary),
      update: jest.fn().mockResolvedValue({
        ...sampleAppointmentSummary,
        status: AppointmentStatus.CONFIRMADA,
      }),
    };

    auditoria = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AgendaController],
      providers: [
        AgendaService,
        AgendaStaffGuard,
        { provide: AgendaRepository, useValue: repo },
        { provide: AuthService, useValue: { requireActiveProfessional: jest.fn().mockResolvedValue(undefined) } },
        { provide: PacientesService, useValue: { requireActive: jest.fn().mockResolvedValue(undefined) } },
        { provide: AuditoriaService, useValue: auditoria },
        { provide: APP_GUARD, useClass: AgendaStaffGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.use((req: { headers: Record<string, string>; user?: unknown }, _res: unknown, next: () => void) => {
      const headerRole = req.headers['x-test-role'] as Role | undefined;
      if (headerRole && actors[headerRole]) {
        req.user = actors[headerRole];
      }
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    repo.findResourceByName.mockResolvedValue(null);
    repo.findResource.mockResolvedValue(sampleResource);
    repo.findSchedule.mockResolvedValue(sampleSchedule);
    repo.find.mockResolvedValue(sampleAppointmentRecord);
    repo.overlaps.mockResolvedValue(null);
  });

  it('rechaza peticiones sin sesión autenticada con 401 Unauthorized', async () => {
    await request(app.getHttpServer()).get('/api/v1/agenda/recursos').expect(401);
    await request(app.getHttpServer()).get('/api/v1/agenda/citas').expect(401);
  });

  it('bloquea con 403 Forbidden a RECEPCION, ODONTOLOGO y MEDICO al crear o editar recursos y horarios', async () => {
    const server = app.getHttpServer();

    for (const role of [Role.RECEPCION, Role.ODONTOLOGO, Role.MEDICO]) {
      await asRole(role, request(server).post('/api/v1/agenda/recursos'))
        .send({ name: 'Sillón No Autorizado', type: ResourceType.SILLON })
        .expect(403);

      await asRole(role, request(server).patch(`/api/v1/agenda/recursos/${resourceId}`))
        .send({ isActive: false })
        .expect(403);

      await asRole(role, request(server).post('/api/v1/agenda/horarios'))
        .send({
          professionalId,
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '12:00',
        })
        .expect(403);

      await asRole(role, request(server).patch(`/api/v1/agenda/horarios/${scheduleId}`))
        .send({ endTime: '13:00' })
        .expect(403);
    }
  });

  it('permite a ADMIN crear y actualizar recursos (201/200) y valida unicidad/esquema', async () => {
    const server = app.getHttpServer();

    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/recursos'))
      .send({ name: 'Sillón Ficticio A', type: ResourceType.SILLON })
      .expect(201);

    await asRole(Role.ADMIN, request(server).patch(`/api/v1/agenda/recursos/${resourceId}`))
      .send({ name: 'Sillón Ficticio B' })
      .expect(200);

    repo.findResourceByName.mockResolvedValueOnce(sampleResource);
    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/recursos'))
      .send({ name: 'Sillón Ficticio A', type: ResourceType.SILLON })
      .expect(409);

    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/recursos'))
      .send({ name: 'Sillón Ficticio C', type: ResourceType.SILLON, campoExtra: true })
      .expect(400);
  });

  it('permite a ADMIN crear y actualizar horarios (201/200) y valida dayOfWeek y HH:MM', async () => {
    const server = app.getHttpServer();

    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/horarios'))
      .send({
        professionalId,
        dayOfWeek: 4,
        startTime: '08:00',
        endTime: '12:00',
      })
      .expect(201);

    await asRole(Role.ADMIN, request(server).patch(`/api/v1/agenda/horarios/${scheduleId}`))
      .send({ endTime: '13:00' })
      .expect(200);

    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/horarios'))
      .send({
        professionalId,
        dayOfWeek: 8,
        startTime: '08:00',
        endTime: '12:00',
      })
      .expect(400);

    await asRole(Role.ADMIN, request(server).post('/api/v1/agenda/horarios'))
      .send({
        professionalId,
        dayOfWeek: 2,
        startTime: '14:00',
        endTime: '10:00',
      })
      .expect(400);
  });

  it('permite a los 4 roles del consultorio leer recursos/horarios/citas y gestionar citas sin exponer datos clínicos', async () => {
    const server = app.getHttpServer();

    for (const role of [Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION]) {
      await asRole(role, request(server).get('/api/v1/agenda/recursos'))
        .query({ type: ResourceType.SILLON, isActive: 'true' })
        .expect(200);

      await asRole(role, request(server).get('/api/v1/agenda/horarios'))
        .query({ professionalId, dayOfWeek: '4' })
        .expect(200);

      const listRes = await asRole(role, request(server).get('/api/v1/agenda/citas'))
        .query({ from: '2040-01-12', to: '2040-01-13', status: AppointmentStatus.PROGRAMADA })
        .expect(200);
      expect(listRes.body.timeZone).toBe('America/La_Paz');
      expect(listRes.body.items[0]).not.toHaveProperty('createdById');
      expect(listRes.body.items[0]).not.toHaveProperty('allergies');
      expect(listRes.body.items[0]).not.toHaveProperty('clinicalNotes');

      await asRole(role, request(server).get('/api/v1/agenda/citas/disponibilidad'))
        .query({ date: '2040-01-12', professionalId, resourceId, duration: '30' })
        .expect(200);

      await asRole(role, request(server).post('/api/v1/agenda/citas'))
        .send({
          patientId,
          professionalId,
          resourceId,
          startsAt: '2040-01-12T10:00:00-04:00',
          endsAt: '2040-01-12T10:30:00-04:00',
        })
        .expect(201);

      await asRole(role, request(server).patch(`/api/v1/agenda/citas/${appointmentId}/estado`))
        .send({ status: AppointmentStatus.CONFIRMADA })
        .expect(200);
    }
  });
});
