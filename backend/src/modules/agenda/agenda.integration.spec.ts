import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, ResourceType } from '@prisma/client';
import request = require('supertest');
import { AuthService } from '../auth-usuarios/auth.service';
import { PacientesService } from '../pacientes/pacientes.module';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AgendaModule } from './agenda.module';
import { AgendaPrisma, AgendaRepository } from './agenda.repository';
import { AgendaService } from './agenda.service';

const base = '/agenda/citas';
const actor = { id: randomUUID(), role: 'RECEPCION' } as const;
const patientId = randomUUID();
const professionalId = randomUUID();
const otherProfessional = randomUUID();
const firstResource = randomUUID();
const secondResource = randomUUID();

function slot(hour: string, end: string, professional = professionalId, resource = firstResource) {
  return {
    patientId,
    professionalId: professional,
    resourceId: resource,
    startsAt: `2040-01-12T${hour}:00-04:00`,
    endsAt: `2040-01-12T${end}:00-04:00`,
  };
}

describe('Agenda HTTP con PostgreSQL', () => {
  let app: INestApplication;
  let db: AgendaPrisma;
  const staff = (call: request.Test) => call.set('x-test-session', 'staff');

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error('Configura TEST_DATABASE_URL con una base de pruebas descartable y migrada');

    db = new AgendaPrisma({ datasourceUrl: url });
    const module = await Test.createTestingModule({ imports: [AgendaModule] })
      .overrideProvider(AgendaPrisma).useValue(db)
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(AuthService).useValue({ requireActiveProfessional: async () => undefined })
      .overrideProvider(PacientesService).useValue({ requireActive: async () => undefined })
      .compile();

    app = module.createNestApplication();
    app.use((req: { headers: Record<string, string>; user?: unknown }, _res: unknown, next: () => void) => {
      if (req.headers['x-test-session'] === 'staff') req.user = actor;
      if (req.headers['x-test-session'] === 'unknown') req.user = { ...actor, role: 'PACIENTE' };
      next();
    });
    await app.init();

    await db.resource.createMany({
      data: [firstResource, secondResource].map(id => ({ id, name: `Sillón ficticio ${id}`, type: ResourceType.SILLON })),
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    else if (db) await db.$disconnect();
  });

  it('rechaza solicitudes sin identidad y roles fuera de la matriz', async () => {
    const data = { ...slot('09:00', '09:30'), user: actor };
    await request(app.getHttpServer()).post(base).send(data).expect(401);
    await request(app.getHttpServer()).post(base).set('x-test-session', 'unknown').send(data).expect(403);
    await expect(app.get(AgendaService).agendar(undefined, data)).rejects.toMatchObject({ status: 401 });
  });

  it('valida fechas con zona, días reales y el orden del intervalo', async () => {
    for (const startsAt of ['2040-01-12T09:00:00', '2040-02-31T09:00:00-04:00', '2040-01-12T10:00:00-04:00']) {
      await staff(request(app.getHttpServer()).post(base))
        .send({ ...slot('09:00', '09:30'), startsAt }).expect(400);
    }
  });

  it('protege ambos recursos, admite citas consecutivas y libera el horario al cancelar', async () => {
    const server = app.getHttpServer();
    const original = slot('10:00', '10:30');
    const { body } = await staff(request(server).post(base)).send(original).expect(201);
    expect(body).toMatchObject({ startsAt: '2040-01-12T14:00:00.000Z', status: 'PROGRAMADA' });
    expect(body).not.toHaveProperty('createdById');

    const professionalConflict = await staff(request(server).post(base))
      .send(slot('10:15', '10:45', professionalId, secondResource)).expect(409);
    expect(professionalConflict.body.message).toMatch(/profesional/);

    const resourceConflict = await staff(request(server).post(base))
      .send(slot('10:15', '10:45', otherProfessional)).expect(409);
    expect(resourceConflict.body.message).toMatch(/sillón/);

    await staff(request(server).post(base)).send(slot('10:30', '11:00')).expect(201);
    await staff(request(server).patch(`${base}/${body.id}/cancelacion`))
      .send({ reason: 'Solicitud ficticia' }).expect(200).expect(({ body }) => {
        expect(body.status).toBe('CANCELADA');
      });
    await staff(request(server).patch(`${base}/${body.id}/reprogramacion`))
      .send(slot('09:00', '09:30')).expect(409);
    await staff(request(server).post(base)).send(original).expect(201);
  });

  it('conserva la cita cuando el nuevo horario está ocupado y mantiene su identidad al moverla', async () => {
    const server = app.getHttpServer();
    const { body: original } = await staff(request(server).post(base)).send(slot('12:00', '12:30')).expect(201);
    await staff(request(server).post(base)).send(slot('13:00', '13:30')).expect(201);
    const path = `${base}/${original.id}/reprogramacion`;
    await staff(request(server).patch(path)).send(slot('13:00', '13:30')).expect(409);
    const saved = await db.appointment.findUniqueOrThrow({ where: { id: original.id } });
    expect(saved.startsAt.toISOString()).toBe(original.startsAt);
    expect(saved.status).toBe(AppointmentStatus.PROGRAMADA);

    const { body: moved } = await staff(request(server).patch(path))
      .send(slot('12:15', '12:45', otherProfessional, secondResource)).expect(200);
    expect(moved).toMatchObject({ id: original.id, patientId, startsAt: '2040-01-12T16:15:00.000Z' });
    await staff(request(server).post(base)).send(slot('12:00', '12:30')).expect(201);
  });

  it('acepta solo una reserva HTTP concurrente', async () => {
    const server = app.getHttpServer();
    const responses = await Promise.all([
      staff(request(server).post(base)).send(slot('14:00', '14:30')),
      staff(request(server).post(base)).send(slot('14:00', '14:30')),
    ]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
  });

  it('impide que una actualización obsoleta modifique una cita ya cancelada', async () => {
    const service = app.get(AgendaService);
    const repository = app.get(AgendaRepository);
    const created = await service.agendar(actor, slot('17:00', '17:30'));
    const snapshot = await db.appointment.findUniqueOrThrow({ where: { id: created.id } });

    await service.cancelar(actor, created.id, { reason: 'Solicitud ficticia' });
    await expect(repository.update(created.id, snapshot.updatedAt, {
      startsAt: new Date('2040-01-12T22:00:00Z'),
      endsAt: new Date('2040-01-12T22:30:00Z'),
    })).rejects.toMatchObject({ status: 409 });
    const saved = await db.appointment.findUniqueOrThrow({ where: { id: created.id } });
    expect(saved).toMatchObject({ status: AppointmentStatus.CANCELADA, startsAt: snapshot.startsAt });
  });

  it('traduce los rechazos de PostgreSQL aunque ambas escrituras omitan la comprobación previa', async () => {
    const repository = app.get(AgendaRepository);
    const write = (data: ReturnType<typeof slot>) => repository.create({
      ...data,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      createdById: actor.id,
    });
    await write(slot('15:00', '15:30'));
    await expect(write(slot('15:00', '15:30', professionalId, secondResource)))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/profesional/) });
    await expect(write(slot('15:00', '15:30', otherProfessional)))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/sillón/) });

    const [a, b] = await Promise.allSettled([
      write(slot('16:00', '16:30')),
      write(slot('16:00', '16:30', otherProfessional)),
    ]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
  });
});
