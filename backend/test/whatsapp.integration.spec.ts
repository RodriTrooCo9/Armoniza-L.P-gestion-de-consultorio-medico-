import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { AgendaPrisma } from '../src/modules/agenda/agenda.repository';
import { hashPassword } from '../src/modules/auth-usuarios/auth.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { WhatsAppCloud } from '../src/whatsapp/whatsapp.module';

describe('WhatsApp con dos pacientes ficticios', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let token: string;
  let doctorToken: string;
  let grant: { patientId: string; professionalId: string; resourceId: string; duration: number };
  let otherId: string;
  let phone: string;
  let otherPhone: string;
  let staffId: string;
  let doctorId: string;
  let createDoctor: () => Promise<string>;
  let secondDoctorId: string;
  let adminToken: string;
  const send = jest.fn();
  const api = () => request(app.getHttpServer());
  const path = '/whatsapp/webhook';
  const secret = randomBytes(32).toString('hex');
  const date = '2040-01-12';

  async function startApp() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(AgendaPrisma).useValue(db)
      .overrideProvider(WhatsAppCloud).useValue({ send }).compile();
    app = module.createNestApplication({ rawBody: true });
    await app.init();
  }

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) throw new Error('Se requiere TEST_DATABASE_URL');
    db = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('hex');
    process.env.WA_APP_SECRET = secret;
    process.env.WA_VERIFY_TOKEN = randomUUID();
    process.env.WA_PHONE_NUMBER_ID = '123';
    await startApp();
    const password = randomUUID();
    const passwordHash = await hashPassword(password);
    const createUser = (role: 'RECEPCION' | 'ODONTOLOGO' | 'ADMIN') => db.user.create({
      data: { role, email: randomUUID() + '@example.test', passwordHash, fullName: 'Personal ficticio' },
    });
    const staff = await createUser('RECEPCION');
    const doctor = await createUser('ODONTOLOGO');
    const login = async (email: string) => (await api().post('/auth/login').send({ email, password }).expect(200)).body.accessToken;
    token = await login(staff.email);
    doctorToken = await login(doctor.email);
    staffId = staff.id;
    createDoctor = async () => (await createUser('ODONTOLOGO')).id;
    adminToken = await login((await createUser('ADMIN')).email);
  });

  beforeEach(async () => {
    send.mockReset();
    doctorId = await createDoctor();
    secondDoctorId = await createDoctor();
    phone = '59170' + randomInt(100000, 500000);
    otherPhone = '59170' + randomInt(500000, 999999);
    const chair = await db.resource.create({ data: { name: randomUUID(), type: 'SILLON' } });
    const patient = (phone: string) => db.patient.create({ data: { firstName: 'Paciente', lastName: 'Ficticio', phone } });
    const first = await patient('+591 ' + phone.slice(3));
    const second = await patient(otherPhone);
    otherId = second.id;
    grant = { patientId: first.id, professionalId: doctorId, resourceId: chair.id, duration: 30 };
    await db.professionalSchedule.create({
      data: { professionalId: doctorId, startTime: '08:00', endTime: '14:00', dayOfWeek: 4 },
    });
    await db.appointment.create({ data: {
      patientId: otherId, professionalId: doctorId, resourceId: chair.id, createdById: staffId,
      startsAt: new Date(date + 'T12:00:00-04:00'), endsAt: new Date(date + 'T12:30:00-04:00'),
    } });
  });

  afterEach(async () => {
    if (db && grant) await db.patient.updateMany({ where: { id: { in: [grant.patientId, otherId] } }, data: { phone: null } });
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  const issue = (patientId = grant.patientId, access = token) => api().post('/whatsapp/autorizaciones')
    .auth(access, { type: 'bearer' }).send({ ...grant, patientId });

  function webhook(body: string, from = phone, id: string = randomUUID(), key = secret, destination = '123', age = 0) {
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: destination },
        messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000) - age), type: 'text', text: { body } }],
      } }] }],
    });
    return api().post(path).type('json')
      .set('X-Hub-Signature-256', 'sha256=' + createHmac('sha256', key).update(payload).digest('hex')).send(payload);
  }

  async function chat(message: string, from = phone): Promise<string> {
    send.mockClear();
    await webhook(message, from).expect(200);
    expect(send).toHaveBeenCalledWith(from, expect.any(String));
    return send.mock.calls[0][1];
  }

  async function verify(from = phone, patientId = grant.patientId) {
    const { body } = await issue(patientId).expect(201);
    expect(await chat('VERIFICAR ' + body.code, from)).toContain('Identidad verificada');
  }

  async function confirmation(command: string) {
    const result = await chat(command);
    expect(result).toMatch(/CONFIRMAR [A-F0-9]{10}/);
    return result.match(/CONFIRMAR [A-F0-9]{10}/)![0];
  }

  it('exige personal autorizado y firma válida del webhook', async () => {
    await api().post('/whatsapp/autorizaciones').send(grant).expect(401);
    await issue(grant.patientId, doctorToken).expect(403);
    await api().get(path).query({ 'hub.mode': 'subscribe', 'hub.verify_token': process.env.WA_VERIFY_TOKEN,
      'hub.challenge': '12345' }).expect(200, '12345');
    await webhook('CITAS', phone, randomUUID(), 'incorrecta').expect(403);
    expect(await chat('CITAS')).toContain('recepción');
  });

  it('vincula el código al remitente, limita intentos y vence a los cinco minutos', async () => {
    const { body } = await issue().expect(201);
    expect(await chat('VERIFICAR ' + body.code, otherPhone)).toContain('recepción');
    for (let n = 0; n < 3; n++) await chat('VERIFICAR 00000000');
    expect(await chat('VERIFICAR ' + body.code)).toContain('recepción');
    const next = await issue().expect(201);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000);
    try {
      expect(await chat('VERIFICAR ' + next.body.code)).toContain('recepción');
    } finally { clock.mockRestore(); }
  });

  it('agenda, mueve y cancela solo citas propias con confirmación de un uso', async () => {
    await verify();
    await verify(otherPhone, otherId);
    expect(await chat('CITAS')).not.toContain('12:00');
    expect(await chat('CITAS', otherPhone)).toContain('12:00');
    expect(await chat('CANCELAR 1')).toContain('Consulta CITAS');
    expect(await chat('REPROGRAMAR 1 ' + date + ' 09:00')).toContain('Consulta CITAS');
    expect(await chat('HORARIOS ' + date)).not.toContain('12:00');
    expect(await chat('AGENDAR ' + date + ' 09:00 ' + otherId)).not.toContain('CONFIRMAR');
    const book = await confirmation('AGENDAR ' + date + ' 09:00');
    expect(await chat(book, otherPhone)).toContain('inválida');
    const id = randomUUID();
    await Promise.all([webhook(book, phone, id).expect(200), webhook(book, phone, id).expect(200)]);
    expect(await chat(book)).toContain('inválida');
    expect(await db.appointment.count({ where: { patientId: grant.patientId } })).toBe(1);
    expect(await chat('CITAS')).toContain('09:00');
    const move = await confirmation('REPROGRAMAR 1 ' + date + ' 10:00');
    expect(await chat(move)).toContain('realizada');
    expect(await chat('CITAS')).toContain('10:00');
    const cancel = await confirmation('CANCELAR 1');
    expect(await chat(cancel)).toContain('realizada');
    expect(await chat('CITAS')).toContain('Sin citas');
    expect(await chat('HORARIOS ' + date)).toContain('10:00');
    expect(await chat('CITAS', otherPhone)).toContain('12:00');
  });

  it('invalida la confirmación al vencer y exige otro código tras salir', async () => {
    await verify();
    const proposal = await confirmation('AGENDAR ' + date + ' 13:00');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 121000);
    try {
      expect(await chat(proposal)).toContain('vencida');
    } finally { clock.mockRestore(); }
    await chat('SALIR');
    expect(await chat('CITAS')).toContain('recepción');
    expect(await db.appointment.count({ where: { patientId: grant.patientId, status: 'PROGRAMADA' } })).toBe(0);
  });

  it('rechaza confirmaciones antiguas y cambios de titularidad o teléfono compartido', async () => {
    await verify();
    await chat(await confirmation('AGENDAR ' + date + ' 11:00'));
    await chat('CITAS');
    const cancel = await confirmation('CANCELAR 1');
    await db.appointment.updateMany({ where: { patientId: grant.patientId, status: 'PROGRAMADA' },
      data: { patientId: otherId } });
    expect(await chat(cancel)).toContain('no está disponible');
    expect(await db.appointment.count({ where: { patientId: otherId, status: 'PROGRAMADA' } })).toBe(2);
    await db.patient.update({ where: { id: otherId }, data: { phone: phone.slice(3) } });
    expect(await chat('CITAS')).toContain('recepción');
    await issue().expect(400);
    await db.patient.update({ where: { id: otherId }, data: { phone: otherPhone } });
    await db.patient.update({ where: { id: grant.patientId }, data: { isActive: false } });
    await issue().expect(400);
  });

  it('impide reutilizar el código tras salir y corta el acceso si cambia el teléfono', async () => {
    const { body } = await issue().expect(201);
    const command = 'VERIFICAR ' + body.code;
    expect(await chat(command)).toContain('Identidad verificada');
    await chat('SALIR');
    expect(await chat(command)).toContain('recepción');
    await verify();
    await db.patient.update({ where: { id: grant.patientId }, data: { phone: null } });
    expect(await chat('CITAS')).toContain('recepción');
  });

  it('permite a ADMIN emitir el código y deniega la misma sesión tras revocarla', async () => {
    await issue(grant.patientId, adminToken).expect(201);
    await api().post('/auth/logout').auth(adminToken, { type: 'bearer' }).expect(204);
    await issue(grant.patientId, adminToken).expect(401);
  });

  it('ignora mensajes firmados para otro destino o enviados hace más de cinco minutos', async () => {
    await verify();
    const key = await confirmation('AGENDAR ' + date + ' 08:00');
    send.mockClear();
    await webhook(key, phone, randomUUID(), secret, '999').expect(200);
    await webhook(key, phone, randomUUID(), secret, '123', 301).expect(200);
    expect(send).not.toHaveBeenCalled();
    expect(await db.appointment.count({ where: { patientId: grant.patientId } })).toBe(0);
  });

  it('descarta una propuesta con NO y vence la sesión sin renovarla al consultar', async () => {
    await verify();
    const key = await confirmation('AGENDAR ' + date + ' 08:00');
    await chat('NO');
    expect(await chat(key)).toContain('inválida');
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 590000);
    try {
      expect(await chat('CITAS')).toContain('Sin citas');
      clock.mockReturnValue(now + 601000);
      expect(await chat('CITAS')).toContain('recepción');
    } finally { clock.mockRestore(); }
  });

  function reception(start: string, end: string, professionalId = doctorId, resourceId = grant.resourceId) {
    return api().post('/agenda/citas').auth(token, { type: 'bearer' }).send({
      patientId: otherId, professionalId, resourceId,
      startsAt: date + 'T' + start + ':00-04:00', endsAt: date + 'T' + end + ':00-04:00',
    });
  }

  it.each(['profesional', 'sillón'])('admite una sola reserva entre recepción y WhatsApp por %s', async conflict => {
    await verify();
    const chair = await db.resource.create({ data: { name: randomUUID(), type: 'SILLON' } });
    const key = await confirmation('AGENDAR ' + date + ' 08:00');
    const staffCall = conflict === 'profesional'
      ? reception('08:15', '08:45', doctorId, chair.id)
      : reception('08:15', '08:45', secondDoctorId);
    const [answer, staff] = await Promise.all([chat(key), staffCall]);
    expect([201, 409]).toContain(staff.status);
    expect(answer).toContain(staff.status === 409 ? 'realizada' : 'no está disponible');
    const rows = await db.appointment.findMany({ where: {
      patientId: { in: [grant.patientId, otherId] }, status: { not: 'CANCELADA' },
      startsAt: { lt: new Date(date + 'T08:45:00-04:00') },
    } });
    expect(rows.map(row => row.patientId)).toEqual([staff.status === 201 ? otherId : grant.patientId]);
  });

  it('conserva la cita si recepción ocupa el destino y rechaza una cancelación desactualizada', async () => {
    await verify();
    await chat(await confirmation('AGENDAR ' + date + ' 09:00'));
    expect(await chat('CITAS')).toContain('09:00');
    const move = await confirmation('REPROGRAMAR 1 ' + date + ' 10:00');
    await reception('10:00', '10:30').expect(201);
    expect(await chat(move)).toContain('no está disponible');
    expect(await chat('CITAS')).toContain('09:00');
    const cancel = await confirmation('CANCELAR 1');
    const original = await db.appointment.findFirstOrThrow({ where: { patientId: grant.patientId } });
    await api().patch('/agenda/citas/' + original.id + '/reprogramacion').auth(token, { type: 'bearer' }).send({
      professionalId: doctorId, resourceId: grant.resourceId,
      startsAt: date + 'T11:00:00-04:00', endsAt: date + 'T11:30:00-04:00',
    }).expect(200);
    expect(await chat(cancel)).toContain('no está disponible');
    expect(await chat('CITAS')).toContain('11:00');
  });

  it('pierde la confirmación pendiente al reiniciar Nest y conserva la cita en PostgreSQL', async () => {
    await verify();
    await chat(await confirmation('AGENDAR ' + date + ' 09:00'));
    await chat('CITAS');
    const cancel = await confirmation('CANCELAR 1');
    await app.close();
    await startApp();
    expect(await chat(cancel)).toContain('recepción');
    await verify();
    expect(await chat(cancel)).toContain('inválida');
    expect(await chat('CITAS')).toContain('09:00');
  });

  it('reintenta solo el acuse de cada operación y lo envía una vez al recuperarse', async () => {
    await verify();
    for (const command of ['AGENDAR ' + date + ' 09:00', 'REPROGRAMAR 1 ' + date + ' 10:00', 'CANCELAR 1']) {
      const key = await confirmation(command);
      const id = randomUUID();
      send.mockClear();
      send.mockRejectedValueOnce(new ServiceUnavailableException());
      await Promise.all([webhook(key, phone, id).expect(200), webhook(key, phone, id).expect(200)]);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[0]).toEqual([phone, expect.stringContaining('Operación realizada')]);
      expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
      await chat('CITAS');
    }
    const rows = await db.appointment.findMany({ where: { patientId: grant.patientId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'CANCELADA', startsAt: new Date(date + 'T10:00:00-04:00') });
    const events = await db.auditLog.findMany({
      where: { patientId: grant.patientId, module: 'whatsapp', resourceType: 'APPOINTMENT' },
    });
    expect(events.map(event => event.action).sort()).toEqual(['WA_AGENDAR', 'WA_CANCELAR', 'WA_REPROGRAMAR']);
  });

  it('recupera el acuse tras tres fallos y descarta duplicados posteriores', async () => {
    await verify();
    const key = await confirmation('AGENDAR ' + date + ' 09:00');
    const id = randomUUID();
    send.mockClear();
    send.mockRejectedValue(new ServiceUnavailableException());
    await webhook(key, phone, id).expect(503);
    expect(send).toHaveBeenCalledTimes(3);
    const original = send.mock.calls[0];
    send.mockReset();
    await Promise.all([webhook(key, phone, id).expect(200), webhook(key, phone, id).expect(200)]);
    await webhook(key, phone, id).expect(200);
    expect(send.mock.calls).toEqual([original]);
    expect(await chat('CITAS')).toContain('09:00');
    expect(await db.appointment.count({ where: { patientId: grant.patientId } })).toBe(1);
    expect(await db.auditLog.count({ where: { patientId: grant.patientId, action: 'WA_AGENDAR' } })).toBe(1);
  });

  it('registra operaciones sin guardar códigos ni exponer datos privados en el chat', async () => {
    const { body } = await issue().expect(201);
    await db.patientMedicalProfile.create({ data: {
      patientId: grant.patientId, createdById: doctorId, versionNumber: 1, allergies: 'ALERGIA_FICTICIA',
    } });
    expect(Object.keys(body).sort()).toEqual(['code', 'expiresIn']);
    const replies = [await chat('VERIFICAR ' + body.code)];
    const keys: string[] = [];
    for (const command of ['AGENDAR ' + date + ' 09:00', 'REPROGRAMAR 1 ' + date + ' 10:00', 'CANCELAR 1']) {
      const key = await confirmation(command);
      keys.push(key.split(' ')[1]);
      replies.push(await chat(key));
      await db.appointment.updateMany({ where: { patientId: grant.patientId }, data: { adminReason: 'DATO_PRIVADO_FICTICIO' } });
      replies.push(await chat('CITAS'));
    }
    const events = await db.auditLog.findMany({ where: { patientId: grant.patientId, module: 'whatsapp' } });
    expect(events.map(event => event.action).sort()).toEqual([
      'WA_CODIGO_EMITIDO', 'WA_VERIFICACION_CORRECTA', 'WA_AGENDAR', 'WA_REPROGRAMAR', 'WA_CANCELAR',
    ].sort());
    for (const value of [body.code, ...keys, token, phone, otherId, 'DATO_PRIVADO_FICTICIO', 'ALERGIA_FICTICIA']) {
      expect(JSON.stringify(events)).not.toContain(value);
      expect(replies.join(' ')).not.toContain(value);
    }
    expect(replies.join(' ')).not.toContain(grant.patientId);
    expect(replies.join(' ')).not.toContain('12:00');
  });
});
