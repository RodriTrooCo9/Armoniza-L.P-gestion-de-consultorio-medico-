import { Injectable } from '@nestjs/common';
import { ClinicalNoteType, Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export const CLINICAL_NOTE_VERSION_SELECT = {
  id: true,
  clinicalNoteId: true,
  versionNumber: true,
  previousVersionId: true,
  title: true,
  content: true,
  diagnosisCode: true,
  prescriptionJson: true,
  correctionReason: true,
  authorId: true,
  createdAt: true,
} satisfies Prisma.ClinicalNoteVersionSelect;

export const CLINICAL_NOTE_SELECT = {
  id: true,
  patientId: true,
  appointmentId: true,
  noteType: true,
  currentVersionId: true,
  createdAt: true,
} satisfies Prisma.ClinicalNoteSelect;

export const CLINICAL_ATTACHMENT_SELECT = {
  id: true,
  patientId: true,
  clinicalNoteId: true,
  originalFilename: true,
  storageKey: true,
  mimeType: true,
  sizeBytes: true,
  sha256: true,
  uploadedById: true,
  createdAt: true,
} satisfies Prisma.ClinicalAttachmentSelect;

export type ClinicalNoteRecord = Prisma.ClinicalNoteGetPayload<{
  select: typeof CLINICAL_NOTE_SELECT;
}>;

export type ClinicalNoteVersionRecord = Prisma.ClinicalNoteVersionGetPayload<{
  select: typeof CLINICAL_NOTE_VERSION_SELECT;
}>;

export type ClinicalAttachmentRecord = Prisma.ClinicalAttachmentGetPayload<{
  select: typeof CLINICAL_ATTACHMENT_SELECT;
}>;

export interface ClinicalNoteWithCurrentVersionRecord extends ClinicalNoteRecord {
  versionCount: number;
  currentVersion: ClinicalNoteVersionRecord | null;
}

export interface CreateNoteWithVersionInput {
  patientId: string;
  appointmentId: string | null;
  noteType: ClinicalNoteType;
  title: string;
  content: string;
  diagnosisCode: string | null;
  prescriptionJson: Record<string, unknown> | null;
  authorId: string;
}

export interface AppendCorrectionVersionInput {
  clinicalNoteId: string;
  title: string;
  content: string;
  diagnosisCode: string | null;
  prescriptionJson: Record<string, unknown> | null;
  correctionReason: string;
  authorId: string;
}

export interface CreateAttachmentRecordInput {
  patientId: string;
  clinicalNoteId: string | null;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  uploadedById: string;
}

function toPrismaJsonInput(
  value: Record<string, unknown> | null,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

/**
 * Repositorio exclusivo del módulo historia-clinica.
 * Tablas propias: clinical_notes, clinical_note_versions, clinical_attachments.
 *
 * Invariante append-only:
 * - clinical_note_versions SOLO permite create y lecturas (cero update/delete).
 * - clinical_notes SOLO permite create, lecturas y actualizar currentVersionId (cero delete).
 * - clinical_attachments SOLO permite create y lecturas (cero update/delete).
 */
@Injectable()
export class HistoriaClinicaRepository {
  constructor(private readonly db: PrismaService) {}

  async findNotesByPatientId(patientId: string): Promise<ClinicalNoteWithCurrentVersionRecord[]> {
    const rows = await this.db.clinicalNote.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      select: {
        ...CLINICAL_NOTE_SELECT,
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: CLINICAL_NOTE_VERSION_SELECT,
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
      noteType: row.noteType,
      currentVersionId: row.currentVersionId,
      createdAt: row.createdAt,
      versionCount: row._count.versions,
      currentVersion: row.versions[0] ?? null,
    }));
  }

  findNoteById(noteId: string): Promise<ClinicalNoteRecord | null> {
    return this.db.clinicalNote.findUnique({
      where: { id: noteId },
      select: CLINICAL_NOTE_SELECT,
    });
  }

  findVersionsByNoteId(noteId: string): Promise<ClinicalNoteVersionRecord[]> {
    return this.db.clinicalNoteVersion.findMany({
      where: { clinicalNoteId: noteId },
      orderBy: { versionNumber: 'asc' },
      select: CLINICAL_NOTE_VERSION_SELECT,
    });
  }

  createNoteWithFirstVersion(
    input: CreateNoteWithVersionInput,
  ): Promise<ClinicalNoteWithCurrentVersionRecord> {
    return this.db.$transaction(async (tx) => {
      const note = await tx.clinicalNote.create({
        data: {
          patientId: input.patientId,
          appointmentId: input.appointmentId,
          noteType: input.noteType,
        },
        select: CLINICAL_NOTE_SELECT,
      });

      const version = await tx.clinicalNoteVersion.create({
        data: {
          clinicalNoteId: note.id,
          versionNumber: 1,
          previousVersionId: null,
          title: input.title,
          content: input.content,
          diagnosisCode: input.diagnosisCode,
          prescriptionJson: toPrismaJsonInput(input.prescriptionJson),
          correctionReason: null,
          authorId: input.authorId,
        },
        select: CLINICAL_NOTE_VERSION_SELECT,
      });

      const updatedNote = await tx.clinicalNote.update({
        where: { id: note.id },
        data: { currentVersionId: version.id },
        select: CLINICAL_NOTE_SELECT,
      });

      return {
        ...updatedNote,
        versionCount: 1,
        currentVersion: version,
      };
    });
  }

  appendCorrectionVersion(
    input: AppendCorrectionVersionInput,
  ): Promise<ClinicalNoteWithCurrentVersionRecord | null> {
    return this.db.$transaction(async (tx) => {
      const latest = await tx.clinicalNoteVersion.findFirst({
        where: { clinicalNoteId: input.clinicalNoteId },
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true },
      });

      if (!latest) {
        return null;
      }

      const nextVersionNumber = latest.versionNumber + 1;

      const version = await tx.clinicalNoteVersion.create({
        data: {
          clinicalNoteId: input.clinicalNoteId,
          versionNumber: nextVersionNumber,
          previousVersionId: latest.id,
          title: input.title,
          content: input.content,
          diagnosisCode: input.diagnosisCode,
          prescriptionJson: toPrismaJsonInput(input.prescriptionJson),
          correctionReason: input.correctionReason,
          authorId: input.authorId,
        },
        select: CLINICAL_NOTE_VERSION_SELECT,
      });

      // Actualiza ÚNICAMENTE el puntero a la versión vigente; versiones previas permanecen intactas.
      const updatedNote = await tx.clinicalNote.update({
        where: { id: input.clinicalNoteId },
        data: { currentVersionId: version.id },
        select: CLINICAL_NOTE_SELECT,
      });

      return {
        ...updatedNote,
        versionCount: nextVersionNumber,
        currentVersion: version,
      };
    });
  }

  findAttachmentsByPatientId(patientId: string): Promise<ClinicalAttachmentRecord[]> {
    return this.db.clinicalAttachment.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
      select: CLINICAL_ATTACHMENT_SELECT,
    });
  }

  findAttachmentById(attachmentId: string): Promise<ClinicalAttachmentRecord | null> {
    return this.db.clinicalAttachment.findUnique({
      where: { id: attachmentId },
      select: CLINICAL_ATTACHMENT_SELECT,
    });
  }

  createAttachment(input: CreateAttachmentRecordInput): Promise<ClinicalAttachmentRecord> {
    return this.db.clinicalAttachment.create({
      data: {
        patientId: input.patientId,
        clinicalNoteId: input.clinicalNoteId,
        originalFilename: input.originalFilename,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        uploadedById: input.uploadedById,
      },
      select: CLINICAL_ATTACHMENT_SELECT,
    });
  }
}
