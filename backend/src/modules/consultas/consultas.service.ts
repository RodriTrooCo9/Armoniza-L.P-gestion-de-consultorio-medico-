import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import { hasPermission, Permission } from '../../platform/auth/permissions';
import { AuditRequestContext, AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  ConsultasRepository,
  ConsultationVersionRecord,
  ConsultationWithCurrentVersionRecord,
  SpecialtyTemplateRecord,
  SpecialtyTemplateSummaryRecord,
} from './consultas.repository';
import {
  ConsultationVersionDto,
  ConsultationVersionsHistoryDto,
  ConsultationWithCurrentVersionDto,
  CreateConsultationCorrectionDto,
  CreateConsultationDto,
  CreateSpecialtyTemplateDto,
  QueryTemplatesDto,
  SpecialtyTemplateDto,
  SpecialtyTemplateSummaryDto,
  UpdateTemplateStatusDto,
} from './dto/consultas.dto';
import {
  validateAnswersAgainstSchema,
  validateTemplateSchema,
} from './template-schema.validator';

export interface ConsultationActor {
  id: string;
  role: Role;
  sessionId?: string;
}

const SPECIALTY_CODE_REGEX = /^[A-Z0-9_-]{2,64}$/;

function assertUuidParam(id: string, fieldName: string): void {
  if (!isUUID(id)) {
    throw new BadRequestException(`${fieldName} debe ser un UUID válido`);
  }
}

function normalizeRequiredText(value: string, fieldLabel: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BadRequestException(`${fieldLabel} no puede estar vacío`);
  }
  return trimmed;
}

function normalizeSpecialtyCode(value: string): string {
  const normalized = value.trim().toUpperCase();
  if (!SPECIALTY_CODE_REGEX.test(normalized)) {
    throw new BadRequestException(
      'specialtyCode debe tener entre 2 y 64 caracteres alfanuméricos, guion o guion bajo',
    );
  }
  return normalized;
}

function toTemplateSummaryDto(
  record: SpecialtyTemplateSummaryRecord,
): SpecialtyTemplateSummaryDto {
  return {
    id: record.id,
    specialtyCode: record.specialtyCode,
    name: record.name,
    versionNumber: record.versionNumber,
    isActive: record.isActive,
  };
}

function toTemplateDto(record: SpecialtyTemplateRecord): SpecialtyTemplateDto {
  return {
    ...toTemplateSummaryDto(record),
    schemaJson: record.schemaJson,
    createdById: record.createdById,
    createdAt: record.createdAt,
  };
}

function toVersionDto(record: ConsultationVersionRecord): ConsultationVersionDto {
  return {
    id: record.id,
    consultationId: record.consultationId,
    versionNumber: record.versionNumber,
    previousVersionId: record.previousVersionId,
    answersJson: record.answersJson,
    correctionReason: record.correctionReason,
    authorId: record.authorId,
    createdAt: record.createdAt,
  };
}

function toConsultationWithCurrentDto(
  record: ConsultationWithCurrentVersionRecord,
): ConsultationWithCurrentVersionDto {
  return {
    id: record.id,
    patientId: record.patientId,
    appointmentId: record.appointmentId,
    templateId: record.templateId,
    currentVersionId: record.currentVersionId,
    createdAt: record.createdAt,
    template: toTemplateSummaryDto(record.template),
    versionCount: record.versionCount,
    currentVersion: record.currentVersion ? toVersionDto(record.currentVersion) : null,
  };
}

@Injectable()
export class ConsultasService {
  constructor(
    private readonly repository: ConsultasRepository,
    private readonly pacientes: PacientesService,
    private readonly audit: AuditoriaService,
  ) {}

  private assertCanReadTemplates(actor: ConsultationActor | undefined): void {
    if (
      !actor ||
      (actor.role !== Role.ADMIN &&
        actor.role !== Role.ODONTOLOGO &&
        actor.role !== Role.MEDICO)
    ) {
      throw new ForbiddenException(
        'Acceso denegado: solo ADMIN, ODONTOLOGO o MEDICO pueden consultar plantillas de especialidad',
      );
    }
  }

  private assertCanManageTemplates(actor: ConsultationActor | undefined): void {
    if (
      !actor ||
      actor.role !== Role.ADMIN ||
      !hasPermission(actor.role, Permission.CONSULTATIONS_TEMPLATE_MANAGE)
    ) {
      throw new ForbiddenException(
        'Acceso denegado: solo el rol ADMIN puede administrar plantillas de especialidad',
      );
    }
  }

  private assertClinicalConsultationPermission(
    actor: ConsultationActor | undefined,
    permission: Permission.CONSULTATIONS_READ | Permission.CONSULTATIONS_WRITE,
  ): void {
    if (
      !actor ||
      (actor.role !== Role.ODONTOLOGO && actor.role !== Role.MEDICO) ||
      !hasPermission(actor.role, permission)
    ) {
      throw new ForbiddenException(
        'Acceso denegado: solo profesionales clínicos autorizados (ODONTOLOGO, MEDICO) pueden acceder a consultas clínicas',
      );
    }
  }

  async listTemplates(
    actor: ConsultationActor,
    query: QueryTemplatesDto,
  ): Promise<SpecialtyTemplateDto[]> {
    this.assertCanReadTemplates(actor);

    const specialtyCode = query.specialtyCode?.trim()
      ? normalizeSpecialtyCode(query.specialtyCode)
      : undefined;

    const templates = await this.repository.findTemplates({
      specialtyCode,
      isActive: query.isActive,
    });

    return templates.map(toTemplateDto);
  }

  async createTemplate(
    actor: ConsultationActor,
    dto: CreateSpecialtyTemplateDto,
    context?: AuditRequestContext,
  ): Promise<SpecialtyTemplateDto> {
    this.assertCanManageTemplates(actor);

    const specialtyCode = normalizeSpecialtyCode(dto.specialtyCode);
    const name = normalizeRequiredText(dto.name, 'name');
    const validatedSchema = validateTemplateSchema(dto.schemaJson);
    const isActive = dto.isActive ?? true;

    const created = await this.repository.createTemplateVersion({
      specialtyCode,
      name,
      isActive,
      schemaJson: validatedSchema,
      createdById: actor.id,
    });

    await this.audit.registrarEvento({
      action: 'CONSULTATION_TEMPLATE_CREATED',
      module: 'consultas',
      resourceType: 'SPECIALTY_TEMPLATE',
      resourceId: created.id,
      actor,
      context,
      metadata: {
        specialtyCode: created.specialtyCode,
        name: created.name,
        versionNumber: created.versionNumber,
        isActive: created.isActive,
        sectionsCount: validatedSchema.sections.length,
      },
    });

    return toTemplateDto(created);
  }

  async updateTemplateStatus(
    actor: ConsultationActor,
    templateId: string,
    dto: UpdateTemplateStatusDto,
    context?: AuditRequestContext,
  ): Promise<SpecialtyTemplateDto> {
    this.assertCanManageTemplates(actor);
    assertUuidParam(templateId, 'templateId');

    const existing = await this.repository.findTemplateById(templateId);
    if (!existing) {
      throw new NotFoundException('Plantilla de especialidad no encontrada');
    }

    const updated = await this.repository.updateTemplateStatus(templateId, dto.isActive);

    await this.audit.registrarEvento({
      action: 'CONSULTATION_TEMPLATE_STATUS_UPDATED',
      module: 'consultas',
      resourceType: 'SPECIALTY_TEMPLATE',
      resourceId: updated.id,
      actor,
      context,
      metadata: {
        specialtyCode: updated.specialtyCode,
        versionNumber: updated.versionNumber,
        previousIsActive: existing.isActive,
        isActive: updated.isActive,
      },
    });

    return toTemplateDto(updated);
  }

  async listPatientConsultations(
    actor: ConsultationActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<ConsultationWithCurrentVersionDto[]> {
    this.assertClinicalConsultationPermission(actor, Permission.CONSULTATIONS_READ);
    assertUuidParam(patientId, 'patientId');

    const consultations = await this.repository.findConsultationsByPatientId(patientId);

    await this.audit.registrarAccesoClinico({
      action: 'CONSULTATION_READ',
      module: 'consultas',
      resourceType: 'CONSULTATION',
      patientId,
      actor,
      context,
      metadata: {
        consultationsCount: consultations.length,
      },
    });

    return consultations.map(toConsultationWithCurrentDto);
  }

  async getConsultationVersions(
    actor: ConsultationActor,
    consultationId: string,
    context?: AuditRequestContext,
  ): Promise<ConsultationVersionsHistoryDto> {
    this.assertClinicalConsultationPermission(actor, Permission.CONSULTATIONS_READ);
    assertUuidParam(consultationId, 'consultationId');

    const consultation = await this.repository.findConsultationByIdWithTemplate(consultationId);
    if (!consultation) {
      throw new NotFoundException('Consulta no encontrada');
    }

    const versions = await this.repository.findVersionsByConsultationId(consultationId);

    await this.audit.registrarAccesoClinico({
      action: 'CONSULTATION_HISTORY_READ',
      module: 'consultas',
      resourceType: 'CONSULTATION',
      resourceId: consultation.id,
      patientId: consultation.patientId,
      actor,
      context,
      metadata: {
        templateId: consultation.templateId,
        specialtyCode: consultation.template.specialtyCode,
        templateVersionNumber: consultation.template.versionNumber,
        versionsCount: versions.length,
      },
    });

    return {
      consultationId: consultation.id,
      patientId: consultation.patientId,
      appointmentId: consultation.appointmentId,
      templateId: consultation.templateId,
      currentVersionId: consultation.currentVersionId,
      createdAt: consultation.createdAt,
      template: toTemplateSummaryDto(consultation.template),
      versions: versions.map(toVersionDto),
    };
  }

  async createConsultation(
    actor: ConsultationActor,
    dto: CreateConsultationDto,
    context?: AuditRequestContext,
  ): Promise<ConsultationWithCurrentVersionDto> {
    this.assertClinicalConsultationPermission(actor, Permission.CONSULTATIONS_WRITE);
    assertUuidParam(dto.patientId, 'patientId');
    assertUuidParam(dto.templateId, 'templateId');

    if (dto.appointmentId !== undefined && dto.appointmentId !== null) {
      assertUuidParam(dto.appointmentId, 'appointmentId');
    }

    await this.pacientes.requireActive(dto.patientId);

    const template = await this.repository.findTemplateById(dto.templateId);
    if (!template) {
      throw new NotFoundException('Plantilla de especialidad no encontrada');
    }
    if (!template.isActive) {
      throw new BadRequestException(
        'La plantilla de especialidad seleccionada está inactiva y no admite nuevas consultas',
      );
    }

    const schema = validateTemplateSchema(template.schemaJson);
    const validatedAnswers = validateAnswersAgainstSchema(schema, dto.answersJson);

    const created = await this.repository.createConsultationWithFirstVersion({
      patientId: dto.patientId,
      appointmentId: dto.appointmentId ?? null,
      templateId: template.id,
      answersJson: validatedAnswers,
      authorId: actor.id,
    });

    await this.audit.registrarAccesoClinico({
      action: 'CONSULTATION_CREATED',
      module: 'consultas',
      resourceType: 'CONSULTATION',
      resourceId: created.id,
      patientId: created.patientId,
      actor,
      context,
      metadata: {
        templateId: created.templateId,
        specialtyCode: created.template.specialtyCode,
        templateVersionNumber: created.template.versionNumber,
        versionId: created.currentVersion?.id ?? null,
        versionNumber: 1,
        appointmentId: created.appointmentId,
      },
    });

    return toConsultationWithCurrentDto(created);
  }

  async createCorrection(
    actor: ConsultationActor,
    consultationId: string,
    dto: CreateConsultationCorrectionDto,
    context?: AuditRequestContext,
  ): Promise<ConsultationWithCurrentVersionDto> {
    this.assertClinicalConsultationPermission(actor, Permission.CONSULTATIONS_WRITE);
    assertUuidParam(consultationId, 'consultationId');

    const correctionReason = normalizeRequiredText(dto.correctionReason, 'correctionReason');

    const existing = await this.repository.findConsultationByIdWithTemplate(consultationId);
    if (!existing) {
      throw new NotFoundException('Consulta no encontrada');
    }

    // Valida siempre contra el esquema de la versión ORIGINAL de plantilla de la consulta (RF-23, CU-06).
    const originalSchema = validateTemplateSchema(existing.template.schemaJson);
    const validatedAnswers = validateAnswersAgainstSchema(originalSchema, dto.answersJson);

    const updated = await this.repository.appendCorrectionVersion({
      consultationId,
      answersJson: validatedAnswers,
      correctionReason,
      authorId: actor.id,
    });

    if (!updated || !updated.currentVersion) {
      throw new NotFoundException('Consulta sin versiones previas');
    }

    await this.audit.registrarAccesoClinico({
      action: 'CONSULTATION_CORRECTED',
      module: 'consultas',
      resourceType: 'CONSULTATION',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        templateId: updated.templateId,
        specialtyCode: updated.template.specialtyCode,
        templateVersionNumber: updated.template.versionNumber,
        versionId: updated.currentVersion.id,
        versionNumber: updated.currentVersion.versionNumber,
        previousVersionId: updated.currentVersion.previousVersionId,
        correctionReason,
      },
    });

    return toConsultationWithCurrentDto(updated);
  }
}
