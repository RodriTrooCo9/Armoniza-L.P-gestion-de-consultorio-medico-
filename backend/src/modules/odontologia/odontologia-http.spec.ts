import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  BudgetStatus,
  DentitionType,
  Role,
  ToothSurface,
  TreatmentPlanItemStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { PUBLIC_ROUTE } from '../../platform/http/public-route';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { CajaService } from '../caja/caja.module';
import { BudgetResponseDto, CreateBudgetDto } from '../caja/dto/caja.dto';
import { PacientesService } from '../pacientes/pacientes.module';
import { OdontologiaController } from './odontologia.controller';
import {
  AppendOdontogramVersionInput,
  CreateTreatmentPlanRecordInput,
  OdontologiaRepository,
  OdontogramAggregateRecord,
  OdontogramVersionRecord,
  TreatmentPlanRecord,
  UpdateTreatmentPlanItemStatusRecordInput,
} from './odontologia.repository';
import { OdontologiaService } from './odontologia.service';

const TEST_SECRET = 'fictitious_test_secret_for_odontologia_http_spec_32_bytes_min';

const ACTORS: Record<Role, { id: string; role: Role }> = {
  [Role.ADMIN]: { id: '30000000-0000-4000-8000-000000000001', role: Role.ADMIN },
  [Role.ODONTOLOGO]: { id: '30000000-0000-4000-8000-000000000002', role: Role.ODONTOLOGO },
  [Role.MEDICO]: { id: '30000000-0000-4000-8000-000000000003', role: Role.MEDICO },
  [Role.RECEPCION]: { id: '30000000-0000-4000-8000-000000000004', role: Role.RECEPCION },
};

/**
 * Guard de prueba que replica el comportamiento de StaffAuthGuard + AuthService.authenticate
 * sin violar los límites de arquitectura del monolito modular (sin importar `auth-usuarios`).
 */
@Injectable()
class TestStaffAuthGuard implements CanActivate {
  private readonly jwt = new JwtService({});

  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: { id: string; role: Role };
    }>();

    const headerRole = req.headers['x-test-role'] as Role | undefined;
    if (headerRole && ACTORS[headerRole]) {
      req.user = ACTORS[headerRole];
      return true;
    }

    const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? '');
    if (!bearer) {
      throw new UnauthorizedException('Sesión inválida');
    }

    try {
      await this.jwt.verifyAsync(bearer[1], {
        secret: TEST_SECRET,
        issuer: 'consultorio',
        audience: 'consultorio-staff',
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Sesión inválida');
    }

    throw new UnauthorizedException('Sesión inválida');
  }
}

class InMemoryOdontologiaHttpRepository {
  readonly odontograms = new Map<
    string,
    { id: string; patientId: string; currentVersionId: string | null; createdAt: Date }
  >();
  readonly versions: OdontogramVersionRecord[] = [];
  readonly treatmentPlans = new Map<string, TreatmentPlanRecord>();

  async findOdontogramWithCurrentVersion(
    patientId: string,
  ): Promise<OdontogramAggregateRecord | null> {
    const odo = this.odontograms.get(patientId);
    if (!odo) return null;
    const versions = this.versions
      .filter((v) => v.odontogramId === odo.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return {
      ...odo,
      versionCount: versions.length,
      currentVersion: versions[0] ?? null,
    };
  }

  async findOdontogramVersions(
    patientId: string,
  ): Promise<{ odontogramId: string; versions: OdontogramVersionRecord[] } | null> {
    const odo = this.odontograms.get(patientId);
    if (!odo) return null;
    const versions = this.versions
      .filter((v) => v.odontogramId === odo.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return { odontogramId: odo.id, versions };
  }

  async findOdontogramVersionByNumber(
    patientId: string,
    versionNumber: number,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord } | null> {
    const odo = this.odontograms.get(patientId);
    if (!odo) return null;
    const version = this.versions.find(
      (v) => v.odontogramId === odo.id && v.versionNumber === versionNumber,
    );
    return version ? { odontogramId: odo.id, version } : null;
  }

  async findLatestVersionMeta(
    patientId: string,
  ): Promise<{ odontogramId: string; versionNumber: number; versionId: string } | null> {
    const odo = this.odontograms.get(patientId);
    if (!odo) return null;
    const latest = this.versions
      .filter((v) => v.odontogramId === odo.id)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    return latest
      ? { odontogramId: odo.id, versionNumber: latest.versionNumber, versionId: latest.id }
      : null;
  }

  async appendOdontogramVersion(
    input: AppendOdontogramVersionInput,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord }> {
    let odo = this.odontograms.get(input.patientId);
    if (!odo) {
      odo = {
        id: randomUUID(),
        patientId: input.patientId,
        currentVersionId: null,
        createdAt: new Date(),
      };
      this.odontograms.set(input.patientId, odo);
    }

    const latest = this.versions
      .filter((v) => v.odontogramId === odo.id)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];

    const versionId = randomUUID();
    const created: OdontogramVersionRecord = {
      id: versionId,
      odontogramId: odo.id,
      appointmentId: input.appointmentId,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      previousVersionId: latest?.id ?? null,
      dentitionType: input.dentitionType,
      summaryNotes: input.summaryNotes,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
      toothEntries: input.toothEntries.map((entry) => ({
        id: randomUUID(),
        odontogramVersionId: versionId,
        toothCode: entry.toothCode,
        surface: entry.surface,
        conditionCode: entry.conditionCode,
        notes: entry.notes,
      })),
    };

    this.versions.push(created);
    odo.currentVersionId = created.id;
    return { odontogramId: odo.id, version: created };
  }

  async findTreatmentPlansByPatient(patientId: string): Promise<TreatmentPlanRecord[]> {
    return Array.from(this.treatmentPlans.values()).filter((p) => p.patientId === patientId);
  }

  async findTreatmentPlanById(planId: string): Promise<TreatmentPlanRecord | null> {
    return this.treatmentPlans.get(planId) ?? null;
  }

  async createTreatmentPlan(input: CreateTreatmentPlanRecordInput): Promise<TreatmentPlanRecord> {
    const planId = randomUUID();
    const now = new Date();
    const record: TreatmentPlanRecord = {
      id: planId,
      patientId: input.patientId,
      authorId: input.authorId,
      title: input.title,
      status: input.status,
      createdAt: now,
      updatedAt: now,
      items: input.items.map((item) => ({
        id: randomUUID(),
        treatmentPlanId: planId,
        toothCode: item.toothCode,
        surface: item.surface,
        procedureName: item.procedureName,
        estimatedPriceBob: item.estimatedPriceBob,
        status: TreatmentPlanItemStatus.PROPUESTO,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      })),
    };
    this.treatmentPlans.set(planId, record);
    return record;
  }

  async updateTreatmentPlanItemStatus(
    input: UpdateTreatmentPlanItemStatusRecordInput,
  ): Promise<TreatmentPlanRecord> {
    const plan = this.treatmentPlans.get(input.planId)!;
    const now = new Date();
    const updated: TreatmentPlanRecord = {
      ...plan,
      status: input.nextPlanStatus,
      updatedAt: now,
      items: plan.items.map((item) =>
        item.id === input.itemId
          ? {
              ...item,
              status: input.status,
              completedAt: input.completedAt,
              updatedAt: now,
            }
          : item,
      ),
    };
    this.treatmentPlans.set(input.planId, updated);
    return updated;
  }
}

describe('Odontologia HTTP + RBAC + Observación Usuario Final (Fase 6)', () => {
  const ORIGINAL_SECRET = process.env.JWT_ACCESS_SECRET;
  const patientId = '30000000-0000-4000-8000-000000000099';

  let app: INestApplication;
  let repo: InMemoryOdontologiaHttpRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarAccesoClinico: jest.Mock; registrarEvento: jest.Mock };
  let cajaMock: { createBudget: jest.Mock };

  const api = () => request(app.getHttpServer());
  const asRole = (req: request.Test, role: Role) => req.set('x-test-role', role);

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    repo = new InMemoryOdontologiaHttpRepository();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    };
    cajaMock = {
      createBudget: jest.fn().mockImplementation(
        async (
          actor: { id: string; role: Role },
          dto: CreateBudgetDto,
        ): Promise<BudgetResponseDto> => {
          const now = new Date();
          const budgetId = randomUUID();
          const subtotalCentavos = dto.items.reduce(
            (acc, item) => acc + Math.round(item.unitPriceBob * 100) * item.quantity,
            0,
          );
          const discountCentavos = Math.round((dto.discountBob ?? 0) * 100);
          const totalCentavos = subtotalCentavos - discountCentavos;
          const fmt = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
          return {
            id: budgetId,
            patientId: dto.patientId,
            treatmentPlanId: dto.treatmentPlanId ?? null,
            status: dto.asDraft ? BudgetStatus.BORRADOR : BudgetStatus.APROBADO,
            currency: 'BOB',
            subtotalBob: fmt(subtotalCentavos),
            discountBob: fmt(discountCentavos),
            totalBob: fmt(totalCentavos),
            paidTotalBob: '0.00',
            balanceBob: fmt(totalCentavos),
            createdById: actor.id,
            createdAt: now,
            updatedAt: now,
            items: dto.items.map((item) => {
              const unit = Math.round(item.unitPriceBob * 100);
              return {
                id: randomUUID(),
                budgetId,
                treatmentPlanItemId: item.treatmentPlanItemId ?? null,
                description: item.description,
                quantity: item.quantity,
                unitPriceBob: fmt(unit),
                totalBob: fmt(unit * item.quantity),
              };
            }),
            payments: [],
          };
        },
      ),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [OdontologiaController],
      providers: [
        OdontologiaService,
        { provide: OdontologiaRepository, useValue: repo },
        { provide: PacientesService, useValue: pacientesMock },
        { provide: AuditoriaService, useValue: auditMock },
        { provide: CajaService, useValue: cajaMock },
        { provide: APP_GUARD, useClass: TestStaffAuthGuard },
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
    await app.init();
  });

  beforeEach(() => {
    auditMock.registrarAccesoClinico.mockClear();
    auditMock.registrarEvento.mockClear();
    cajaMock.createBudget.mockClear();
  });

  afterAll(async () => {
    await app.close();
    if (ORIGINAL_SECRET === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = ORIGINAL_SECRET;
    }
  });

  it('bloquea completamente a RECEPCION con 403 en lectura y escritura de odontograma y planes', async () => {
    await asRole(api().get('/api/v1/odontologia/catalogo'), Role.RECEPCION).expect(403);
    await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      Role.RECEPCION,
    ).expect(403);
    await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      Role.RECEPCION,
    ).expect(403);
    await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      Role.RECEPCION,
    )
      .send({ dentitionType: DentitionType.PERMANENTE, toothEntries: [] })
      .expect(403);
    await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/enlace-observacion`),
      Role.RECEPCION,
    )
      .send({ expiresInHours: 24 })
      .expect(403);
    await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/planes`),
      Role.RECEPCION,
    ).expect(403);
    await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/planes`),
      Role.RECEPCION,
    )
      .send({
        title: 'No autorizado',
        items: [{ procedureName: 'Limpieza', estimatedPriceBob: 100 }],
      })
      .expect(403);
  });

  it('permite a ODONTOLOGO y ADMIN crear versiones append-only (201) y restringe a MEDICO a solo lectura (200 READ_ONLY / 403 en escritura)', async () => {
    // ODONTOLOGO crea versión 1 (201)
    const v1Res = await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      Role.ODONTOLOGO,
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        summaryNotes: 'Nota interna solo para profesionales',
        toothEntries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'CARIES',
            notes: 'Caries en fosa central',
          },
          {
            toothCode: '18',
            surface: ToothSurface.PIEZA_COMPLETA,
            conditionCode: 'AUSENTE',
          },
        ],
      })
      .expect(201);

    expect(v1Res.body.mode).toBe('EDIT');
    expect(v1Res.body.canEdit).toBe(true);
    expect(v1Res.body.version.versionNumber).toBe(1);

    // ADMIN crea versión 2 (201) con correctionReason usando alias `entries` compatible con frontend
    const v2Res = await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      Role.ADMIN,
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        summaryNotes: 'Control posterior a restauración',
        correctionReason: 'Obturación completada en pieza 16',
        entries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'OBTURACION',
            notes: 'Resina compuesta',
          },
          {
            toothCode: '18',
            surface: ToothSurface.PIEZA_COMPLETA,
            conditionCode: 'AUSENTE',
          },
        ],
      })
      .expect(201);

    expect(v2Res.body.version.versionNumber).toBe(2);
    expect(v2Res.body.version.previousVersionId).toBe(v1Res.body.version.id);

    // MEDICO lee odontograma => 200 con canEdit: false y mode: READ_ONLY
    const medicoRead = await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      Role.MEDICO,
    ).expect(200);

    expect(medicoRead.body.canEdit).toBe(false);
    expect(medicoRead.body.mode).toBe('READ_ONLY');
    expect(medicoRead.body.currentVersion.versionNumber).toBe(2);
    expect(medicoRead.body.versionCount).toBe(2);

    // MEDICO intenta escribir => 403 Forbidden
    await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      Role.MEDICO,
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        correctionReason: 'Intento no autorizado',
        toothEntries: [],
      })
      .expect(403);

    // MEDICO intenta generar enlace de observación => 403 Forbidden
    await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/enlace-observacion`),
      Role.MEDICO,
    )
      .send({ expiresInHours: 12 })
      .expect(403);

    // ODONTOLOGO lee odontograma => 200 con canEdit: true y mode: EDIT
    const dentistRead = await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      Role.ODONTOLOGO,
    ).expect(200);
    expect(dentistRead.body.canEdit).toBe(true);
    expect(dentistRead.body.mode).toBe('EDIT');

    // No existen rutas DELETE ni PUT sobre versiones del odontograma
    await asRole(
      api().delete(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones/1`),
      Role.ADMIN,
    ).expect(404);
  });

  it('permite observación solo lectura con token firmado en /observacion/:token y rechaza ese token con 401 en rutas staff', async () => {
    const linkRes = await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/enlace-observacion`),
      Role.ODONTOLOGO,
    )
      .send({ expiresInHours: 24 })
      .expect(201);

    const token: string = linkRes.body.token;
    expect(linkRes.body.mode).toBe('READ_ONLY');
    expect(linkRes.body.canEdit).toBe(false);

    // Usuario final sin autenticación staff observa el odontograma (200 READ_ONLY)
    const observationRes = await api()
      .get(`/api/v1/odontologia/observacion/${token}`)
      .expect(200);

    expect(observationRes.headers['cache-control']).toContain('no-store');
    expect(observationRes.body.mode).toBe('READ_ONLY');
    expect(observationRes.body.canEdit).toBe(false);
    expect(observationRes.body.patientId).toBe(patientId);
    expect(observationRes.body.currentVersion.versionNumber).toBe(2);
    expect('summaryNotes' in observationRes.body.currentVersion).toBe(false);
    expect('correctionReason' in observationRes.body.currentVersion).toBe(false);
    expect('authorId' in observationRes.body.currentVersion).toBe(false);
    expect('appointmentId' in observationRes.body.currentVersion).toBe(false);
    expect(observationRes.body.versionTimeline).toHaveLength(2);
    expect(observationRes.body.conditionLegend).toHaveLength(12);

    // El token de observación NUNCA es aceptado como Bearer token en rutas staff (401)
    await api()
      .get(`/api/v1/odontologia/paciente/${patientId}/odontograma`)
      .set('Authorization', `Bearer ${token}`)
      .expect(401);

    await api()
      .post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        dentitionType: DentitionType.PERMANENTE,
        correctionReason: 'Intento con token de observación',
        toothEntries: [],
      })
      .expect(401);

    await api()
      .get('/api/v1/odontologia/catalogo')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);

    // Token alterado en /observacion/:token => 401
    await api()
      .get(`/api/v1/odontologia/observacion/${token.slice(0, -3)}xyz`)
      .expect(401);
  });

  it('controla RBAC en planes de tratamiento (ODONTOLOGO/ADMIN escriben, MEDICO solo lee)', async () => {
    const createPlanRes = await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/planes`),
      Role.ODONTOLOGO,
    )
      .send({
        title: 'Plan preventivo ficticio',
        items: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            procedureName: 'Sellante preventivo',
            estimatedPriceBob: 120,
          },
        ],
      })
      .expect(201);

    const planId: string = createPlanRes.body.id;
    const itemId: string = createPlanRes.body.items[0].id;
    expect(createPlanRes.body.estimatedTotalBob).toBe('120.00');

    // MEDICO puede consultar planes (200) pero no crear ni cambiar estados (403)
    const medicoPlans = await asRole(
      api().get(`/api/v1/odontologia/paciente/${patientId}/planes`),
      Role.MEDICO,
    ).expect(200);
    expect(medicoPlans.body).toHaveLength(1);

    await asRole(api().post(`/api/v1/odontologia/paciente/${patientId}/planes`), Role.MEDICO)
      .send({
        title: 'No permitido para médico',
        items: [{ procedureName: 'Profilaxis', estimatedPriceBob: 90 }],
      })
      .expect(403);

    await asRole(
      api().patch(`/api/v1/odontologia/planes/${planId}/items/${itemId}/estado`),
      Role.MEDICO,
    )
      .send({ status: TreatmentPlanItemStatus.EN_PROCESO })
      .expect(403);

    // ADMIN actualiza estado del ítem (200)
    const patchRes = await asRole(
      api().patch(`/api/v1/odontologia/planes/${planId}/items/${itemId}/estado`),
      Role.ADMIN,
    )
      .send({ status: TreatmentPlanItemStatus.COMPLETADO })
      .expect(200);

    expect(patchRes.body.status).toBe('COMPLETADO');
    expect(patchRes.body.items[0].status).toBe('COMPLETADO');
  });

  it('POST /planes/:planId/presupuesto aplica RBAC (ODONTOLOGO/ADMIN 201, MEDICO/RECEPCION 403) y valida itemIds/cancelados (400)', async () => {
    const planRes = await asRole(
      api().post(`/api/v1/odontologia/paciente/${patientId}/planes`),
      Role.ODONTOLOGO,
    )
      .send({
        title: 'Plan presupuestable ficticio',
        items: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            procedureName: 'Obturación resina compuesta',
            estimatedPriceBob: 220,
          },
          {
            toothCode: '26',
            surface: ToothSurface.PIEZA_COMPLETA,
            procedureName: 'Corona porcelana',
            estimatedPriceBob: 880,
          },
          {
            toothCode: '46',
            procedureName: 'Extracción tercer molar',
            estimatedPriceBob: 300,
          },
        ],
      })
      .expect(201);

    const planId: string = planRes.body.id;
    const [item1, item2, item3] = planRes.body.items as Array<{ id: string }>;

    // Cancelar item3 para probar exclusión y error 400 al seleccionarlo explícitamente
    await asRole(
      api().patch(`/api/v1/odontologia/planes/${planId}/items/${item3.id}/estado`),
      Role.ODONTOLOGO,
    )
      .send({ status: TreatmentPlanItemStatus.CANCELADO })
      .expect(200);

    // MEDICO y RECEPCION bloqueados con 403
    await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.MEDICO,
    )
      .send({})
      .expect(403);

    await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.RECEPCION,
    )
      .send({})
      .expect(403);

    // ODONTOLOGO genera presupuesto con todos los ítems elegibles (item1 + item2) => 201
    const odontoBudget = await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.ODONTOLOGO,
    )
      .send({ discountBob: 100 })
      .expect(201);

    expect(odontoBudget.body.treatmentPlanId).toBe(planId);
    expect(odontoBudget.body.currency).toBe('BOB');
    expect(odontoBudget.body.subtotalBob).toBe('1100.00');
    expect(odontoBudget.body.discountBob).toBe('100.00');
    expect(odontoBudget.body.totalBob).toBe('1000.00');
    expect(odontoBudget.body.items).toHaveLength(2);
    expect(auditMock.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TREATMENT_PLAN_BUDGET_GENERATED',
        resourceId: planId,
      }),
    );

    // ADMIN genera presupuesto borrador para un subconjunto (solo item1) => 201
    const adminSubsetBudget = await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.ADMIN,
    )
      .send({ itemIds: [item1.id], asDraft: true })
      .expect(201);

    expect(adminSubsetBudget.body.status).toBe(BudgetStatus.BORRADOR);
    expect(adminSubsetBudget.body.items).toHaveLength(1);
    expect(adminSubsetBudget.body.items[0].treatmentPlanItemId).toBe(item1.id);
    expect(adminSubsetBudget.body.totalBob).toBe('220.00');

    // Selección de ítem CANCELADO => 400
    await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.ODONTOLOGO,
    )
      .send({ itemIds: [item3.id] })
      .expect(400);

    // Selección de ítem ajeno al plan => 400
    await asRole(
      api().post(`/api/v1/odontologia/planes/${planId}/presupuesto`),
      Role.ODONTOLOGO,
    )
      .send({ itemIds: ['30000000-0000-4000-8000-000000000777'] })
      .expect(400);
  });
});
