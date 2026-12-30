import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, ResourceType, Role } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { AgendaPrisma } from '../src/modules/agenda/agenda.repository';
import { hashPassword } from '../src/modules/auth-usuarios/auth.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';

const password = 'Frase de prueba ficticia 2040';
const replacement = 'Segunda frase ficticia 2041';
const prefix = '/api/v1';
const auth = `${prefix}/auth`;
const agenda = `${prefix}/agenda/citas`;
const date = '2040-01-12'; // Jueves
const actorEmail = () => `${randomUUID()}@example.test`;

describe('Sesiones y disponibilidad con PostgreSQL', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let passwordHash: string;
  const api = () => request(app.getHttpServer());

  const createUser = (role: Role = Role.RECEPCION, isActive = true) => db.user.create({
    data: { email: actorEmail(), fullName: 'Persona ficticia', passwordHash, role, isActive },
  });

  const login = async (email: string, value = password) => (
    await api().post(`${auth}/login`).send({ email, password: value }).expect(200)
  ).body as { accessToken: string; refreshToken: string };

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error('Configura TEST_DATABASE_URL con una base de pruebas migrada');
    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('hex');
    db = new PrismaClient({ datasourceUrl: url });
    passwordHash = await hashPassword(password);

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(AgendaPrisma).useValue(db)
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.$disconnect();
  });

  it('protege agenda con la identidad verificada y mantiene público el healthcheck', async () => {
    await api().get(`${prefix}/health`).expect(200);
    await api().get(`${agenda}/disponibilidad`).set('x-test-session', 'staff').expect(401);
    await api().post(agenda).set('Authorization', 'Bearer token-invalido').send({}).expect(401);
    const user = await createUser();
    const session = await login(user.email.toUpperCase());
    await api().get(`${agenda}/disponibilidad`).auth(session.accessToken, { type: 'bearer' }).expect(400);
    await db.user.update({ where: { id: user.id }, data: { isActive: false } });
    await api().get(`${agenda}/disponibilidad`).auth(session.accessToken, { type: 'bearer' }).expect(401);
    await api().post(`${auth}/refresh`).send({ refreshToken: session.refreshToken }).expect(401);
  });

  it('rota una sola vez ante solicitudes simultáneas y revoca la sesión al cerrar sesión', async () => {
    const user = await createUser();
    const old = await login(user.email);
    const result = await Promise.all([
      api().post(`${auth}/refresh`).send({ refreshToken: old.refreshToken }),
      api().post(`${auth}/refresh`).send({ refreshToken: old.refreshToken }),
    ]);
    expect(result.map(item => item.status).sort()).toEqual([200, 401]);
    const next = result.find(item => item.status === 200)!.body;
    await api().get(`${agenda}/disponibilidad`).auth(old.accessToken, { type: 'bearer' }).expect(401);
    await api().post(`${auth}/logout`).auth(next.accessToken, { type: 'bearer' }).expect(204);
    await api().post(`${auth}/refresh`).send({ refreshToken: next.refreshToken }).expect(401);
    await api().get(`${agenda}/disponibilidad`).auth(next.accessToken, { type: 'bearer' }).expect(401);

    const sessions = await db.refreshToken.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(2);
    expect(sessions.every(row => row.revokedAt && /^[0-9a-f]{64}$/.test(row.tokenHash))).toBe(true);
    const events = await db.auditLog.findMany({ where: { actorUserId: user.id } });
    expect(events.map(event => event.action)).toEqual(expect.arrayContaining(['LOGIN_EXITOSO', 'REFRESH_ROTADO', 'LOGOUT']));
  });

  it('bloquea cuentas ante fallos repetidos y revoca sesiones previas al cambiar contraseña', async () => {
    const locked = await createUser();
    for (let attempt = 0; attempt < 5; attempt++) {
      await api().post(`${auth}/login`).send({ email: locked.email, password: 'incorrecta' }).expect(401);
    }
    expect((await db.user.findUniqueOrThrow({ where: { id: locked.id } })).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    await api().post(`${auth}/login`).send({ email: locked.email, password }).expect(401);

    const user = await createUser();
    const first = await login(user.email);
    const second = await login(user.email);
    await api().patch(`${auth}/password`).auth(first.accessToken, { type: 'bearer' })
      .send({ currentPassword: password, newPassword: replacement }).expect(204);
    await api().post(`${auth}/refresh`).send({ refreshToken: second.refreshToken }).expect(401);
    await api().get(`${agenda}/disponibilidad`).auth(first.accessToken, { type: 'bearer' }).expect(401);
    await api().post(`${auth}/login`).send({ email: user.email, password }).expect(401);
    await login(user.email, replacement);
  });

  it('valida referencias activas y excluye las ocupaciones del profesional y del sillón', async () => {
    const [staff, dentist, otherDentist, inactive] = await Promise.all([
      createUser(), createUser(Role.ODONTOLOGO), createUser(Role.MEDICO), createUser(Role.ODONTOLOGO, false),
    ]);
    const patient = await db.patient.create({ data: { firstName: 'Paciente', lastName: 'Ficticio' } });
    const chair = await db.resource.create({ data: { type: ResourceType.SILLON, name: randomUUID() } });
    const secondChair = await db.resource.create({ data: { type: ResourceType.SILLON, name: randomUUID() } });
    await db.professionalSchedule.create({
      data: { professionalId: dentist.id, dayOfWeek: 4, startTime: '09:00', endTime: '11:00' },
    });
    const { accessToken } = await login(staff.email);
    const authenticated = (test: request.Test) => test.auth(accessToken, { type: 'bearer' });
    const booking = (start: string, end: string, professionalId = dentist.id, resourceId = chair.id) => ({
      startsAt: `${date}T${start}:00-04:00`,
      endsAt: `${date}T${end}:00-04:00`,
      professionalId, resourceId, patientId: patient.id,
    });
    const availability = () => authenticated(api().get(`${agenda}/disponibilidad`))
      .query({ date, professionalId: dentist.id, resourceId: chair.id, duration: 30 });

    for (const id of [staff.id, inactive.id, randomUUID()]) {
      await authenticated(api().post(agenda)).send(booking('09:00', '09:30', id)).expect(404);
    }
    await authenticated(api().post(agenda))
      .send({ ...booking('09:00', '09:30'), patientId: randomUUID() }).expect(404);

    const appointment = (await authenticated(api().post(agenda))
      .send(booking('09:00', '09:30', dentist.id, secondChair.id)).expect(201)).body;
    await authenticated(api().post(agenda)).send(booking('10:00', '10:30', otherDentist.id)).expect(201);
    const cancelled = (await authenticated(api().post(agenda))
      .send(booking('09:30', '10:00')).expect(201)).body;
    await authenticated(api().patch(`${agenda}/${cancelled.id}/cancelacion`))
      .send({ reason: 'Cancelación ficticia' }).expect(200);

    const { body } = await availability().expect(200);
    expect(body.timeZone).toBe('America/La_Paz');
    expect(body.slots.map((slot: { startsAt: string }) => slot.startsAt)).toEqual([
      `${date}T09:30:00.000-04:00`, `${date}T10:30:00.000-04:00`,
    ]);
    await db.patient.update({ where: { id: patient.id }, data: { isActive: false } });
    await authenticated(api().post(agenda)).send(booking('10:30', '11:00')).expect(404);
    await authenticated(api().patch(`${agenda}/${appointment.id}/reprogramacion`))
      .send(booking('10:30', '11:00')).expect(404);
    await db.resource.update({ where: { id: chair.id }, data: { isActive: false } });
    await availability().expect(404);
  });
});
