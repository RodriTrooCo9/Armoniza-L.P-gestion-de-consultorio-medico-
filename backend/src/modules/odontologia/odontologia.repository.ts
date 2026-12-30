import { Injectable } from '@nestjs/common';
import {
  DentitionType,
  Prisma,
  ToothSurface,
  TreatmentPlanItemStatus,
  TreatmentPlanStatus,
} from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export interface OdontogramToothEntryRecord {
  id: string;
  odontogramVersionId: string;
  toothCode: string;
  surface: ToothSurface;
  conditionCode: string;
  notes: string | null;
}

export interface OdontogramVersionRecord {
  id: string;
  odontogramId: string;
  appointmentId: string | null;
  versionNumber: number;
  previousVersionId: string | null;
  dentitionType: DentitionType;
  summaryNotes: string | null;
  correctionReason: string | null;
  authorId: string;
  createdAt: Date;
  toothEntries: OdontogramToothEntryRecord[];
}

export interface OdontogramAggregateRecord {
  id: string;
  patientId: string;
  currentVersionId: string | null;
  createdAt: Date;
  versionCount: number;
  currentVersion: OdontogramVersionRecord | null;
}

export interface AppendOdontogramToothEntryInput {
  toothCode: string;
  surface: ToothSurface;
  conditionCode: string;
  notes: string | null;
}

export interface AppendOdontogramVersionInput {
  patientId: string;
  appointmentId: string | null;
  dentitionType: DentitionType;
  summaryNotes: string | null;
  correctionReason: string | null;
  authorId: string;
  toothEntries: AppendOdontogramToothEntryInput[];
}

export interface TreatmentPlanItemRecord {
  id: string;
  treatmentPlanId: string;
  toothCode: string | null;
  surface: ToothSurface | null;
  procedureName: string;
  estimatedPriceBob: Prisma.Decimal | string;
  status: TreatmentPlanItemStatus;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TreatmentPlanRecord {
  id: string;
  patientId: string;
  authorId: string;
  title: string;
  status: TreatmentPlanStatus;
  createdAt: Date;
  updatedAt: Date;
  items: TreatmentPlanItemRecord[];
}

export interface CreateTreatmentPlanItemInput {
  toothCode: string | null;
  surface: ToothSurface | null;
  procedureName: string;
  estimatedPriceBob: Prisma.Decimal;
}

export interface CreateTreatmentPlanRecordInput {
  patientId: string;
  authorId: string;
  title: string;
  status: TreatmentPlanStatus;
  items: CreateTreatmentPlanItemInput[];
}

export interface UpdateTreatmentPlanItemStatusRecordInput {
  planId: string;
  itemId: string;
  status: TreatmentPlanItemStatus;
  completedAt: Date | null;
  nextPlanStatus: TreatmentPlanStatus;
}

/**
 * Repositorio exclusivo del módulo `odontologia`.
 * INVARIANTE APPEND-ONLY:
 * - `odontogram_versions` y `odontogram_tooth_entries` SOLO admiten INSERT y SELECT.
 * - PROHIBIDO exponer métodos update o delete sobre versiones o entradas del odontograma.
 */
@Injectable()
export class OdontologiaRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findOdontogramWithCurrentVersion(
    patientId: string,
  ): Promise<OdontogramAggregateRecord | null> {
    const odontogram = await this.prisma.odontogram.findUnique({
      where: { patientId },
      include: {
        _count: { select: { versions: true } },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: {
            toothEntries: {
              orderBy: [{ toothCode: 'asc' }, { surface: 'asc' }],
            },
          },
        },
      },
    });

    if (!odontogram) {
      return null;
    }

    return {
      id: odontogram.id,
      patientId: odontogram.patientId,
      currentVersionId: odontogram.currentVersionId,
      createdAt: odontogram.createdAt,
      versionCount: odontogram._count.versions,
      currentVersion: odontogram.versions[0] ?? null,
    };
  }

  async findOdontogramVersions(
    patientId: string,
  ): Promise<{ odontogramId: string; versions: OdontogramVersionRecord[] } | null> {
    const odontogram = await this.prisma.odontogram.findUnique({
      where: { patientId },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            toothEntries: {
              orderBy: [{ toothCode: 'asc' }, { surface: 'asc' }],
            },
          },
        },
      },
    });

    if (!odontogram) {
      return null;
    }

    return {
      odontogramId: odontogram.id,
      versions: odontogram.versions,
    };
  }

  async findOdontogramVersionByNumber(
    patientId: string,
    versionNumber: number,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord } | null> {
    const odontogram = await this.prisma.odontogram.findUnique({
      where: { patientId },
      select: { id: true },
    });

    if (!odontogram) {
      return null;
    }

    const version = await this.prisma.odontogramVersion.findUnique({
      where: {
        odontogramId_versionNumber: {
          odontogramId: odontogram.id,
          versionNumber,
        },
      },
      include: {
        toothEntries: {
          orderBy: [{ toothCode: 'asc' }, { surface: 'asc' }],
        },
      },
    });

    if (!version) {
      return null;
    }

    return {
      odontogramId: odontogram.id,
      version,
    };
  }

  async findLatestVersionMeta(
    patientId: string,
  ): Promise<{ odontogramId: string; versionNumber: number; versionId: string } | null> {
    const odontogram = await this.prisma.odontogram.findUnique({
      where: { patientId },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { id: true, versionNumber: true },
        },
      },
    });

    if (!odontogram || odontogram.versions.length === 0) {
      return null;
    }

    return {
      odontogramId: odontogram.id,
      versionNumber: odontogram.versions[0].versionNumber,
      versionId: odontogram.versions[0].id,
    };
  }

  /**
   * Crea una nueva versión inmutable (append-only) del odontograma y actualiza
   * únicamente el puntero `odontograms.currentVersionId`.
   */
  async appendOdontogramVersion(
    input: AppendOdontogramVersionInput,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord }> {
    return this.prisma.$transaction(async (tx) => {
      let odontogram = await tx.odontogram.findUnique({
        where: { patientId: input.patientId },
      });

      if (!odontogram) {
        odontogram = await tx.odontogram.create({
          data: { patientId: input.patientId },
        });
      }

      const latest = await tx.odontogramVersion.findFirst({
        where: { odontogramId: odontogram.id },
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true },
      });

      const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

      const createdVersion = await tx.odontogramVersion.create({
        data: {
          odontogramId: odontogram.id,
          appointmentId: input.appointmentId,
          versionNumber: nextVersionNumber,
          previousVersionId: latest?.id ?? null,
          dentitionType: input.dentitionType,
          summaryNotes: input.summaryNotes,
          correctionReason: input.correctionReason,
          authorId: input.authorId,
          toothEntries: {
            create: input.toothEntries.map((entry) => ({
              toothCode: entry.toothCode,
              surface: entry.surface,
              conditionCode: entry.conditionCode,
              notes: entry.notes,
            })),
          },
        },
        include: {
          toothEntries: {
            orderBy: [{ toothCode: 'asc' }, { surface: 'asc' }],
          },
        },
      });

      await tx.odontogram.update({
        where: { id: odontogram.id },
        data: { currentVersionId: createdVersion.id },
      });

      return {
        odontogramId: odontogram.id,
        version: createdVersion,
      };
    });
  }

  async findTreatmentPlansByPatient(patientId: string): Promise<TreatmentPlanRecord[]> {
    return this.prisma.treatmentPlan.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async findTreatmentPlanById(planId: string): Promise<TreatmentPlanRecord | null> {
    return this.prisma.treatmentPlan.findUnique({
      where: { id: planId },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async createTreatmentPlan(input: CreateTreatmentPlanRecordInput): Promise<TreatmentPlanRecord> {
    return this.prisma.treatmentPlan.create({
      data: {
        patientId: input.patientId,
        authorId: input.authorId,
        title: input.title,
        status: input.status,
        items: {
          create: input.items.map((item) => ({
            toothCode: item.toothCode,
            surface: item.surface,
            procedureName: item.procedureName,
            estimatedPriceBob: item.estimatedPriceBob,
          })),
        },
      },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async updateTreatmentPlanItemStatus(
    input: UpdateTreatmentPlanItemStatusRecordInput,
  ): Promise<TreatmentPlanRecord> {
    return this.prisma.$transaction(async (tx) => {
      await tx.treatmentPlanItem.update({
        where: { id: input.itemId },
        data: {
          status: input.status,
          completedAt: input.completedAt,
        },
      });

      return tx.treatmentPlan.update({
        where: { id: input.planId },
        data: { status: input.nextPlanStatus },
        include: {
          items: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });
    });
  }
}
