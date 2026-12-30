import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  BudgetStatus,
  DentitionType,
  Role,
  ToothSurface,
  TreatmentPlanItemStatus,
  TreatmentPlanStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { CajaService } from '../caja/caja.module';
import { BudgetResponseDto, CreateBudgetDto } from '../caja/dto/caja.dto';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  DENTAL_CONDITIONS,
  FDI_PERMANENT_TEETH,
  FDI_TEMPORAL_TEETH,
  isConditionCompatibleWithSurface,
  isValidFdiToothCode,
  isValidToothForDentition,
} from './fdi-catalog';
import {
  AppendOdontogramVersionInput,
  CreateTreatmentPlanRecordInput,
  OdontologiaRepository,
  OdontogramAggregateRecord,
  OdontogramVersionRecord,
  TreatmentPlanRecord,
  UpdateTreatmentPlanItemStatusRecordInput,
} from './odontologia.repository';
import { OdontologiaActor, OdontologiaService } from './odontologia.service';

class InMemoryOdontologiaRepository {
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
    return Array.from(this.treatmentPlans.values())
      .filter((plan) => plan.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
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

describe('OdontologiaService (Fase 6 — Odontograma FDI append-only, observación y planes)', () => {
  const ORIGINAL_SECRET = process.env.JWT_ACCESS_SECRET;
  const TEST_SECRET = 'fictitious_test_secret_for_odontologia_unit_tests_32_bytes_ok';

  const patientId = '20000000-0000-4000-8000-000000000010';
  const dentistActor: OdontologiaActor = {
    id: '20000000-0000-4000-8000-000000000002',
    role: Role.ODONTOLOGO,
  };
  const adminActor: OdontologiaActor = {
    id: '20000000-0000-4000-8000-000000000001',
    role: Role.ADMIN,
  };
  const doctorActor: OdontologiaActor = {
    id: '20000000-0000-4000-8000-000000000003',
    role: Role.MEDICO,
  };
  const receptionActor: OdontologiaActor = {
    id: '20000000-0000-4000-8000-000000000004',
    role: Role.RECEPCION,
  };

  let repo: InMemoryOdontologiaRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarAccesoClinico: jest.Mock; registrarEvento: jest.Mock };
  let cajaMock: { createBudget: jest.Mock };
  let service: OdontologiaService;

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
  });

  afterAll(() => {
    if (ORIGINAL_SECRET === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = ORIGINAL_SECRET;
    }
  });

  beforeEach(() => {
    repo = new InMemoryOdontologiaRepository();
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
          actor: OdontologiaActor,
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

    service = new OdontologiaService(
      repo as unknown as OdontologiaRepository,
      pacientesMock as unknown as PacientesService,
      auditMock as unknown as AuditoriaService,
      cajaMock as unknown as CajaService,
    );
  });

  describe('Catálogo y validaciones FDI', () => {
    it('expone exactamente 32 piezas permanentes, 20 temporales y 12 condiciones estandarizadas', () => {
      const catalog = service.getCatalog();
      expect(catalog.permanentTeeth).toHaveLength(32);
      expect(catalog.temporalTeeth).toHaveLength(20);
      expect(catalog.surfaces).toHaveLength(6);
      expect(catalog.conditions).toHaveLength(12);
      expect(FDI_PERMANENT_TEETH.map((t) => t.code)).toContain('18');
      expect(FDI_PERMANENT_TEETH.map((t) => t.code)).toContain('48');
      expect(FDI_TEMPORAL_TEETH.map((t) => t.code)).toContain('51');
      expect(FDI_TEMPORAL_TEETH.map((t) => t.code)).toContain('85');
      expect(DENTAL_CONDITIONS.map((c) => c.code)).toEqual(
        expect.arrayContaining([
          'SANO',
          'CARIES',
          'OBTURACION',
          'CORONA',
          'ENDODONCIA',
          'AUSENTE',
          'IMPLANTE',
          'EXTRACCION_INDICADA',
          'FRACTURA',
          'SELLANTE',
          'PROTESIS_FIJA',
          'PROTESIS_REMOVIBLE',
        ]),
      );
    });

    it('valida correctamente códigos FDI por tipo de dentición y compatibilidad de superficie', () => {
      expect(isValidFdiToothCode('16')).toBe(true);
      expect(isValidFdiToothCode('55')).toBe(true);
      expect(isValidFdiToothCode('19')).toBe(false);
      expect(isValidFdiToothCode('56')).toBe(false);
      expect(isValidFdiToothCode('99')).toBe(false);

      expect(isValidToothForDentition('16', DentitionType.PERMANENTE)).toBe(true);
      expect(isValidToothForDentition('55', DentitionType.PERMANENTE)).toBe(false);
      expect(isValidToothForDentition('55', DentitionType.TEMPORAL)).toBe(true);
      expect(isValidToothForDentition('16', DentitionType.TEMPORAL)).toBe(false);
      expect(isValidToothForDentition('16', DentitionType.MIXTA)).toBe(true);
      expect(isValidToothForDentition('55', DentitionType.MIXTA)).toBe(true);

      expect(isConditionCompatibleWithSurface('CARIES', ToothSurface.OCLUSAL_INCISAL)).toBe(true);
      expect(isConditionCompatibleWithSurface('CARIES', ToothSurface.PIEZA_COMPLETA)).toBe(false);
      expect(isConditionCompatibleWithSurface('AUSENTE', ToothSurface.PIEZA_COMPLETA)).toBe(true);
      expect(isConditionCompatibleWithSurface('AUSENTE', ToothSurface.MESIAL)).toBe(false);
      expect(isConditionCompatibleWithSurface('FRACTURA', ToothSurface.PIEZA_COMPLETA)).toBe(true);
      expect(isConditionCompatibleWithSurface('FRACTURA', ToothSurface.VESTIBULAR)).toBe(true);
    });

    it('garantiza que OdontologiaRepository no expone update ni delete sobre odontogram_versions', () => {
      const protoMethods = Object.getOwnPropertyNames(OdontologiaRepository.prototype);
      expect(protoMethods.some((m) => /delete|remove/i.test(m))).toBe(false);
      expect(protoMethods.some((m) => /updateOdontogramVersion/i.test(m))).toBe(false);
    });
  });

  describe('Versionado append-only del odontograma', () => {
    it('crea versión 1 y versión 2 manteniendo v1 intacta, exige correctionReason en v2 y rechaza duplicados', async () => {
      const v1Res = await service.createOdontogramVersion(dentistActor, patientId, {
        dentitionType: DentitionType.PERMANENTE,
        summaryNotes: 'Evaluación inicial odontológica interna',
        toothEntries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'CARIES',
            notes: 'Caries oclusal profunda',
          },
          {
            toothCode: '21',
            surface: ToothSurface.PIEZA_COMPLETA,
            conditionCode: 'ENDODONCIA',
            notes: 'Conducto sellado hace 1 año',
          },
        ],
      });

      expect(v1Res.version.versionNumber).toBe(1);
      expect(v1Res.version.previousVersionId).toBeNull();
      expect(v1Res.version.toothEntries).toHaveLength(2);
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ODONTOGRAM_VERSION_CREATED',
          module: 'odontologia',
          patientId,
        }),
      );

      // v2 sin correctionReason => 400
      await expect(
        service.createOdontogramVersion(dentistActor, patientId, {
          dentitionType: DentitionType.PERMANENTE,
          toothEntries: [
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'OBTURACION',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Par duplicado (toothCode, surface) => 400
      await expect(
        service.createOdontogramVersion(dentistActor, patientId, {
          dentitionType: DentitionType.PERMANENTE,
          correctionReason: 'Intento con duplicado',
          toothEntries: [
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'CARIES',
            },
            {
              toothCode: '16',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'OBTURACION',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Código temporal en dentición PERMANENTE => 400
      await expect(
        service.createOdontogramVersion(dentistActor, patientId, {
          dentitionType: DentitionType.PERMANENTE,
          correctionReason: 'Pieza temporal inválida',
          toothEntries: [
            {
              toothCode: '55',
              surface: ToothSurface.OCLUSAL_INCISAL,
              conditionCode: 'CARIES',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // v2 válida por ADMIN
      const v2Res = await service.createOdontogramVersion(adminActor, patientId, {
        dentitionType: DentitionType.PERMANENTE,
        summaryNotes: 'Post-restauración en consultorio',
        correctionReason: 'Restauración con resina en pieza 16',
        toothEntries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'OBTURACION',
            notes: 'Resina compuesta A2',
          },
          {
            toothCode: '21',
            surface: ToothSurface.PIEZA_COMPLETA,
            conditionCode: 'ENDODONCIA',
            notes: 'Conducto sellado hace 1 año',
          },
        ],
      });

      expect(v2Res.version.versionNumber).toBe(2);
      expect(v2Res.version.previousVersionId).toBe(v1Res.version.id);
      expect(v2Res.version.authorId).toBe(adminActor.id);

      // v1 sigue intacta en el historial
      const fetchedV1 = await service.getOdontogramVersionByNumber(doctorActor, patientId, 1);
      expect(fetchedV1.mode).toBe('READ_ONLY');
      expect(fetchedV1.canEdit).toBe(false);
      expect(fetchedV1.version.toothEntries[0].conditionCode).toBe('CARIES');

      const currentForMedico = await service.getCurrentOdontogram(doctorActor, patientId);
      expect(currentForMedico.mode).toBe('READ_ONLY');
      expect(currentForMedico.canEdit).toBe(false);
      expect(currentForMedico.currentVersion?.versionNumber).toBe(2);
      expect(currentForMedico.versionCount).toBe(2);
    });

    it('bloquea escritura para MEDICO y lectura/escritura para RECEPCION a nivel de servicio', async () => {
      await expect(
        service.createOdontogramVersion(doctorActor, patientId, {
          dentitionType: DentitionType.PERMANENTE,
          toothEntries: [],
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(service.getCurrentOdontogram(receptionActor, patientId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.createOdontogramVersion(receptionActor, patientId, {
          dentitionType: DentitionType.PERMANENTE,
          toothEntries: [],
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Enlace temporal firmado de observación solo lectura', () => {
    it('firma, verifica y devuelve vista sanitizada sin notas internas, rechazando manipulación y expiración', async () => {
      await service.createOdontogramVersion(dentistActor, patientId, {
        dentitionType: DentitionType.MIXTA,
        summaryNotes: 'NOTA INTERNA CONFIDENCIAL DE STAFF',
        toothEntries: [
          {
            toothCode: '55',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'SELLANTE',
            notes: 'Sellante preventivo intacto',
          },
        ],
      });

      const link = await service.createObservationLink(dentistActor, patientId, {
        expiresInHours: 12,
      });

      expect(link.mode).toBe('READ_ONLY');
      expect(link.canEdit).toBe(false);
      expect(link.purpose).toBe('odontogram_readonly');
      expect(link.token.startsWith('obs1.')).toBe(true);
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ODONTOGRAM_OBSERVATION_LINK_CREATED',
          patientId,
        }),
      );

      // Observación válida
      const observed = await service.observeOdontogramByToken(link.token, {
        ipAddress: '127.0.0.1',
        userAgent: 'TestBrowser/1.0',
      });

      expect(observed.mode).toBe('READ_ONLY');
      expect(observed.canEdit).toBe(false);
      expect(observed.patientId).toBe(patientId);
      expect(observed.currentVersion?.versionNumber).toBe(1);
      expect(observed.currentVersion?.toothEntries).toHaveLength(1);
      expect('summaryNotes' in (observed.currentVersion as object)).toBe(false);
      expect('correctionReason' in (observed.currentVersion as object)).toBe(false);
      expect('authorId' in (observed.currentVersion as object)).toBe(false);
      expect('appointmentId' in (observed.currentVersion as object)).toBe(false);
      expect(observed.versionTimeline).toHaveLength(1);
      expect(observed.conditionLegend).toHaveLength(12);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ODONTOGRAM_END_USER_OBSERVED',
          module: 'odontologia',
          patientId,
        }),
      );

      // Token manipulado (alteración de firma) => 401
      const tamperedSig = `${link.token.slice(0, -4)}AAAA`;
      await expect(service.observeOdontogramByToken(tamperedSig)).rejects.toThrow(
        UnauthorizedException,
      );

      // Token manipulado (payload alterado) => 401
      const [prefix, payloadB64, sig] = link.token.split('.');
      const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      decoded.patientId = '20000000-0000-4000-8000-000000000099';
      const forgedPayload = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
      await expect(
        service.observeOdontogramByToken(`${prefix}.${forgedPayload}.${sig}`),
      ).rejects.toThrow(UnauthorizedException);

      // Token expirado => 401
      const nowSec = Math.floor(Date.now() / 1000);
      const expiredToken = service.signObservationToken({
        v: 1,
        purpose: 'odontogram_readonly',
        patientId,
        iat: nowSec - 7200,
        exp: nowSec - 60,
        nonce: 'expired-nonce-1',
      });
      await expect(service.observeOdontogramByToken(expiredToken)).rejects.toThrow(
        UnauthorizedException,
      );

      // TTL fuera de rango => 400
      await expect(
        service.createObservationLink(dentistActor, patientId, { expiresInHours: 73 }),
      ).rejects.toThrow(BadRequestException);

      // MEDICO no puede generar enlaces => 403
      await expect(service.createObservationLink(doctorActor, patientId, {})).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('Planes de tratamiento (BOB DECIMAL(12,2)) y contrato para Fase 7', () => {
    it('crea plan, valida códigos FDI y precios, actualiza estados y expone getTreatmentPlanSummary', async () => {
      const plan = await service.createTreatmentPlan(dentistActor, patientId, {
        title: 'Rehabilitación integral ficticia',
        items: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            procedureName: 'Restauración con resina compuesta',
            estimatedPriceBob: 180.5,
          },
          {
            toothCode: '21',
            surface: ToothSurface.PIEZA_COMPLETA,
            procedureName: 'Corona cerámica',
            estimatedPriceBob: 950.25,
          },
        ],
      });

      expect(plan.currency).toBe('BOB');
      expect(plan.estimatedTotalBob).toBe('1130.75');
      expect(plan.items).toHaveLength(2);
      expect(plan.items[0].estimatedPriceBob).toBe('180.50');

      // Código FDI inválido => 400
      await expect(
        service.createTreatmentPlan(dentistActor, patientId, {
          title: 'Plan inválido',
          items: [
            {
              toothCode: '99',
              procedureName: 'Procedimiento inválido',
              estimatedPriceBob: 100,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Precio negativo => 400
      await expect(
        service.createTreatmentPlan(dentistActor, patientId, {
          title: 'Precio negativo',
          items: [
            {
              toothCode: '16',
              procedureName: 'Limpieza',
              estimatedPriceBob: -10,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Transiciones de estado de ítems actualizan el estado del plan
      const afterItem1InProgress = await service.updateTreatmentPlanItemStatus(
        dentistActor,
        plan.id,
        plan.items[0].id,
        { status: TreatmentPlanItemStatus.EN_PROCESO },
      );
      expect(afterItem1InProgress.status).toBe(TreatmentPlanStatus.EN_PROCESO);

      const afterItem1Done = await service.updateTreatmentPlanItemStatus(
        adminActor,
        plan.id,
        plan.items[0].id,
        { status: TreatmentPlanItemStatus.COMPLETADO },
      );
      expect(afterItem1Done.items[0].completedAt).toBeInstanceOf(Date);
      expect(afterItem1Done.status).toBe(TreatmentPlanStatus.EN_PROCESO);

      // Transición inválida desde COMPLETADO => 400
      await expect(
        service.updateTreatmentPlanItemStatus(dentistActor, plan.id, plan.items[0].id, {
          status: TreatmentPlanItemStatus.PROPUESTO,
        }),
      ).rejects.toThrow(BadRequestException);

      const afterItem2Done = await service.updateTreatmentPlanItemStatus(
        dentistActor,
        plan.id,
        plan.items[1].id,
        { status: TreatmentPlanItemStatus.COMPLETADO },
      );
      expect(afterItem2Done.status).toBe(TreatmentPlanStatus.COMPLETADO);

      // Contrato público para Fase 7 (`caja`)
      const summary = await service.getTreatmentPlanSummary(plan.id);
      expect(summary.id).toBe(plan.id);
      expect(summary.currency).toBe('BOB');
      expect(summary.estimatedTotalBob).toBe('1130.75');
      expect(summary.status).toBe(TreatmentPlanStatus.COMPLETADO);
      expect(summary.items).toHaveLength(2);

      // Plan inexistente => 404
      await expect(
        service.getTreatmentPlanSummary('20000000-0000-4000-8000-000000000999'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Integración odontologia -> caja: generateBudgetFromTreatmentPlan (RF-20 / CU-05)', () => {
    it('genera presupuesto en BOB vía CajaService con ítems elegibles (PROPUESTO/EN_PROCESO) y registra auditoría', async () => {
      const plan = await service.createTreatmentPlan(dentistActor, patientId, {
        title: 'Plan endodoncia y rehabilitación ficticio',
        items: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            procedureName: 'Restauración con resina compuesta',
            estimatedPriceBob: 180.5,
          },
          {
            toothCode: '21',
            surface: ToothSurface.PIEZA_COMPLETA,
            procedureName: 'Endodoncia unirradicular',
            estimatedPriceBob: 450,
          },
          {
            toothCode: '36',
            procedureName: 'Extracción simple',
            estimatedPriceBob: 120,
          },
          {
            procedureName: 'Profilaxis general',
            estimatedPriceBob: 90,
          },
        ],
      });

      // Item 1 -> EN_PROCESO, Item 2 -> CANCELADO, Item 3 -> COMPLETADO, Item 0 queda PROPUESTO
      await service.updateTreatmentPlanItemStatus(dentistActor, plan.id, plan.items[1].id, {
        status: TreatmentPlanItemStatus.EN_PROCESO,
      });
      await service.updateTreatmentPlanItemStatus(dentistActor, plan.id, plan.items[2].id, {
        status: TreatmentPlanItemStatus.CANCELADO,
      });
      await service.updateTreatmentPlanItemStatus(dentistActor, plan.id, plan.items[3].id, {
        status: TreatmentPlanItemStatus.COMPLETADO,
      });

      const budget = await service.generateBudgetFromTreatmentPlan(
        dentistActor,
        plan.id,
        { discountBob: 30.5, asDraft: false },
        { ipAddress: '127.0.0.1', userAgent: 'JestUnit/1.0' },
      );

      expect(cajaMock.createBudget).toHaveBeenCalledTimes(1);
      expect(cajaMock.createBudget).toHaveBeenCalledWith(
        dentistActor,
        {
          patientId,
          treatmentPlanId: plan.id,
          discountBob: 30.5,
          asDraft: false,
          items: [
            {
              treatmentPlanItemId: plan.items[0].id,
              description: 'Restauración con resina compuesta (Pieza 16 - OCLUSAL_INCISAL)',
              quantity: 1,
              unitPriceBob: 180.5,
            },
            {
              treatmentPlanItemId: plan.items[1].id,
              description: 'Endodoncia unirradicular (Pieza 21 - PIEZA_COMPLETA)',
              quantity: 1,
              unitPriceBob: 450,
            },
          ],
        },
        { ipAddress: '127.0.0.1', userAgent: 'JestUnit/1.0' },
      );

      expect(budget.treatmentPlanId).toBe(plan.id);
      expect(budget.subtotalBob).toBe('630.50');
      expect(budget.discountBob).toBe('30.50');
      expect(budget.totalBob).toBe('600.00');
      expect(budget.status).toBe(BudgetStatus.APROBADO);

      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TREATMENT_PLAN_BUDGET_GENERATED',
          module: 'odontologia',
          resourceType: 'TREATMENT_PLAN',
          resourceId: plan.id,
          patientId,
          actor: dentistActor,
          metadata: expect.objectContaining({
            budgetId: budget.id,
            itemCount: 2,
          }),
        }),
      );
    });

    it('permite seleccionar subconjunto de itemIds (incluyendo asDraft) y rechaza ítems ajenos, cancelados o duplicados', async () => {
      const plan = await service.createTreatmentPlan(adminActor, patientId, {
        title: 'Plan selectivo ficticio',
        items: [
          {
            toothCode: '11',
            procedureName: 'Carilla estética',
            estimatedPriceBob: 600,
          },
          {
            toothCode: '12',
            procedureName: 'Sellante preventivo',
            estimatedPriceBob: 110,
          },
        ],
      });

      await service.updateTreatmentPlanItemStatus(adminActor, plan.id, plan.items[1].id, {
        status: TreatmentPlanItemStatus.CANCELADO,
      });

      const draftBudget = await service.generateBudgetFromTreatmentPlan(adminActor, plan.id, {
        itemIds: [plan.items[0].id],
        asDraft: true,
      });

      expect(draftBudget.status).toBe(BudgetStatus.BORRADOR);
      expect(draftBudget.items).toHaveLength(1);
      expect(draftBudget.items[0].treatmentPlanItemId).toBe(plan.items[0].id);

      // Ítem CANCELADO => 400
      await expect(
        service.generateBudgetFromTreatmentPlan(adminActor, plan.id, {
          itemIds: [plan.items[1].id],
        }),
      ).rejects.toThrow(BadRequestException);

      // Ítem ajeno al plan => 400
      await expect(
        service.generateBudgetFromTreatmentPlan(adminActor, plan.id, {
          itemIds: ['20000000-0000-4000-8000-000000000888'],
        }),
      ).rejects.toThrow(BadRequestException);

      // Duplicado => 400
      await expect(
        service.generateBudgetFromTreatmentPlan(adminActor, plan.id, {
          itemIds: [plan.items[0].id, plan.items[0].id],
        }),
      ).rejects.toThrow(BadRequestException);

      // Plan sin ítems elegibles => 400
      await service.updateTreatmentPlanItemStatus(adminActor, plan.id, plan.items[0].id, {
        status: TreatmentPlanItemStatus.COMPLETADO,
      });
      await expect(service.generateBudgetFromTreatmentPlan(adminActor, plan.id, {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it('valida planId UUID, 404 para plan inexistente y bloquea roles MEDICO y RECEPCION con 403', async () => {
      await expect(
        service.generateBudgetFromTreatmentPlan(dentistActor, 'no-es-uuid', {}),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.generateBudgetFromTreatmentPlan(
          dentistActor,
          '20000000-0000-4000-8000-000000000999',
          {},
        ),
      ).rejects.toThrow(NotFoundException);

      await expect(
        service.generateBudgetFromTreatmentPlan(
          doctorActor,
          '20000000-0000-4000-8000-000000000999',
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.generateBudgetFromTreatmentPlan(
          receptionActor,
          '20000000-0000-4000-8000-000000000999',
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
