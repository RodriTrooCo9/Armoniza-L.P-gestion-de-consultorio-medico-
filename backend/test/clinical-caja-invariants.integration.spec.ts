import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  BudgetStatus,
  ClinicalNoteType,
  DentitionType,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
  Role,
  ToothSurface,
  TreatmentPlanStatus,
} from '@prisma/client';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { AgendaPrisma } from '../src/modules/agenda/agenda.repository';
import { hashPassword } from '../src/modules/auth-usuarios/auth.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';

jest.setTimeout(30000);

const PASSWORD = 'ClaveFicticiaIntegracion2026!';
const PREFIX = '/api/v1';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

describe('Integración PostgreSQL 16: invariantes clínicas, odontograma, consultas, caja y auditoría', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let passwordHash: string;

  const api = () => request(app.getHttpServer());
  const bearer = (token: string, req: request.Test) => req.auth(token, { type: 'bearer' });

  const createUser = (role: Role, label: string) =>
    db.user.create({
      data: {
        email: `${label}-${randomUUID()}@consultorio.test`,
        fullName: `Usuario Ficticio ${label}`,
        passwordHash,
        role,
        isActive: true,
      },
    });

  const loginAs = async (email: string): Promise<LoginResponse> => {
    const res = await api()
      .post(`${PREFIX}/auth/login`)
      .send({ email, password: PASSWORD })
      .expect(200);
    return res.body as LoginResponse;
  };

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) {
      throw new Error('Configura TEST_DATABASE_URL con una base PostgreSQL 16 migrada');
    }

    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('hex');
    db = new PrismaClient({ datasourceUrl: url });
    await db.$connect();
    passwordHash = await hashPassword(PASSWORD);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(AgendaPrisma)
      .useValue(db)
      .compile();

    app = moduleRef.createNestApplication();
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

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.$disconnect();
  });

  it('cumple índice único parcial de CI en PostgreSQL: permite múltiples ci=null y rechaza duplicado (ci, ciComplement) con 409', async () => {
    const reception = await createUser(Role.RECEPCION, 'recep-ci');
    const { accessToken } = await loginAs(reception.email);

    // Dos pacientes sin CI (ci: null) deben permitirse
    const nullCi1 = await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: null,
        firstName: 'Ana',
        lastName: 'SinCiUno Ficticia',
        phone: '70000101',
      })
      .expect(201);
    const nullCi2 = await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: null,
        firstName: 'Luis',
        lastName: 'SinCiDos Ficticio',
        phone: '70000102',
      })
      .expect(201);

    expect(nullCi1.body.ci).toBeNull();
    expect(nullCi2.body.ci).toBeNull();
    expect(nullCi1.body.id).not.toBe(nullCi2.body.id);

    // Mismo CI sin complemento -> 409 Conflict
    const uniqueCi = `9${randomInt(1000000, 9999999)}`;
    await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: uniqueCi,
        firstName: 'Pedro',
        lastName: 'Unico Ficticio',
      })
      .expect(201);

    await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: uniqueCi,
        firstName: 'Pedro Duplicado',
        lastName: 'Conflicto Ficticio',
      })
      .expect(409);

    // Mismo CI con complemento distinto sí está permitido, pero repetir (ci, complemento) devuelve 409
    await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: uniqueCi,
        ciComplement: '1A',
        firstName: 'Marta',
        lastName: 'Complemento Ficticia',
      })
      .expect(201);

    await bearer(accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: uniqueCi,
        ciComplement: '1a',
        firstName: 'Marta Duplicada',
        lastName: 'Conflicto Ficticia',
      })
      .expect(409);

    // Verificar directamente que el índice parcial PostgreSQL uq_patients_ci_complement bloquea inserción directa
    await expect(
      db.patient.create({
        data: {
          ci: uniqueCi,
          ciComplement: null,
          firstName: 'Directo',
          lastName: 'Duplicado',
        },
      }),
    ).rejects.toThrow();
  });

  it('ejecuta flujo clínico-financiero multi-módulo real en PostgreSQL 16 y valida triggers append-only', async () => {
    const [admin, dentist, doctor, reception] = await Promise.all([
      createUser(Role.ADMIN, 'admin-flow'),
      createUser(Role.ODONTOLOGO, 'odonto-flow'),
      createUser(Role.MEDICO, 'medico-flow'),
      createUser(Role.RECEPCION, 'recep-flow'),
    ]);

    // 1. Login real Argon2id + JWT para los 4 roles cerrados
    const [adminAuth, dentistAuth, doctorAuth, receptionAuth] = await Promise.all([
      loginAs(admin.email),
      loginAs(dentist.email),
      loginAs(doctor.email),
      loginAs(reception.email),
    ]);

    // 2. RECEPCION crea paciente, ve cero campos médicos y recibe 403 en rutas clínicas y auditoría
    const patientCi = `8${randomInt(1000000, 9999999)}`;
    const patientRes = await bearer(receptionAuth.accessToken, api().post(`${PREFIX}/pacientes`))
      .send({
        ci: patientCi,
        firstName: 'Valeria',
        lastName: 'Condori Ficticia',
        birthDate: '1992-08-20',
        sex: 'F',
        phone: '76540011',
        email: `valeria-${randomUUID()}@consultorio.test`,
        address: 'Zona Sopocachi, La Paz',
      })
      .expect(201);
    const patientId = patientRes.body.id as string;

    const receptionPatientDetail = await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/pacientes/${patientId}`).query({ includeMedicalProfile: true }),
    ).expect(200);
    expect(receptionPatientDetail.body.medicalProfile).toBeUndefined();
    expect(receptionPatientDetail.body.allergies).toBeUndefined();
    expect(receptionPatientDetail.body.chronicConditions).toBeUndefined();
    expect(receptionPatientDetail.body.currentMedications).toBeUndefined();
    expect(receptionPatientDetail.body.bloodType).toBeUndefined();

    // RECEPCION bloqueado (403) en módulos clínicos y auditoría
    await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/pacientes/${patientId}/perfil-medico`),
    ).expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().post(`${PREFIX}/pacientes/${patientId}/perfil-medico`),
    )
      .send({ allergies: 'No autorizado' })
      .expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/historia-clinica/paciente/${patientId}`),
    ).expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/odontologia/paciente/${patientId}/odontograma`),
    ).expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/versiones`),
    )
      .send({ dentitionType: DentitionType.PERMANENTE, toothEntries: [] })
      .expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/consultas/plantillas`),
    ).expect(403);
    await bearer(
      receptionAuth.accessToken,
      api().get(`${PREFIX}/consultas/paciente/${patientId}`),
    ).expect(403);
    await bearer(receptionAuth.accessToken, api().get(`${PREFIX}/auditoria`)).expect(403);

    // 3. ODONTOLOGO crea perfil médico v1 + v2 (append-only)
    const profileV1 = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/pacientes/${patientId}/perfil-medico`),
      )
        .send({
          allergies: 'Alergia a látex (ficticio)',
          chronicConditions: 'Ninguna',
          bloodType: 'O+',
          notes: 'Registro inicial v1',
          changeReason: 'Ingreso inicial',
        })
        .expect(201)
    ).body;
    expect(profileV1.versionNumber).toBe(1);
    expect(profileV1.previousVersionId).toBeNull();

    const profileV2 = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/pacientes/${patientId}/perfil-medico`),
      )
        .send({
          allergies: 'Alergia a látex y penicilina (ficticio)',
          chronicConditions: 'Ninguna',
          bloodType: 'O+',
          notes: 'Actualización v2',
          changeReason: 'Paciente reporta nueva alergia medicamentosa',
        })
        .expect(201)
    ).body;
    expect(profileV2.versionNumber).toBe(2);
    expect(profileV2.previousVersionId).toBe(profileV1.id);

    const dbProfiles = await db.patientMedicalProfile.findMany({
      where: { patientId },
      orderBy: { versionNumber: 'asc' },
    });
    expect(dbProfiles).toHaveLength(2);
    expect(dbProfiles[0].allergies).toBe('Alergia a látex (ficticio)');

    // 4. ODONTOLOGO crea nota clínica v1 + corrección v2 (v1 preservada en Postgres)
    const noteV1Res = (
      await bearer(dentistAuth.accessToken, api().post(`${PREFIX}/historia-clinica/notas`))
        .send({
          patientId,
          noteType: ClinicalNoteType.EVOLUCION,
          title: 'Evaluación inicial pieza 16',
          content: 'Caries profunda en superficie oclusal de pieza 16 (dato ficticio).',
          diagnosisCode: 'K02.1',
        })
        .expect(201)
    ).body;
    const noteId = noteV1Res.id as string;
    const noteVersion1Id = noteV1Res.currentVersion.id as string;
    expect(noteV1Res.versionCount).toBe(1);

    const noteV2Res = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/historia-clinica/notas/${noteId}/correcciones`),
      )
        .send({
          correctionReason: 'Precisión diagnóstica tras radiografía periapical',
          title: 'Evaluación inicial pieza 16 (corregida)',
          content: 'Caries oclusal sin compromiso pulpar confirmado por radiografía.',
          diagnosisCode: 'K02.1',
        })
        .expect(201)
    ).body;
    expect(noteV2Res.versionCount).toBe(2);
    expect(noteV2Res.currentVersion.versionNumber).toBe(2);
    expect(noteV2Res.currentVersion.previousVersionId).toBe(noteVersion1Id);

    const dbNoteVersions = await db.clinicalNoteVersion.findMany({
      where: { clinicalNoteId: noteId },
      orderBy: { versionNumber: 'asc' },
    });
    expect(dbNoteVersions).toHaveLength(2);
    expect(dbNoteVersions[0].title).toBe('Evaluación inicial pieza 16');

    // 5. ODONTOLOGO crea odontograma v1 + v2 (v1 preservada) y enlace firmado de observación solo lectura
    const odontoV1Res = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/versiones`),
      )
        .send({
          dentitionType: DentitionType.PERMANENTE,
          summaryNotes: 'Nota interna v1 (no visible al usuario final)',
          toothEntries: [
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'CARIES',
              notes: 'Caries oclusal inicial',
            },
            {
              toothCode: '36',
              surface: ToothSurface.PIEZA_COMPLETA,
              conditionCode: 'ENDODONCIA',
              notes: 'Endodoncia previa',
            },
          ],
        })
        .expect(201)
    ).body;
    const odontoVersion1Id = odontoV1Res.version.id as string;
    const odontoEntry1Id = odontoV1Res.version.toothEntries[0].id as string;
    expect(odontoV1Res.mode).toBe('EDIT');
    expect(odontoV1Res.canEdit).toBe(true);
    expect(odontoV1Res.version.versionNumber).toBe(1);

    const odontoV2Res = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/versiones`),
      )
        .send({
          dentitionType: DentitionType.PERMANENTE,
          summaryNotes: 'Nota interna v2 tras obturación',
          correctionReason: 'Obturación realizada en pieza 16',
          toothEntries: [
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'OBTURACION',
              notes: 'Resina compuesta aplicada',
            },
            {
              toothCode: '36',
              surface: ToothSurface.PIEZA_COMPLETA,
              conditionCode: 'CORONA',
              notes: 'Corona provisional',
            },
          ],
        })
        .expect(201)
    ).body;
    expect(odontoV2Res.version.versionNumber).toBe(2);
    expect(odontoV2Res.version.previousVersionId).toBe(odontoVersion1Id);

    const dbOdontoVersions = await db.odontogramVersion.findMany({
      where: { odontogramId: odontoV1Res.odontogramId },
      include: { toothEntries: true },
      orderBy: { versionNumber: 'asc' },
    });
    expect(dbOdontoVersions).toHaveLength(2);
    expect(dbOdontoVersions[0].toothEntries).toHaveLength(2);
    expect(dbOdontoVersions[0].toothEntries.some((e) => e.conditionCode === 'CARIES')).toBe(true);

    const obsLinkRes = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/enlace-observacion`),
      )
        .send({ expiresInHours: 12 })
        .expect(201)
    ).body;
    expect(obsLinkRes.mode).toBe('READ_ONLY');
    expect(obsLinkRes.canEdit).toBe(false);
    const obsToken = obsLinkRes.token as string;

    // Acceso público de solo lectura con token firmado
    const publicObs = (
      await api().get(`${PREFIX}/odontologia/observacion/${obsToken}`).expect(200)
    ).body;
    expect(publicObs.mode).toBe('READ_ONLY');
    expect(publicObs.canEdit).toBe(false);
    expect(publicObs.patientId).toBe(patientId);
    expect(publicObs.currentVersion.versionNumber).toBe(2);
    expect(publicObs.currentVersion.summaryNotes).toBeUndefined();
    expect(publicObs.currentVersion.authorId).toBeUndefined();
    expect(publicObs.versionTimeline).toHaveLength(2);

    // El token de observación jamás sirve como Bearer de staff (401)
    await api()
      .get(`${PREFIX}/odontologia/paciente/${patientId}/odontograma`)
      .set('Authorization', `Bearer ${obsToken}`)
      .expect(401);
    await api()
      .post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/versiones`)
      .set('Authorization', `Bearer ${obsToken}`)
      .send({ dentitionType: DentitionType.PERMANENTE, toothEntries: [] })
      .expect(401);

    // 6. MEDICO lee odontograma en modo READ_ONLY y recibe 403 al intentar editarlo
    const doctorOdonto = (
      await bearer(
        doctorAuth.accessToken,
        api().get(`${PREFIX}/odontologia/paciente/${patientId}/odontograma`),
      ).expect(200)
    ).body;
    expect(doctorOdonto.mode).toBe('READ_ONLY');
    expect(doctorOdonto.canEdit).toBe(false);

    await bearer(
      doctorAuth.accessToken,
      api().post(`${PREFIX}/odontologia/paciente/${patientId}/odontograma/versiones`),
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        correctionReason: 'Intento no autorizado de MEDICO',
        toothEntries: [],
      })
      .expect(403);

    // 7. ADMIN publica plantilla v1 y v2; MEDICO crea consulta en v1 y la corrige contra esquema v1 tras existir v2
    const specialtyCode = `MED_INT_${randomBytes(4).toString('hex').toUpperCase()}`;
    const tplV1 = (
      await bearer(adminAuth.accessToken, api().post(`${PREFIX}/consultas/plantillas`))
        .send({
          specialtyCode,
          name: 'Plantilla Medicina Integración v1',
          schemaJson: {
            sections: [
              {
                id: 'sec-v1',
                title: 'Signos Vitales v1',
                fields: [
                  {
                    key: 'presionArterial',
                    label: 'Presión Arterial',
                    type: 'text',
                    required: true,
                  },
                  {
                    key: 'temperaturaC',
                    label: 'Temperatura',
                    type: 'number',
                    required: false,
                    min: 34,
                    max: 43,
                  },
                ],
              },
            ],
          },
        })
        .expect(201)
    ).body;
    expect(tplV1.versionNumber).toBe(1);

    const consultationV1 = (
      await bearer(doctorAuth.accessToken, api().post(`${PREFIX}/consultas`))
        .send({
          patientId,
          templateId: tplV1.id,
          answersJson: {
            presionArterial: '120/80',
            temperaturaC: 36.7,
          },
        })
        .expect(201)
    ).body;
    const consultationId = consultationV1.id as string;
    const consultationVersion1Id = consultationV1.currentVersion.id as string;
    expect(consultationV1.currentVersion.versionNumber).toBe(1);

    // ADMIN publica v2 de la misma especialidad con campo obligatorio nuevo
    const tplV2 = (
      await bearer(adminAuth.accessToken, api().post(`${PREFIX}/consultas/plantillas`))
        .send({
          specialtyCode,
          name: 'Plantilla Medicina Integración v2',
          schemaJson: {
            sections: [
              {
                id: 'sec-v2',
                title: 'Signos Vitales v2',
                fields: [
                  {
                    key: 'presionArterial',
                    label: 'Presión Arterial',
                    type: 'text',
                    required: true,
                  },
                  {
                    key: 'saturacionO2',
                    label: 'Saturación O2 (%)',
                    type: 'number',
                    required: true,
                    min: 50,
                    max: 100,
                  },
                ],
              },
            ],
          },
        })
        .expect(201)
    ).body;
    expect(tplV2.versionNumber).toBe(2);

    // Corregir consulta v1 con campo de v2 debe fallar (400) porque sigue atada a plantilla v1
    await bearer(
      doctorAuth.accessToken,
      api().post(`${PREFIX}/consultas/${consultationId}/correcciones`),
    )
      .send({
        correctionReason: 'Intento con campo de v2 en consulta v1',
        answersJson: {
          presionArterial: '118/76',
          saturacionO2: 98,
        },
      })
      .expect(400);

    // Corregir consulta v1 con esquema v1 debe pasar aunque v2 ya exista
    const consultationV2 = (
      await bearer(
        doctorAuth.accessToken,
        api().post(`${PREFIX}/consultas/${consultationId}/correcciones`),
      )
        .send({
          correctionReason: 'Segunda medición en reposo tras 10 minutos',
          answersJson: {
            presionArterial: '118/76',
            temperaturaC: 36.5,
          },
        })
        .expect(201)
    ).body;
    expect(consultationV2.versionCount).toBe(2);
    expect(consultationV2.currentVersion.versionNumber).toBe(2);
    expect(consultationV2.currentVersion.previousVersionId).toBe(consultationVersion1Id);

    const dbConsultVersions = await db.consultationVersion.findMany({
      where: { consultationId },
      orderBy: { versionNumber: 'asc' },
    });
    expect(dbConsultVersions).toHaveLength(2);

    // 8. ODONTOLOGO crea plan de tratamiento en BOB y genera presupuesto real (odontologia -> caja)
    const plan = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/odontologia/paciente/${patientId}/planes`),
      )
        .send({
          title: 'Plan integrador BOB ficticio',
          status: TreatmentPlanStatus.PROPUESTO,
          items: [
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              procedureName: 'Restauración resina pieza 16',
              estimatedPriceBob: 250,
            },
            {
              toothCode: '36',
              surface: ToothSurface.PIEZA_COMPLETA,
              procedureName: 'Corona porcelana pieza 36',
              estimatedPriceBob: 150,
            },
          ],
        })
        .expect(201)
    ).body;
    expect(plan.estimatedTotalBob).toBe('400.00');
    expect(plan.items).toHaveLength(2);

    const budget = (
      await bearer(
        dentistAuth.accessToken,
        api().post(`${PREFIX}/odontologia/planes/${plan.id}/presupuesto`),
      )
        .send({
          itemIds: [plan.items[0].id, plan.items[1].id],
          discountBob: 50,
          asDraft: false,
        })
        .expect(201)
    ).body;
    expect(budget.treatmentPlanId).toBe(plan.id);
    expect(budget.status).toBe(BudgetStatus.APROBADO);
    expect(budget.subtotalBob).toBe('400.00');
    expect(budget.discountBob).toBe('50.00');
    expect(budget.totalBob).toBe('350.00');
    expect(budget.balanceBob).toBe('350.00');
    expect(budget.items).toHaveLength(2);

    // 9. RECEPCION registra pago parcial QR, falla 400 por sobrepago y 403 al anular
    const closingDate = '2038-05-15';
    const paymentPaidAt = `${closingDate}T16:00:00.000Z`; // 12:00 en America/La_Paz

    const qrPaymentRes = (
      await bearer(
        receptionAuth.accessToken,
        api().post(`${PREFIX}/caja/presupuestos/${budget.id}/pagos`),
      )
        .send({
          amountBob: 150,
          method: PaymentMethod.QR,
          reference: 'QR-INT-FICTICIO-01',
          paidAt: paymentPaidAt,
        })
        .expect(201)
    ).body;
    const qrPaymentId = qrPaymentRes.payment.id as string;
    expect(qrPaymentRes.budget.status).toBe(BudgetStatus.PARCIALMENTE_PAGADO);
    expect(qrPaymentRes.budget.paidTotalBob).toBe('150.00');
    expect(qrPaymentRes.budget.balanceBob).toBe('200.00');

    // Sobrepago > saldo pendiente (200.00) -> 400 Bad Request
    await bearer(
      receptionAuth.accessToken,
      api().post(`${PREFIX}/caja/presupuestos/${budget.id}/pagos`),
    )
      .send({
        amountBob: 250,
        method: PaymentMethod.EFECTIVO,
        paidAt: paymentPaidAt,
      })
      .expect(400);

    // RECEPCION no puede anular pagos -> 403 Forbidden
    await bearer(
      receptionAuth.accessToken,
      api().post(`${PREFIX}/caja/pagos/${qrPaymentId}/anulacion`),
    )
      .send({ voidReason: 'Intento no autorizado de recepción' })
      .expect(403);

    // 10. ADMIN anula el pago (fila preservada como ANULADO, saldo restaurado a 350.00)
    const voidRes = (
      await bearer(
        adminAuth.accessToken,
        api().post(`${PREFIX}/caja/pagos/${qrPaymentId}/anulacion`),
      )
        .send({ voidReason: 'Anulación de prueba ficticia por duplicado QR' })
        .expect(200)
    ).body;
    expect(voidRes.payment.status).toBe(PaymentStatus.ANULADO);
    expect(voidRes.payment.voidedById).toBe(admin.id);
    expect(voidRes.budget.status).toBe(BudgetStatus.APROBADO);
    expect(voidRes.budget.paidTotalBob).toBe('0.00');
    expect(voidRes.budget.balanceBob).toBe('350.00');

    const dbVoidedPayment = await db.payment.findUniqueOrThrow({ where: { id: qrPaymentId } });
    expect(dbVoidedPayment.status).toBe(PaymentStatus.ANULADO);
    expect(dbVoidedPayment.voidReason).toBe('Anulación de prueba ficticia por duplicado QR');

    // Registrar un pago válido en EFECTIVO en la misma fecha para verificar cierre diario exacto
    await bearer(
      receptionAuth.accessToken,
      api().post(`${PREFIX}/caja/presupuestos/${budget.id}/pagos`),
    )
      .send({
        amountBob: 100,
        method: PaymentMethod.EFECTIVO,
        reference: 'EF-INT-FICTICIO-02',
        paidAt: paymentPaidAt,
      })
      .expect(201);

    const closing = (
      await bearer(
        adminAuth.accessToken,
        api().get(`${PREFIX}/caja/cierre-diario`).query({ date: closingDate }),
      ).expect(200)
    ).body;
    expect(closing.date).toBe(closingDate);
    expect(closing.currency).toBe('BOB');
    expect(closing.timeZone).toBe('America/La_Paz');
    expect(closing.grandTotalBob).toBe('100.00');
    expect(closing.registeredCount).toBe(1);
    expect(closing.voidedCount).toBe(1);
    expect(closing.voidedTotalBob).toBe('150.00');
    const efectivoBucket = closing.byMethod.find(
      (m: { method: string }) => m.method === PaymentMethod.EFECTIVO,
    );
    const qrBucket = closing.byMethod.find(
      (m: { method: string }) => m.method === PaymentMethod.QR,
    );
    expect(efectivoBucket).toEqual({ method: PaymentMethod.EFECTIVO, count: 1, totalBob: '100.00' });
    expect(qrBucket).toEqual({ method: PaymentMethod.QR, count: 0, totalBob: '0.00' });

    // 11. ADMIN consulta GET /api/v1/auditoria y valida rastro completo del paciente
    const auditRes = (
      await bearer(
        adminAuth.accessToken,
        api().get(`${PREFIX}/auditoria`).query({ patientId, limit: 100 }),
      ).expect(200)
    ).body;
    const auditActions = (auditRes.items as { action: string }[]).map((item) => item.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        'PACIENTE_CREADO',
        'PATIENT_MEDICAL_PROFILE_CREATED',
        'CLINICAL_RECORD_CREATED',
        'CLINICAL_RECORD_CORRECTED',
        'ODONTOGRAM_VERSION_CREATED',
        'ODONTOGRAM_OBSERVATION_LINK_CREATED',
        'ODONTOGRAM_END_USER_OBSERVED',
        'ODONTOGRAM_READ',
        'CONSULTATION_CREATED',
        'CONSULTATION_CORRECTED',
        'TREATMENT_PLAN_CREATED',
        'PRESUPUESTO_CREADO',
        'PAGO_REGISTRADO',
        'PAGO_ANULADO',
      ]),
    );
    const firstAuditLogId = (auditRes.items[0] as { id: string }).id;

    // 12. Triggers PostgreSQL append-only (0001_postgresql_invariants.sql):
    //     Direct SQL UPDATE y DELETE sobre las 6 tablas inmutables DEBEN fallar con excepción append-only.
    const immutableChecks: readonly {
      table: string;
      updateSql: () => Promise<number>;
      deleteSql: () => Promise<number>;
    }[] = [
      {
        table: 'audit_logs',
        updateSql: () =>
          db.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${firstAuditLogId}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM audit_logs WHERE id = ${firstAuditLogId}::uuid`,
      },
      {
        table: 'patient_medical_profiles',
        updateSql: () =>
          db.$executeRaw`UPDATE patient_medical_profiles SET notes = 'TAMPERED' WHERE id = ${profileV1.id}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM patient_medical_profiles WHERE id = ${profileV1.id}::uuid`,
      },
      {
        table: 'clinical_note_versions',
        updateSql: () =>
          db.$executeRaw`UPDATE clinical_note_versions SET title = 'TAMPERED' WHERE id = ${noteVersion1Id}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM clinical_note_versions WHERE id = ${noteVersion1Id}::uuid`,
      },
      {
        table: 'odontogram_versions',
        updateSql: () =>
          db.$executeRaw`UPDATE odontogram_versions SET summary_notes = 'TAMPERED' WHERE id = ${odontoVersion1Id}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM odontogram_versions WHERE id = ${odontoVersion1Id}::uuid`,
      },
      {
        table: 'odontogram_tooth_entries',
        updateSql: () =>
          db.$executeRaw`UPDATE odontogram_tooth_entries SET notes = 'TAMPERED' WHERE id = ${odontoEntry1Id}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM odontogram_tooth_entries WHERE id = ${odontoEntry1Id}::uuid`,
      },
      {
        table: 'consultation_versions',
        updateSql: () =>
          db.$executeRaw`UPDATE consultation_versions SET correction_reason = 'TAMPERED' WHERE id = ${consultationVersion1Id}::uuid`,
        deleteSql: () =>
          db.$executeRaw`DELETE FROM consultation_versions WHERE id = ${consultationVersion1Id}::uuid`,
      },
    ];

    for (const check of immutableChecks) {
      await expect(check.updateSql()).rejects.toThrow(/append-only|inmutable/i);
      await expect(check.deleteSql()).rejects.toThrow(/append-only|inmutable/i);
    }

    // Confirmar que las filas críticas permanecen intactas tras los intentos rechazados
    const untouchedAudit = await db.auditLog.findUnique({ where: { id: firstAuditLogId } });
    expect(untouchedAudit).not.toBeNull();
    expect(untouchedAudit?.action).not.toBe('TAMPERED');
  });
});
