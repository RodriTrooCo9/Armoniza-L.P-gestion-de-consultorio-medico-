import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  DentitionType,
  Prisma,
  Role,
  ToothSurface,
  TreatmentPlanItemStatus,
  TreatmentPlanStatus,
} from '@prisma/client';
import { isUUID } from 'class-validator';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  canModifyOdontogram,
  hasPermission,
  Permission,
} from '../../platform/auth/permissions';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuditRequestContext } from '../auditoria/auditoria.service';
import { CajaService } from '../caja/caja.module';
import { BudgetResponseDto } from '../caja/dto/caja.dto';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  CreateObservationLinkDto,
  CreateOdontogramVersionDto,
  CreateTreatmentPlanDto,
  EndUserObservationResponseDto,
  GenerateBudgetFromPlanDto,
  ObservationLinkResponseDto,
  OdontogramCurrentResponseDto,
  OdontogramToothEntryViewDto,
  OdontogramVersionViewDto,
  SanitizedOdontogramVersionDto,
  TreatmentPlanItemResponseDto,
  TreatmentPlanResponseDto,
  UpdateTreatmentPlanItemStatusDto,
} from './dto/odontologia.dto';
import {
  DENTAL_CONDITIONS,
  FDI_PERMANENT_TEETH,
  FDI_TEMPORAL_TEETH,
  getDentalCondition,
  getFdiCatalog,
  isConditionCompatibleWithSurface,
  isValidConditionCode,
  isValidFdiToothCode,
  isValidToothForDentition,
  isValidToothSurface,
} from './fdi-catalog';
import {
  OdontologiaRepository,
  OdontogramToothEntryRecord,
  OdontogramVersionRecord,
  TreatmentPlanItemRecord,
  TreatmentPlanRecord,
} from './odontologia.repository';

export interface OdontologiaActor {
  id: string;
  role: Role;
  sessionId?: string;
}

export interface ObservationTokenPayload {
  v: 1;
  purpose: 'odontogram_readonly';
  patientId: string;
  iat: number;
  exp: number;
  nonce: string;
}

export interface TreatmentPlanItemSummary {
  id: string;
  toothCode: string | null;
  surface: ToothSurface | null;
  procedureName: string;
  estimatedPriceBob: string;
  status: TreatmentPlanItemStatus;
}

export interface TreatmentPlanSummary {
  id: string;
  patientId: string;
  authorId: string;
  title: string;
  status: TreatmentPlanStatus;
  currency: 'BOB';
  estimatedTotalBob: string;
  items: TreatmentPlanItemSummary[];
  createdAt: Date;
  updatedAt: Date;
}

const OBSERVATION_TOKEN_PREFIX = 'obs1';
const OBSERVATION_DOMAIN_SEPARATOR = 'consultorio:odontogram-observation-readonly:v1';
const DEFAULT_OBSERVATION_TTL_HOURS = 24;
const MAX_OBSERVATION_TTL_HOURS = 72;

const ALLOWED_ITEM_STATUS_TRANSITIONS: Readonly<
  Record<TreatmentPlanItemStatus, readonly TreatmentPlanItemStatus[]>
> = Object.freeze({
  [TreatmentPlanItemStatus.PROPUESTO]: Object.freeze([
    TreatmentPlanItemStatus.EN_PROCESO,
    TreatmentPlanItemStatus.COMPLETADO,
    TreatmentPlanItemStatus.CANCELADO,
  ]),
  [TreatmentPlanItemStatus.EN_PROCESO]: Object.freeze([
    TreatmentPlanItemStatus.COMPLETADO,
    TreatmentPlanItemStatus.CANCELADO,
  ]),
  [TreatmentPlanItemStatus.COMPLETADO]: Object.freeze([]),
  [TreatmentPlanItemStatus.CANCELADO]: Object.freeze([]),
});

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getObservationSigningKey(): Buffer {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (
    !secret ||
    Buffer.byteLength(secret) < 32 ||
    secret.startsWith('CAMBIAR_') ||
    secret === 'dev_access_secret_change_me_min_32_chars'
  ) {
    throw new InternalServerErrorException(
      'Configura JWT_ACCESS_SECRET con al menos 32 bytes aleatorios para firmar enlaces de observación',
    );
  }
  return createHmac('sha256', secret).update(OBSERVATION_DOMAIN_SEPARATOR).digest();
}

function parseBobToCentavos(value: Prisma.Decimal | string | number): number {
  const normalized = typeof value === 'number' ? value.toFixed(2) : value.toString().trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) {
    throw new BadRequestException('Monto en BOB inválido');
  }
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? '').padEnd(2, '0'));
  return whole * 100 + frac;
}

function formatCentavosToBob(centavos: number): string {
  const whole = Math.floor(centavos / 100);
  const frac = Math.abs(centavos % 100);
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

function toPrismaDecimalBob(value: number): Prisma.Decimal {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 9999999999.99) {
    throw new BadRequestException('estimatedPriceBob debe ser un monto válido mayor o igual a 0');
  }
  const roundedCentavos = Math.round(value * 100);
  return new Prisma.Decimal(formatCentavosToBob(roundedCentavos));
}

function toEntryView(entry: OdontogramToothEntryRecord): OdontogramToothEntryViewDto {
  const condition = getDentalCondition(entry.conditionCode);
  return {
    id: entry.id,
    toothCode: entry.toothCode,
    surface: entry.surface,
    conditionCode: entry.conditionCode,
    conditionLabel: condition?.label ?? entry.conditionCode,
    conditionColor: condition?.color ?? '#64748B',
    notes: entry.notes,
  };
}

function toVersionView(version: OdontogramVersionRecord): OdontogramVersionViewDto {
  return {
    id: version.id,
    odontogramId: version.odontogramId,
    appointmentId: version.appointmentId,
    versionNumber: version.versionNumber,
    previousVersionId: version.previousVersionId,
    dentitionType: version.dentitionType,
    summaryNotes: version.summaryNotes,
    correctionReason: version.correctionReason,
    authorId: version.authorId,
    createdAt: version.createdAt,
    toothEntries: version.toothEntries.map(toEntryView),
  };
}

function toSanitizedObservationVersion(
  version: OdontogramVersionRecord,
): SanitizedOdontogramVersionDto {
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    dentitionType: version.dentitionType,
    createdAt: version.createdAt,
    toothEntries: version.toothEntries.map(toEntryView),
  };
}

function toTreatmentPlanItemDto(item: TreatmentPlanItemRecord): TreatmentPlanItemResponseDto {
  const centavos = parseBobToCentavos(item.estimatedPriceBob);
  return {
    id: item.id,
    treatmentPlanId: item.treatmentPlanId,
    toothCode: item.toothCode,
    surface: item.surface,
    procedureName: item.procedureName,
    estimatedPriceBob: formatCentavosToBob(centavos),
    status: item.status,
    completedAt: item.completedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function toTreatmentPlanDto(plan: TreatmentPlanRecord): TreatmentPlanResponseDto {
  let totalCentavos = 0;
  const items = plan.items.map((item) => {
    totalCentavos += parseBobToCentavos(item.estimatedPriceBob);
    return toTreatmentPlanItemDto(item);
  });

  return {
    id: plan.id,
    patientId: plan.patientId,
    authorId: plan.authorId,
    title: plan.title,
    status: plan.status,
    currency: 'BOB',
    estimatedTotalBob: formatCentavosToBob(totalCentavos),
    items,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

@Injectable()
export class OdontologiaService {
  constructor(
    private readonly repository: OdontologiaRepository,
    private readonly pacientes: PacientesService,
    private readonly audit: AuditoriaService,
    private readonly cajaService: CajaService,
  ) {}

  getCatalog() {
    return getFdiCatalog();
  }

  async getCurrentOdontogram(
    actor: OdontologiaActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<OdontogramCurrentResponseDto> {
    this.assertPermission(actor, Permission.ODONTOGRAM_READ);
    await this.requireValidActivePatient(patientId);

    const aggregate = await this.repository.findOdontogramWithCurrentVersion(patientId);
    const canEdit = canModifyOdontogram(actor.role);
    const mode: 'EDIT' | 'READ_ONLY' = canEdit ? 'EDIT' : 'READ_ONLY';

    await this.audit.registrarAccesoClinico({
      action: 'ODONTOGRAM_READ',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM',
      resourceId: aggregate?.id,
      patientId,
      actor,
      context,
      metadata: {
        mode,
        canEdit,
        versionNumber: aggregate?.currentVersion?.versionNumber ?? null,
      },
    });

    return {
      patientId,
      odontogramId: aggregate?.id ?? null,
      mode,
      canEdit,
      currentVersion: aggregate?.currentVersion ? toVersionView(aggregate.currentVersion) : null,
      versionCount: aggregate?.versionCount ?? 0,
      catalogSummary: {
        totalPermanentTeeth: FDI_PERMANENT_TEETH.length,
        totalTemporalTeeth: FDI_TEMPORAL_TEETH.length,
        conditions: DENTAL_CONDITIONS,
      },
    };
  }

  async getOdontogramVersions(
    actor: OdontologiaActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<{
    patientId: string;
    odontogramId: string | null;
    mode: 'EDIT' | 'READ_ONLY';
    canEdit: boolean;
    versions: OdontogramVersionViewDto[];
  }> {
    this.assertPermission(actor, Permission.ODONTOGRAM_READ);
    await this.requireValidActivePatient(patientId);

    const result = await this.repository.findOdontogramVersions(patientId);
    const canEdit = canModifyOdontogram(actor.role);
    const mode: 'EDIT' | 'READ_ONLY' = canEdit ? 'EDIT' : 'READ_ONLY';

    await this.audit.registrarAccesoClinico({
      action: 'ODONTOGRAM_HISTORY_READ',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM',
      resourceId: result?.odontogramId,
      patientId,
      actor,
      context,
      metadata: {
        mode,
        versionCount: result?.versions.length ?? 0,
      },
    });

    return {
      patientId,
      odontogramId: result?.odontogramId ?? null,
      mode,
      canEdit,
      versions: result ? result.versions.map(toVersionView) : [],
    };
  }

  async getOdontogramVersionByNumber(
    actor: OdontologiaActor,
    patientId: string,
    versionNumber: number,
    context?: AuditRequestContext,
  ): Promise<{
    patientId: string;
    odontogramId: string;
    mode: 'EDIT' | 'READ_ONLY';
    canEdit: boolean;
    version: OdontogramVersionViewDto;
  }> {
    this.assertPermission(actor, Permission.ODONTOGRAM_READ);
    if (!Number.isInteger(versionNumber) || versionNumber < 1) {
      throw new BadRequestException('versionNumber debe ser un entero positivo');
    }
    await this.requireValidActivePatient(patientId);

    const found = await this.repository.findOdontogramVersionByNumber(patientId, versionNumber);
    if (!found) {
      throw new NotFoundException(
        `No existe la versión ${versionNumber} del odontograma para este paciente`,
      );
    }

    const canEdit = canModifyOdontogram(actor.role);
    const mode: 'EDIT' | 'READ_ONLY' = canEdit ? 'EDIT' : 'READ_ONLY';

    await this.audit.registrarAccesoClinico({
      action: 'ODONTOGRAM_VERSION_READ',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM_VERSION',
      resourceId: found.version.id,
      patientId,
      actor,
      context,
      metadata: {
        mode,
        versionNumber: found.version.versionNumber,
      },
    });

    return {
      patientId,
      odontogramId: found.odontogramId,
      mode,
      canEdit,
      version: toVersionView(found.version),
    };
  }

  async createOdontogramVersion(
    actor: OdontologiaActor,
    patientId: string,
    dto: CreateOdontogramVersionDto,
    context?: AuditRequestContext,
  ): Promise<{
    patientId: string;
    odontogramId: string;
    mode: 'EDIT';
    canEdit: true;
    version: OdontogramVersionViewDto;
  }> {
    this.assertOdontogramWrite(actor);
    await this.requireValidActivePatient(patientId);

    const dentitionType = dto.dentitionType ?? DentitionType.PERMANENTE;
    if (!Object.values(DentitionType).includes(dentitionType)) {
      throw new BadRequestException('dentitionType inválido');
    }

    const appointmentId = normalizeOptionalString(dto.appointmentId);
    if (appointmentId && !isUUID(appointmentId)) {
      throw new BadRequestException('appointmentId debe ser un UUID válido');
    }

    const rawEntries = dto.toothEntries ?? dto.entries;
    if (dto.toothEntries !== undefined && dto.entries !== undefined) {
      throw new BadRequestException('Envía únicamente toothEntries o entries, no ambos');
    }
    if (!Array.isArray(rawEntries)) {
      throw new BadRequestException('Debe enviar toothEntries (o entries) como un arreglo');
    }

    const normalizedEntries = this.validateAndNormalizeToothEntries(rawEntries, dentitionType);

    const latestMeta = await this.repository.findLatestVersionMeta(patientId);
    const correctionReason = normalizeOptionalString(dto.correctionReason);
    if (latestMeta && latestMeta.versionNumber >= 1 && !correctionReason) {
      throw new BadRequestException(
        'El motivo de corrección (correctionReason) es obligatorio a partir de la versión 2',
      );
    }

    const created = await this.repository.appendOdontogramVersion({
      patientId,
      appointmentId,
      dentitionType,
      summaryNotes: normalizeOptionalString(dto.summaryNotes),
      correctionReason,
      authorId: actor.id,
      toothEntries: normalizedEntries,
    });

    await this.audit.registrarAccesoClinico({
      action: 'ODONTOGRAM_VERSION_CREATED',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM_VERSION',
      resourceId: created.version.id,
      patientId,
      actor,
      context,
      metadata: {
        odontogramId: created.odontogramId,
        versionNumber: created.version.versionNumber,
        previousVersionId: created.version.previousVersionId,
        dentitionType,
        entryCount: created.version.toothEntries.length,
        hasCorrectionReason: Boolean(correctionReason),
      },
    });

    return {
      patientId,
      odontogramId: created.odontogramId,
      mode: 'EDIT',
      canEdit: true,
      version: toVersionView(created.version),
    };
  }

  async createObservationLink(
    actor: OdontologiaActor,
    patientId: string,
    dto?: CreateObservationLinkDto,
    context?: AuditRequestContext,
  ): Promise<ObservationLinkResponseDto> {
    this.assertOdontogramWrite(actor);
    await this.requireValidActivePatient(patientId);

    const expiresInHours = dto?.expiresInHours ?? DEFAULT_OBSERVATION_TTL_HOURS;
    if (
      !Number.isInteger(expiresInHours) ||
      expiresInHours < 1 ||
      expiresInHours > MAX_OBSERVATION_TTL_HOURS
    ) {
      throw new BadRequestException(
        `expiresInHours debe ser un entero entre 1 y ${MAX_OBSERVATION_TTL_HOURS}`,
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + expiresInHours * 3600;
    const payload: ObservationTokenPayload = {
      v: 1,
      purpose: 'odontogram_readonly',
      patientId,
      iat: nowSec,
      exp: expSec,
      nonce: randomBytes(12).toString('base64url'),
    };

    const token = this.signObservationToken(payload);
    const expiresAt = new Date(expSec * 1000).toISOString();

    await this.audit.registrarAccesoClinico({
      action: 'ODONTOGRAM_OBSERVATION_LINK_CREATED',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM_OBSERVATION_LINK',
      patientId,
      actor,
      context,
      metadata: {
        purpose: payload.purpose,
        expiresInHours,
        expiresAt,
      },
    });

    return {
      token,
      observationPath: `/odontograma/observacion/${token}`,
      apiPath: `/api/v1/odontologia/observacion/${token}`,
      patientId,
      mode: 'READ_ONLY',
      canEdit: false,
      purpose: 'odontogram_readonly',
      expiresAt,
      expiresInHours,
    };
  }

  async observeOdontogramByToken(
    token: string,
    context?: AuditRequestContext,
  ): Promise<EndUserObservationResponseDto> {
    const payload = this.verifyObservationToken(token);
    await this.requireValidActivePatient(payload.patientId);

    const versionsResult = await this.repository.findOdontogramVersions(payload.patientId);
    const versions = versionsResult?.versions ?? [];
    const currentVersion = versions[0] ?? null;

    await this.audit.registrarEvento({
      action: 'ODONTOGRAM_END_USER_OBSERVED',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM',
      resourceId: versionsResult?.odontogramId,
      patientId: payload.patientId,
      context,
      metadata: {
        observerType: 'END_USER_READONLY_TOKEN',
        purpose: payload.purpose,
        versionNumber: currentVersion?.versionNumber ?? null,
      },
    });

    return {
      mode: 'READ_ONLY',
      canEdit: false,
      patientId: payload.patientId,
      odontogramId: versionsResult?.odontogramId ?? null,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      currentVersion: currentVersion ? toSanitizedObservationVersion(currentVersion) : null,
      versionTimeline: versions.map((version) => ({
        versionNumber: version.versionNumber,
        dentitionType: version.dentitionType,
        createdAt: version.createdAt,
        entryCount: version.toothEntries.length,
      })),
      conditionLegend: DENTAL_CONDITIONS,
    };
  }

  async listTreatmentPlans(
    actor: OdontologiaActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<TreatmentPlanResponseDto[]> {
    this.assertPermission(actor, Permission.TREATMENT_PLAN_READ);
    await this.requireValidActivePatient(patientId);

    const plans = await this.repository.findTreatmentPlansByPatient(patientId);

    await this.audit.registrarAccesoClinico({
      action: 'TREATMENT_PLAN_READ',
      module: 'odontologia',
      resourceType: 'TREATMENT_PLAN',
      patientId,
      actor,
      context,
      metadata: { count: plans.length },
    });

    return plans.map(toTreatmentPlanDto);
  }

  async createTreatmentPlan(
    actor: OdontologiaActor,
    patientId: string,
    dto: CreateTreatmentPlanDto,
    context?: AuditRequestContext,
  ): Promise<TreatmentPlanResponseDto> {
    this.assertTreatmentPlanWrite(actor);
    await this.requireValidActivePatient(patientId);

    const title = normalizeOptionalString(dto.title);
    if (!title || title.length < 2) {
      throw new BadRequestException('El título del plan de tratamiento es obligatorio');
    }

    const status = dto.status ?? TreatmentPlanStatus.PROPUESTO;
    if (status !== TreatmentPlanStatus.BORRADOR && status !== TreatmentPlanStatus.PROPUESTO) {
      throw new BadRequestException(
        'Un nuevo plan de tratamiento solo puede iniciar en estado BORRADOR o PROPUESTO',
      );
    }

    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('El plan de tratamiento debe incluir al menos un ítem');
    }

    const normalizedItems = dto.items.map((item, idx) => {
      const toothCode = normalizeOptionalString(item.toothCode);
      if (toothCode && !isValidFdiToothCode(toothCode)) {
        throw new BadRequestException(
          `Ítem #${idx + 1}: código FDI "${toothCode}" inválido (use permanente 11..48 o temporal 51..85)`,
        );
      }

      const surface = item.surface ?? null;
      if (surface && !isValidToothSurface(surface)) {
        throw new BadRequestException(`Ítem #${idx + 1}: superficie dental inválida`);
      }

      const procedureName = normalizeOptionalString(item.procedureName);
      if (!procedureName || procedureName.length < 2) {
        throw new BadRequestException(
          `Ítem #${idx + 1}: procedureName es obligatorio y debe tener al menos 2 caracteres`,
        );
      }

      return {
        toothCode,
        surface,
        procedureName,
        estimatedPriceBob: toPrismaDecimalBob(item.estimatedPriceBob),
      };
    });

    const created = await this.repository.createTreatmentPlan({
      patientId,
      authorId: actor.id,
      title,
      status,
      items: normalizedItems,
    });

    const result = toTreatmentPlanDto(created);

    await this.audit.registrarAccesoClinico({
      action: 'TREATMENT_PLAN_CREATED',
      module: 'odontologia',
      resourceType: 'TREATMENT_PLAN',
      resourceId: created.id,
      patientId,
      actor,
      context,
      metadata: {
        status: created.status,
        itemCount: created.items.length,
        estimatedTotalBob: result.estimatedTotalBob,
      },
    });

    return result;
  }

  async updateTreatmentPlanItemStatus(
    actor: OdontologiaActor,
    planId: string,
    itemId: string,
    dto: UpdateTreatmentPlanItemStatusDto,
    context?: AuditRequestContext,
  ): Promise<TreatmentPlanResponseDto> {
    this.assertTreatmentPlanWrite(actor);

    if (!isUUID(planId) || !isUUID(itemId)) {
      throw new BadRequestException('planId e itemId deben ser UUID válidos');
    }

    if (!Object.values(TreatmentPlanItemStatus).includes(dto.status)) {
      throw new BadRequestException('Estado de ítem de plan de tratamiento inválido');
    }

    const plan = await this.repository.findTreatmentPlanById(planId);
    if (!plan) {
      throw new NotFoundException('Plan de tratamiento no encontrado');
    }

    const targetItem = plan.items.find((item) => item.id === itemId);
    if (!targetItem) {
      throw new NotFoundException('Ítem no encontrado en el plan de tratamiento indicado');
    }

    const allowedNext = ALLOWED_ITEM_STATUS_TRANSITIONS[targetItem.status] ?? [];
    if (!allowedNext.includes(dto.status)) {
      throw new BadRequestException(
        `Transición de estado inválida para el ítem: ${targetItem.status} -> ${dto.status}`,
      );
    }

    const completedAt =
      dto.status === TreatmentPlanItemStatus.COMPLETADO ? new Date() : targetItem.completedAt;

    const simulatedStatuses = plan.items.map((item) =>
      item.id === itemId ? dto.status : item.status,
    );
    const nextPlanStatus = this.computeNextPlanStatus(plan.status, simulatedStatuses);

    const updatedPlan = await this.repository.updateTreatmentPlanItemStatus({
      planId,
      itemId,
      status: dto.status,
      completedAt,
      nextPlanStatus,
    });

    await this.audit.registrarAccesoClinico({
      action: 'TREATMENT_PLAN_ITEM_STATUS_UPDATED',
      module: 'odontologia',
      resourceType: 'TREATMENT_PLAN_ITEM',
      resourceId: itemId,
      patientId: plan.patientId,
      actor,
      context,
      metadata: {
        treatmentPlanId: planId,
        previousStatus: targetItem.status,
        newStatus: dto.status,
        planStatus: updatedPlan.status,
      },
    });

    return toTreatmentPlanDto(updatedPlan);
  }

  /**
   * Contrato público exportado para integración con Fase 7 (`caja` / presupuestos).
   */
  async getTreatmentPlanSummary(planId: string): Promise<TreatmentPlanSummary> {
    if (!isUUID(planId)) {
      throw new BadRequestException('planId debe ser un UUID válido');
    }

    const plan = await this.repository.findTreatmentPlanById(planId);
    if (!plan) {
      throw new NotFoundException('Plan de tratamiento no encontrado');
    }

    let totalCentavos = 0;
    const items: TreatmentPlanItemSummary[] = plan.items.map((item) => {
      const centavos = parseBobToCentavos(item.estimatedPriceBob);
      totalCentavos += centavos;
      return {
        id: item.id,
        toothCode: item.toothCode,
        surface: item.surface,
        procedureName: item.procedureName,
        estimatedPriceBob: formatCentavosToBob(centavos),
        status: item.status,
      };
    });

    return {
      id: plan.id,
      patientId: plan.patientId,
      authorId: plan.authorId,
      title: plan.title,
      status: plan.status,
      currency: 'BOB',
      estimatedTotalBob: formatCentavosToBob(totalCentavos),
      items,
      createdAt: plan.createdAt,
      updatedAt: plan.updatedAt,
    };
  }

  /**
   * Genera un presupuesto en Caja (`CajaService.createBudget`) a partir de los ítems
   * elegibles de un plan de tratamiento odontológico (RF-20 / CU-05).
   */
  async generateBudgetFromTreatmentPlan(
    actor: OdontologiaActor,
    planId: string,
    dto: GenerateBudgetFromPlanDto = {},
    context?: AuditRequestContext,
  ): Promise<BudgetResponseDto> {
    this.assertTreatmentPlanWrite(actor);
    this.assertPermission(actor, Permission.CAJA_WRITE);

    if (!isUUID(planId)) {
      throw new BadRequestException('planId debe ser un UUID válido');
    }

    const plan = await this.repository.findTreatmentPlanById(planId);
    if (!plan) {
      throw new NotFoundException('Plan de tratamiento no encontrado');
    }

    let selectedItems: TreatmentPlanItemRecord[];
    if (dto?.itemIds !== undefined) {
      if (!Array.isArray(dto.itemIds) || dto.itemIds.length === 0) {
        throw new BadRequestException('itemIds debe contener al menos un UUID válido');
      }

      const itemsById = new Map(plan.items.map((item) => [item.id, item]));
      const seenIds = new Set<string>();
      selectedItems = [];

      for (const itemId of dto.itemIds) {
        if (typeof itemId !== 'string' || !isUUID(itemId)) {
          throw new BadRequestException('Todos los itemIds deben ser UUID válidos');
        }
        if (seenIds.has(itemId)) {
          throw new BadRequestException('itemIds no debe contener identificadores duplicados');
        }
        seenIds.add(itemId);

        const item = itemsById.get(itemId);
        if (!item) {
          throw new BadRequestException(
            `El ítem ${itemId} no pertenece al plan de tratamiento indicado`,
          );
        }
        if (item.status === TreatmentPlanItemStatus.CANCELADO) {
          throw new BadRequestException(
            `El ítem ${itemId} está CANCELADO y no puede incluirse en un presupuesto`,
          );
        }
        selectedItems.push(item);
      }
    } else {
      selectedItems = plan.items.filter(
        (item) =>
          item.status === TreatmentPlanItemStatus.PROPUESTO ||
          item.status === TreatmentPlanItemStatus.EN_PROCESO,
      );
    }

    if (selectedItems.length === 0) {
      throw new BadRequestException(
        'El plan de tratamiento no tiene ítems elegibles para generar un presupuesto',
      );
    }

    const budget = await this.cajaService.createBudget(
      actor,
      {
        patientId: plan.patientId,
        treatmentPlanId: plan.id,
        discountBob: dto?.discountBob,
        asDraft: dto?.asDraft,
        items: selectedItems.map((item) => {
          const centavos = parseBobToCentavos(item.estimatedPriceBob);
          const locationSuffix = item.toothCode
            ? item.surface
              ? ` (Pieza ${item.toothCode} - ${item.surface})`
              : ` (Pieza ${item.toothCode})`
            : '';
          const description = `${item.procedureName}${locationSuffix}`.slice(0, 250);
          return {
            treatmentPlanItemId: item.id,
            description,
            quantity: 1,
            unitPriceBob: Number(formatCentavosToBob(centavos)),
          };
        }),
      },
      context,
    );

    await this.audit.registrarEvento({
      action: 'TREATMENT_PLAN_BUDGET_GENERATED',
      module: 'odontologia',
      resourceType: 'TREATMENT_PLAN',
      resourceId: plan.id,
      patientId: plan.patientId,
      actor,
      context,
      metadata: {
        budgetId: budget.id,
        itemCount: selectedItems.length,
        itemIds: selectedItems.map((item) => item.id),
        discountBob: budget.discountBob,
        totalBob: budget.totalBob,
        status: budget.status,
      },
    });

    return budget;
  }

  signObservationToken(payload: ObservationTokenPayload): string {
    const key = getObservationSigningKey();
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signingInput = `${OBSERVATION_TOKEN_PREFIX}.${encodedPayload}`;
    const signature = createHmac('sha256', key).update(signingInput).digest('base64url');
    return `${signingInput}.${signature}`;
  }

  verifyObservationToken(token: string): ObservationTokenPayload {
    if (typeof token !== 'string' || token.length < 20 || token.length > 2048) {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== OBSERVATION_TOKEN_PREFIX) {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    const [, encodedPayload, providedSignature] = parts;
    const key = getObservationSigningKey();
    const signingInput = `${OBSERVATION_TOKEN_PREFIX}.${encodedPayload}`;
    const expectedDigest = createHmac('sha256', key).update(signingInput).digest();
    const providedDigest = Buffer.from(providedSignature, 'base64url');

    if (
      providedDigest.length !== expectedDigest.length ||
      providedDigest.toString('base64url') !== providedSignature ||
      !timingSafeEqual(expectedDigest, providedDigest)
    ) {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    const candidate = parsed as Partial<ObservationTokenPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      candidate.v !== 1 ||
      candidate.purpose !== 'odontogram_readonly' ||
      typeof candidate.patientId !== 'string' ||
      !isUUID(candidate.patientId) ||
      typeof candidate.iat !== 'number' ||
      typeof candidate.exp !== 'number' ||
      typeof candidate.nonce !== 'string' ||
      candidate.exp <= nowSec
    ) {
      throw new UnauthorizedException('Enlace de observación inválido o expirado');
    }

    return candidate as ObservationTokenPayload;
  }

  private async requireValidActivePatient(patientId: string): Promise<void> {
    if (!isUUID(patientId)) {
      throw new BadRequestException('patientId debe ser un UUID válido');
    }
    await this.pacientes.requireActive(patientId);
  }

  private assertPermission(actor: OdontologiaActor, permission: Permission): void {
    if (!actor?.role || !hasPermission(actor.role, permission)) {
      throw new ForbiddenException('No tienes permisos suficientes para esta operación');
    }
  }

  private assertOdontogramWrite(actor: OdontologiaActor): void {
    if (
      !actor?.role ||
      (actor.role !== Role.ADMIN && actor.role !== Role.ODONTOLOGO) ||
      !canModifyOdontogram(actor.role)
    ) {
      throw new ForbiddenException(
        'Solo ADMIN y ODONTOLOGO pueden modificar el odontograma avanzado',
      );
    }
  }

  private assertTreatmentPlanWrite(actor: OdontologiaActor): void {
    if (
      !actor?.role ||
      (actor.role !== Role.ADMIN && actor.role !== Role.ODONTOLOGO) ||
      !hasPermission(actor.role, Permission.TREATMENT_PLAN_WRITE)
    ) {
      throw new ForbiddenException(
        'Solo ADMIN y ODONTOLOGO pueden crear o modificar planes de tratamiento',
      );
    }
  }

  private validateAndNormalizeToothEntries(
    entries: NonNullable<CreateOdontogramVersionDto['toothEntries']>,
    dentitionType: DentitionType,
  ) {
    if (!Array.isArray(entries)) {
      throw new BadRequestException('toothEntries debe ser una lista');
    }

    const seenPairs = new Set<string>();
    return entries.map((entry, idx) => {
      const toothCode = entry.toothCode?.trim() ?? '';
      if (!isValidToothForDentition(toothCode, dentitionType)) {
        throw new BadRequestException(
          `Entrada #${idx + 1}: código FDI "${toothCode}" no es válido para dentición ${dentitionType}`,
        );
      }

      if (!isValidToothSurface(entry.surface)) {
        throw new BadRequestException(`Entrada #${idx + 1}: superficie "${entry.surface}" inválida`);
      }

      const conditionCode = entry.conditionCode?.trim().toUpperCase() ?? '';
      if (!isValidConditionCode(conditionCode)) {
        throw new BadRequestException(
          `Entrada #${idx + 1}: condición dental "${conditionCode}" no reconocida en el catálogo`,
        );
      }

      if (!isConditionCompatibleWithSurface(conditionCode, entry.surface)) {
        throw new BadRequestException(
          `Entrada #${idx + 1}: la condición "${conditionCode}" no es compatible con la superficie "${entry.surface}"`,
        );
      }

      const pairKey = `${toothCode}:${entry.surface}`;
      if (seenPairs.has(pairKey)) {
        throw new BadRequestException(
          `Par duplicado (pieza ${toothCode}, superficie ${entry.surface}) en la misma versión del odontograma`,
        );
      }
      seenPairs.add(pairKey);

      return {
        toothCode,
        surface: entry.surface,
        conditionCode,
        notes: normalizeOptionalString(entry.notes),
      };
    });
  }

  private computeNextPlanStatus(
    currentStatus: TreatmentPlanStatus,
    itemStatuses: TreatmentPlanItemStatus[],
  ): TreatmentPlanStatus {
    if (itemStatuses.every((status) => status === TreatmentPlanItemStatus.CANCELADO)) {
      return TreatmentPlanStatus.CANCELADO;
    }
    const nonCancelled = itemStatuses.filter((status) => status !== TreatmentPlanItemStatus.CANCELADO);
    if (
      nonCancelled.length > 0 &&
      nonCancelled.every((status) => status === TreatmentPlanItemStatus.COMPLETADO)
    ) {
      return TreatmentPlanStatus.COMPLETADO;
    }
    if (
      itemStatuses.some(
        (status) =>
          status === TreatmentPlanItemStatus.EN_PROCESO ||
          status === TreatmentPlanItemStatus.COMPLETADO,
      )
    ) {
      return TreatmentPlanStatus.EN_PROCESO;
    }
    return currentStatus;
  }
}
