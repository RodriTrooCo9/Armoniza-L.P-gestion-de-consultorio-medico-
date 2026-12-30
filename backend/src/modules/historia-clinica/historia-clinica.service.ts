import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import { hasPermission, Permission } from '../../platform/auth/permissions';
import { AuditRequestContext, AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  ClinicalAttachmentDto,
  ClinicalNoteVersionDto,
  ClinicalNoteVersionsHistoryDto,
  ClinicalNoteWithCurrentVersionDto,
  CreateClinicalNoteCorrectionDto,
  CreateClinicalNoteDto,
  UploadClinicalAttachmentDto,
} from './dto/historia-clinica.dto';
import {
  ClinicalAttachmentRecord,
  ClinicalNoteVersionRecord,
  ClinicalNoteWithCurrentVersionRecord,
  HistoriaClinicaRepository,
} from './historia-clinica.repository';
import {
  ALLOWED_ATTACHMENT_MIMES,
  computeSha256,
  generateStorageKey,
  isAllowedAttachmentMimeType,
  MAX_ATTACHMENT_BYTES,
  sanitizeOriginalFilename,
  STORAGE_ADAPTER,
  StorageAdapter,
  validateAttachmentMagicBytes,
} from './storage.adapter';

export interface ClinicalActor {
  id: string;
  role: Role;
  sessionId?: string;
}

export interface AttachmentDownloadResult {
  attachment: ClinicalAttachmentDto;
  buffer: Buffer;
  safeFilename: string;
}

const MAX_BASE64_LENGTH = Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 64;
const DATA_URI_PREFIX_REGEX = /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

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

function normalizeOptionalDiagnosisCode(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.toUpperCase() : null;
}

function decodeBase64Attachment(rawPayload: string): Buffer {
  const withoutPrefix = rawPayload.trim().replace(DATA_URI_PREFIX_REGEX, '');
  const compact = withoutPrefix.replace(/\s+/g, '');

  if (!compact) {
    throw new BadRequestException('El contenido del archivo adjunto no puede estar vacío');
  }

  if (compact.length > MAX_BASE64_LENGTH) {
    throw new BadRequestException(
      `El archivo adjunto excede el tamaño máximo permitido de ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`,
    );
  }

  if (compact.length % 4 !== 0 || !BASE64_REGEX.test(compact)) {
    throw new BadRequestException('El contenido del adjunto debe ser una cadena Base64 válida');
  }

  const buffer = Buffer.from(compact, 'base64');
  if (buffer.length === 0) {
    throw new BadRequestException('El archivo adjunto no puede estar vacío');
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new BadRequestException(
      `El archivo adjunto excede el tamaño máximo permitido de ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`,
    );
  }

  return buffer;
}

function toVersionDto(record: ClinicalNoteVersionRecord): ClinicalNoteVersionDto {
  return {
    id: record.id,
    clinicalNoteId: record.clinicalNoteId,
    versionNumber: record.versionNumber,
    previousVersionId: record.previousVersionId,
    title: record.title,
    content: record.content,
    diagnosisCode: record.diagnosisCode,
    prescriptionJson: record.prescriptionJson,
    correctionReason: record.correctionReason,
    authorId: record.authorId,
    createdAt: record.createdAt,
  };
}

function toNoteWithCurrentDto(
  record: ClinicalNoteWithCurrentVersionRecord,
): ClinicalNoteWithCurrentVersionDto {
  return {
    id: record.id,
    patientId: record.patientId,
    appointmentId: record.appointmentId,
    noteType: record.noteType,
    currentVersionId: record.currentVersionId,
    createdAt: record.createdAt,
    versionCount: record.versionCount,
    currentVersion: record.currentVersion ? toVersionDto(record.currentVersion) : null,
  };
}

function toAttachmentDto(record: ClinicalAttachmentRecord): ClinicalAttachmentDto {
  return {
    id: record.id,
    patientId: record.patientId,
    clinicalNoteId: record.clinicalNoteId,
    originalFilename: record.originalFilename,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    uploadedById: record.uploadedById,
    createdAt: record.createdAt,
  };
}

@Injectable()
export class HistoriaClinicaService {
  constructor(
    private readonly repository: HistoriaClinicaRepository,
    private readonly pacientes: PacientesService,
    private readonly audit: AuditoriaService,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
  ) {}

  private assertClinicalPermission(actor: ClinicalActor | undefined, permission: Permission): void {
    if (!actor || !hasPermission(actor.role, permission)) {
      throw new ForbiddenException(
        'Acceso denegado: solo profesionales clínicos autorizados (ODONTOLOGO, MEDICO) pueden acceder a la historia clínica',
      );
    }
  }

  async listPatientNotes(
    actor: ClinicalActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<ClinicalNoteWithCurrentVersionDto[]> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_READ);
    assertUuidParam(patientId, 'patientId');

    const notes = await this.repository.findNotesByPatientId(patientId);

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_RECORD_READ',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_NOTE',
      patientId,
      actor,
      context,
      metadata: {
        notesCount: notes.length,
      },
    });

    return notes.map(toNoteWithCurrentDto);
  }

  async getNoteVersions(
    actor: ClinicalActor,
    noteId: string,
    context?: AuditRequestContext,
  ): Promise<ClinicalNoteVersionsHistoryDto> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_READ);
    assertUuidParam(noteId, 'noteId');

    const note = await this.repository.findNoteById(noteId);
    if (!note) {
      throw new NotFoundException('Nota clínica no encontrada');
    }

    const versions = await this.repository.findVersionsByNoteId(noteId);

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_RECORD_HISTORY_READ',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_NOTE',
      resourceId: note.id,
      patientId: note.patientId,
      actor,
      context,
      metadata: {
        versionsCount: versions.length,
      },
    });

    return {
      noteId: note.id,
      patientId: note.patientId,
      appointmentId: note.appointmentId,
      noteType: note.noteType,
      currentVersionId: note.currentVersionId,
      createdAt: note.createdAt,
      versions: versions.map(toVersionDto),
    };
  }

  async createNote(
    actor: ClinicalActor,
    dto: CreateClinicalNoteDto,
    context?: AuditRequestContext,
  ): Promise<ClinicalNoteWithCurrentVersionDto> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_WRITE);
    assertUuidParam(dto.patientId, 'patientId');

    if (dto.appointmentId !== undefined && dto.appointmentId !== null) {
      assertUuidParam(dto.appointmentId, 'appointmentId');
    }

    await this.pacientes.requireActive(dto.patientId);

    const title = normalizeRequiredText(dto.title, 'title');
    const content = normalizeRequiredText(dto.content, 'content');
    const diagnosisCode = normalizeOptionalDiagnosisCode(dto.diagnosisCode);

    const created = await this.repository.createNoteWithFirstVersion({
      patientId: dto.patientId,
      appointmentId: dto.appointmentId ?? null,
      noteType: dto.noteType,
      title,
      content,
      diagnosisCode,
      prescriptionJson: dto.prescriptionJson ?? null,
      authorId: actor.id,
    });

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_RECORD_CREATED',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_NOTE',
      resourceId: created.id,
      patientId: created.patientId,
      actor,
      context,
      metadata: {
        noteType: created.noteType,
        versionId: created.currentVersion?.id ?? null,
        versionNumber: 1,
        appointmentId: created.appointmentId,
        diagnosisCode,
      },
    });

    return toNoteWithCurrentDto(created);
  }

  async createCorrection(
    actor: ClinicalActor,
    noteId: string,
    dto: CreateClinicalNoteCorrectionDto,
    context?: AuditRequestContext,
  ): Promise<ClinicalNoteWithCurrentVersionDto> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_WRITE);
    assertUuidParam(noteId, 'noteId');

    const correctionReason = normalizeRequiredText(dto.correctionReason, 'correctionReason');
    const title = normalizeRequiredText(dto.title, 'title');
    const content = normalizeRequiredText(dto.content, 'content');
    const diagnosisCode = normalizeOptionalDiagnosisCode(dto.diagnosisCode);

    const existing = await this.repository.findNoteById(noteId);
    if (!existing) {
      throw new NotFoundException('Nota clínica no encontrada');
    }

    const updated = await this.repository.appendCorrectionVersion({
      clinicalNoteId: noteId,
      title,
      content,
      diagnosisCode,
      prescriptionJson: dto.prescriptionJson ?? null,
      correctionReason,
      authorId: actor.id,
    });

    if (!updated || !updated.currentVersion) {
      throw new NotFoundException('Nota clínica sin versiones previas');
    }

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_RECORD_CORRECTED',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_NOTE',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        versionId: updated.currentVersion.id,
        versionNumber: updated.currentVersion.versionNumber,
        previousVersionId: updated.currentVersion.previousVersionId,
        correctionReason,
      },
    });

    return toNoteWithCurrentDto(updated);
  }

  async listPatientAttachments(
    actor: ClinicalActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<ClinicalAttachmentDto[]> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_READ);
    assertUuidParam(patientId, 'patientId');

    const attachments = await this.repository.findAttachmentsByPatientId(patientId);

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_ATTACHMENT_LIST_READ',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_ATTACHMENT',
      patientId,
      actor,
      context,
      metadata: {
        attachmentsCount: attachments.length,
      },
    });

    return attachments.map(toAttachmentDto);
  }

  async uploadAttachment(
    actor: ClinicalActor,
    patientId: string,
    dto: UploadClinicalAttachmentDto,
    context?: AuditRequestContext,
  ): Promise<ClinicalAttachmentDto> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_WRITE);
    assertUuidParam(patientId, 'patientId');

    await this.pacientes.requireActive(patientId);

    const clinicalNoteId = dto.clinicalNoteId ?? null;
    if (clinicalNoteId) {
      assertUuidParam(clinicalNoteId, 'clinicalNoteId');
      const note = await this.repository.findNoteById(clinicalNoteId);
      if (!note) {
        throw new NotFoundException('Nota clínica asociada no encontrada');
      }
      if (note.patientId !== patientId) {
        throw new BadRequestException('La nota clínica asociada no pertenece al paciente indicado');
      }
    }

    const mimeType = dto.mimeType.trim().toLowerCase();
    if (!isAllowedAttachmentMimeType(mimeType)) {
      throw new BadRequestException(
        `Tipo MIME no permitido (${dto.mimeType}). Permitidos: ${ALLOWED_ATTACHMENT_MIMES.join(', ')}`,
      );
    }

    const buffer = decodeBase64Attachment(dto.contentBase64);

    if (!validateAttachmentMagicBytes(mimeType, buffer)) {
      throw new BadRequestException(
        'La firma binaria (magic bytes) del archivo no coincide con el tipo MIME declarado',
      );
    }

    const originalFilename = sanitizeOriginalFilename(dto.originalFilename);
    const sha256 = computeSha256(buffer);
    const storageKey = generateStorageKey(mimeType);

    await this.storage.save({ storageKey, buffer });

    const created = await this.repository.createAttachment({
      patientId,
      clinicalNoteId,
      originalFilename,
      storageKey,
      mimeType,
      sizeBytes: buffer.length,
      sha256,
      uploadedById: actor.id,
    });

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_ATTACHMENT_CREATED',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_ATTACHMENT',
      resourceId: created.id,
      patientId,
      actor,
      context,
      metadata: {
        clinicalNoteId: created.clinicalNoteId,
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        sha256: created.sha256,
      },
    });

    return toAttachmentDto(created);
  }

  async downloadAttachment(
    actor: ClinicalActor,
    attachmentId: string,
    context?: AuditRequestContext,
  ): Promise<AttachmentDownloadResult> {
    this.assertClinicalPermission(actor, Permission.CLINICAL_RECORD_READ);
    assertUuidParam(attachmentId, 'attachmentId');

    const record = await this.repository.findAttachmentById(attachmentId);
    if (!record) {
      throw new NotFoundException('Adjunto clínico no encontrado');
    }

    let buffer: Buffer;
    try {
      buffer = await this.storage.read(record.storageKey);
    } catch {
      throw new NotFoundException('El archivo binario del adjunto clínico no está disponible');
    }

    await this.audit.registrarAccesoClinico({
      action: 'CLINICAL_ATTACHMENT_READ',
      module: 'historia-clinica',
      resourceType: 'CLINICAL_ATTACHMENT',
      resourceId: record.id,
      patientId: record.patientId,
      actor,
      context,
      metadata: {
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        sha256: record.sha256,
      },
    });

    return {
      attachment: toAttachmentDto(record),
      buffer,
      safeFilename: sanitizeOriginalFilename(record.originalFilename),
    };
  }
}
