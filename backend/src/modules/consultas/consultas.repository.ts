import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { TemplateSchemaDefinition } from './template-schema.validator';

export const SPECIALTY_TEMPLATE_SUMMARY_SELECT = {
  id: true,
  specialtyCode: true,
  name: true,
  versionNumber: true,
  isActive: true,
} satisfies Prisma.SpecialtyTemplateSelect;

export const SPECIALTY_TEMPLATE_SELECT = {
  ...SPECIALTY_TEMPLATE_SUMMARY_SELECT,
  schemaJson: true,
  createdById: true,
  createdAt: true,
} satisfies Prisma.SpecialtyTemplateSelect;

export const CONSULTATION_VERSION_SELECT = {
  id: true,
  consultationId: true,
  versionNumber: true,
  previousVersionId: true,
  answersJson: true,
  correctionReason: true,
  authorId: true,
  createdAt: true,
} satisfies Prisma.ConsultationVersionSelect;

export const CONSULTATION_SELECT = {
  id: true,
  patientId: true,
  appointmentId: true,
  templateId: true,
  currentVersionId: true,
  createdAt: true,
} satisfies Prisma.ConsultationSelect;

export type SpecialtyTemplateSummaryRecord = Prisma.SpecialtyTemplateGetPayload<{
  select: typeof SPECIALTY_TEMPLATE_SUMMARY_SELECT;
}>;

export type SpecialtyTemplateRecord = Prisma.SpecialtyTemplateGetPayload<{
  select: typeof SPECIALTY_TEMPLATE_SELECT;
}>;

export type ConsultationVersionRecord = Prisma.ConsultationVersionGetPayload<{
  select: typeof CONSULTATION_VERSION_SELECT;
}>;

export type ConsultationRecord = Prisma.ConsultationGetPayload<{
  select: typeof CONSULTATION_SELECT;
}>;

export interface ConsultationWithTemplateRecord extends ConsultationRecord {
  template: SpecialtyTemplateRecord;
}

export interface ConsultationWithCurrentVersionRecord extends ConsultationRecord {
  template: SpecialtyTemplateSummaryRecord;
  versionCount: number;
  currentVersion: ConsultationVersionRecord | null;
}

export interface FindTemplatesFilter {
  specialtyCode?: string;
  isActive?: boolean;
}

export interface CreateTemplateVersionInput {
  specialtyCode: string;
  name: string;
  isActive: boolean;
  schemaJson: TemplateSchemaDefinition;
  createdById: string;
}

export interface CreateConsultationWithVersionInput {
  patientId: string;
  appointmentId: string | null;
  templateId: string;
  answersJson: Record<string, unknown>;
  authorId: string;
}

export interface AppendConsultationCorrectionInput {
  consultationId: string;
  answersJson: Record<string, unknown>;
  correctionReason: string;
  authorId: string;
}

/**
 * Repositorio exclusivo del módulo consultas (Single Writer).
 * Tablas propias: specialty_templates, consultations, consultation_versions.
 *
 * Invariantes append-only:
 * - specialty_templates: nuevas versiones incrementan versionNumber (nunca sobrescriben schemaJson ni se borran);
 *   únicamente se permite alternar isActive.
 * - consultation_versions: SOLO create y lecturas (cero update, cero delete).
 * - consultations: SOLO create, lecturas y actualizar el puntero currentVersionId (cero delete).
 */
@Injectable()
export class ConsultasRepository {
  constructor(private readonly db: PrismaService) {}

  findTemplates(filter: FindTemplatesFilter): Promise<SpecialtyTemplateRecord[]> {
    return this.db.specialtyTemplate.findMany({
      where: {
        ...(filter.specialtyCode ? { specialtyCode: filter.specialtyCode } : {}),
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
      },
      orderBy: [{ specialtyCode: 'asc' }, { versionNumber: 'desc' }],
      select: SPECIALTY_TEMPLATE_SELECT,
    });
  }

  findTemplateById(templateId: string): Promise<SpecialtyTemplateRecord | null> {
    return this.db.specialtyTemplate.findUnique({
      where: { id: templateId },
      select: SPECIALTY_TEMPLATE_SELECT,
    });
  }

  createTemplateVersion(input: CreateTemplateVersionInput): Promise<SpecialtyTemplateRecord> {
    return this.db.$transaction(async (tx) => {
      const latest = await tx.specialtyTemplate.findFirst({
        where: { specialtyCode: input.specialtyCode },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });

      const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

      return tx.specialtyTemplate.create({
        data: {
          specialtyCode: input.specialtyCode,
          name: input.name,
          versionNumber: nextVersionNumber,
          isActive: input.isActive,
          schemaJson: input.schemaJson as unknown as Prisma.InputJsonValue,
          createdById: input.createdById,
        },
        select: SPECIALTY_TEMPLATE_SELECT,
      });
    });
  }

  updateTemplateStatus(
    templateId: string,
    isActive: boolean,
  ): Promise<SpecialtyTemplateRecord> {
    return this.db.specialtyTemplate.update({
      where: { id: templateId },
      data: { isActive },
      select: SPECIALTY_TEMPLATE_SELECT,
    });
  }

  async findConsultationsByPatientId(
    patientId: string,
  ): Promise<ConsultationWithCurrentVersionRecord[]> {
    const rows = await this.db.consultation.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      select: {
        ...CONSULTATION_SELECT,
        template: {
          select: SPECIALTY_TEMPLATE_SUMMARY_SELECT,
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: CONSULTATION_VERSION_SELECT,
        },
        _count: {
          select: { versions: true },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      patientId: row.patientId,
      appointmentId: row.appointmentId,
      templateId: row.templateId,
      currentVersionId: row.currentVersionId,
      createdAt: row.createdAt,
      template: row.template,
      versionCount: row._count.versions,
      currentVersion: row.versions[0] ?? null,
    }));
  }

  findConsultationByIdWithTemplate(
    consultationId: string,
  ): Promise<ConsultationWithTemplateRecord | null> {
    return this.db.consultation.findUnique({
      where: { id: consultationId },
      select: {
        ...CONSULTATION_SELECT,
        template: {
          select: SPECIALTY_TEMPLATE_SELECT,
        },
      },
    });
  }

  findVersionsByConsultationId(consultationId: string): Promise<ConsultationVersionRecord[]> {
    return this.db.consultationVersion.findMany({
      where: { consultationId },
      orderBy: { versionNumber: 'asc' },
      select: CONSULTATION_VERSION_SELECT,
    });
  }

  createConsultationWithFirstVersion(
    input: CreateConsultationWithVersionInput,
  ): Promise<ConsultationWithCurrentVersionRecord> {
    return this.db.$transaction(async (tx) => {
      const consultation = await tx.consultation.create({
        data: {
          patientId: input.patientId,
          appointmentId: input.appointmentId,
          templateId: input.templateId,
        },
        select: {
          ...CONSULTATION_SELECT,
          template: {
            select: SPECIALTY_TEMPLATE_SUMMARY_SELECT,
          },
        },
      });

      const version = await tx.consultationVersion.create({
        data: {
          consultationId: consultation.id,
          versionNumber: 1,
          previousVersionId: null,
          answersJson: input.answersJson as Prisma.InputJsonValue,
          correctionReason: null,
          authorId: input.authorId,
        },
        select: CONSULTATION_VERSION_SELECT,
      });

      const updatedConsultation = await tx.consultation.update({
        where: { id: consultation.id },
        data: { currentVersionId: version.id },
        select: {
          ...CONSULTATION_SELECT,
          template: {
            select: SPECIALTY_TEMPLATE_SUMMARY_SELECT,
          },
        },
      });

      return {
        id: updatedConsultation.id,
        patientId: updatedConsultation.patientId,
        appointmentId: updatedConsultation.appointmentId,
        templateId: updatedConsultation.templateId,
        currentVersionId: updatedConsultation.currentVersionId,
        createdAt: updatedConsultation.createdAt,
        template: updatedConsultation.template,
        versionCount: 1,
        currentVersion: version,
      };
    });
  }

  appendCorrectionVersion(
    input: AppendConsultationCorrectionInput,
  ): Promise<ConsultationWithCurrentVersionRecord | null> {
    return this.db.$transaction(async (tx) => {
      const latest = await tx.consultationVersion.findFirst({
        where: { consultationId: input.consultationId },
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true },
      });

      if (!latest) {
        return null;
      }

      const nextVersionNumber = latest.versionNumber + 1;

      const version = await tx.consultationVersion.create({
        data: {
          consultationId: input.consultationId,
          versionNumber: nextVersionNumber,
          previousVersionId: latest.id,
          answersJson: input.answersJson as Prisma.InputJsonValue,
          correctionReason: input.correctionReason,
          authorId: input.authorId,
        },
        select: CONSULTATION_VERSION_SELECT,
      });

      // Actualiza ÚNICAMENTE el puntero a la versión vigente; versiones previas permanecen intactas.
      const updatedConsultation = await tx.consultation.update({
        where: { id: input.consultationId },
        data: { currentVersionId: version.id },
        select: {
          ...CONSULTATION_SELECT,
          template: {
            select: SPECIALTY_TEMPLATE_SUMMARY_SELECT,
          },
        },
      });

      return {
        id: updatedConsultation.id,
        patientId: updatedConsultation.patientId,
        appointmentId: updatedConsultation.appointmentId,
        templateId: updatedConsultation.templateId,
        currentVersionId: updatedConsultation.currentVersionId,
        createdAt: updatedConsultation.createdAt,
        template: updatedConsultation.template,
        versionCount: nextVersionNumber,
        currentVersion: version,
      };
    });
  }
}
