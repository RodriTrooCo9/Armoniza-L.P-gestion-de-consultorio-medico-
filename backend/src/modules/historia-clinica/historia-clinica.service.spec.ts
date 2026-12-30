import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ClinicalNoteType, Prisma, Role } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  AppendCorrectionVersionInput,
  ClinicalAttachmentRecord,
  ClinicalNoteRecord,
  ClinicalNoteVersionRecord,
  ClinicalNoteWithCurrentVersionRecord,
  CreateAttachmentRecordInput,
  CreateNoteWithVersionInput,
  HistoriaClinicaRepository,
} from './historia-clinica.repository';
import { ClinicalActor, HistoriaClinicaService } from './historia-clinica.service';
import {
  LocalDiskStorageAdapter,
  MAX_ATTACHMENT_BYTES,
  StorageAdapter,
  StorageSaveInput,
} from './storage.adapter';

class InMemoryHistoriaClinicaRepository {
  readonly notes = new Map<string, ClinicalNoteRecord>();
  readonly versions: ClinicalNoteVersionRecord[] = [];
  readonly attachments = new Map<string, ClinicalAttachmentRecord>();

  async findNotesByPatientId(patientId: string): Promise<ClinicalNoteWithCurrentVersionRecord[]> {
    return Array.from(this.notes.values())
      .filter((n) => n.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((note) => {
        const noteVersions = this.versions
          .filter((v) => v.clinicalNoteId === note.id)
          .sort((a, b) => b.versionNumber - a.versionNumber);
        return {
          ...note,
          versionCount: noteVersions.length,
          currentVersion: noteVersions[0] ?? null,
        };
      });
  }

  async findNoteById(noteId: string): Promise<ClinicalNoteRecord | null> {
    return this.notes.get(noteId) ?? null;
  }

  async findVersionsByNoteId(noteId: string): Promise<ClinicalNoteVersionRecord[]> {
    return this.versions
      .filter((v) => v.clinicalNoteId === noteId)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async createNoteWithFirstVersion(
    input: CreateNoteWithVersionInput,
  ): Promise<ClinicalNoteWithCurrentVersionRecord> {
    const now = new Date();
    const noteId = randomUUID();
    const versionId = randomUUID();

    const version: ClinicalNoteVersionRecord = {
      id: versionId,
      clinicalNoteId: noteId,
      versionNumber: 1,
      previousVersionId: null,
      title: input.title,
      content: input.content,
      diagnosisCode: input.diagnosisCode,
      prescriptionJson: (input.prescriptionJson ?? null) as Prisma.JsonValue,
      correctionReason: null,
      authorId: input.authorId,
      createdAt: now,
    };

    const note: ClinicalNoteRecord = {
      id: noteId,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      noteType: input.noteType,
      currentVersionId: versionId,
      createdAt: now,
    };

    this.notes.set(noteId, note);
    this.versions.push(version);

    return {
      ...note,
      versionCount: 1,
      currentVersion: version,
    };
  }

  async appendCorrectionVersion(
    input: AppendCorrectionVersionInput,
  ): Promise<ClinicalNoteWithCurrentVersionRecord | null> {
    const existing = this.notes.get(input.clinicalNoteId);
    if (!existing) return null;

    const noteVersions = this.versions
      .filter((v) => v.clinicalNoteId === input.clinicalNoteId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const latest = noteVersions[0];
    if (!latest) return null;

    const newVersion: ClinicalNoteVersionRecord = {
      id: randomUUID(),
      clinicalNoteId: input.clinicalNoteId,
      versionNumber: latest.versionNumber + 1,
      previousVersionId: latest.id,
      title: input.title,
      content: input.content,
      diagnosisCode: input.diagnosisCode,
      prescriptionJson: (input.prescriptionJson ?? null) as Prisma.JsonValue,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
    };

    this.versions.push(newVersion);

    const updatedNote: ClinicalNoteRecord = {
      ...existing,
      currentVersionId: newVersion.id,
    };
    this.notes.set(existing.id, updatedNote);

    return {
      ...updatedNote,
      versionCount: newVersion.versionNumber,
      currentVersion: newVersion,
    };
  }

  async findAttachmentsByPatientId(patientId: string): Promise<ClinicalAttachmentRecord[]> {
    return Array.from(this.attachments.values())
      .filter((a) => a.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async findAttachmentById(attachmentId: string): Promise<ClinicalAttachmentRecord | null> {
    return this.attachments.get(attachmentId) ?? null;
  }

  async createAttachment(input: CreateAttachmentRecordInput): Promise<ClinicalAttachmentRecord> {
    const record: ClinicalAttachmentRecord = {
      id: randomUUID(),
      ...input,
      createdAt: new Date(),
    };
    this.attachments.set(record.id, record);
    return record;
  }
}

class InMemoryStorageAdapter implements StorageAdapter {
  readonly files = new Map<string, Buffer>();

  async save(input: StorageSaveInput): Promise<void> {
    this.files.set(input.storageKey, Buffer.from(input.buffer));
  }

  async read(storageKey: string): Promise<Buffer> {
    const file = this.files.get(storageKey);
    if (!file) {
      throw new Error('ENOENT');
    }
    return file;
  }

  async exists(storageKey: string): Promise<boolean> {
    return this.files.has(storageKey);
  }
}

const VALID_PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const VALID_WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
]);

describe('HistoriaClinicaService (Fase 6 — Datos 100% ficticios)', () => {
  let repo: InMemoryHistoriaClinicaRepository;
  let storage: InMemoryStorageAdapter;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarAccesoClinico: jest.Mock };
  let service: HistoriaClinicaService;

  const patientId = '20000000-0000-4000-8000-000000000101';
  const appointmentId = '20000000-0000-4000-8000-000000000202';

  const odontologo: ClinicalActor = {
    id: '10000000-0000-4000-8000-000000000002',
    role: Role.ODONTOLOGO,
  };
  const medico: ClinicalActor = {
    id: '10000000-0000-4000-8000-000000000003',
    role: Role.MEDICO,
  };
  const recepcion: ClinicalActor = {
    id: '10000000-0000-4000-8000-000000000004',
    role: Role.RECEPCION,
  };
  const admin: ClinicalActor = {
    id: '10000000-0000-4000-8000-000000000001',
    role: Role.ADMIN,
  };

  beforeEach(() => {
    repo = new InMemoryHistoriaClinicaRepository();
    storage = new InMemoryStorageAdapter();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    };

    service = new HistoriaClinicaService(
      repo as unknown as HistoriaClinicaRepository,
      pacientesMock as unknown as PacientesService,
      auditMock as unknown as AuditoriaService,
      storage,
    );
  });

  it('crea nota clínica v1, valida paciente activo y registra auditoría CLINICAL_RECORD_CREATED', async () => {
    const created = await service.createNote(
      odontologo,
      {
        patientId,
        appointmentId,
        noteType: ClinicalNoteType.DIAGNOSTICO,
        title: 'Evaluación inicial ficticia',
        content: 'Caries dentinaria en pieza 16 cara oclusal.',
        diagnosisCode: ' k02.1 ',
        prescriptionJson: {
          medications: [{ name: 'Paracetamol 500mg', everyHours: 8, days: 3 }],
        },
      },
      { ipAddress: '127.0.0.1', userAgent: 'jest-unit' },
    );

    expect(pacientesMock.requireActive).toHaveBeenCalledWith(patientId);
    expect(created.currentVersionId).toBe(created.currentVersion?.id);
    expect(created.versionCount).toBe(1);
    expect(created.currentVersion?.versionNumber).toBe(1);
    expect(created.currentVersion?.previousVersionId).toBeNull();
    expect(created.currentVersion?.diagnosisCode).toBe('K02.1');
    expect(created.currentVersion?.authorId).toBe(odontologo.id);

    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_RECORD_CREATED',
        module: 'historia-clinica',
        resourceType: 'CLINICAL_NOTE',
        resourceId: created.id,
        patientId,
        actor: odontologo,
      }),
    );
  });

  it('crea corrección append-only v2 enlazada a v1 manteniendo v1 completamente inmutable', async () => {
    const v1Note = await service.createNote(odontologo, {
      patientId,
      noteType: ClinicalNoteType.EVOLUCION,
      title: 'Evolución v1 ficticia',
      content: 'Contenido clínico original v1.',
      diagnosisCode: 'K02.1',
    });

    const v1Snapshot = { ...repo.versions[0] };
    auditMock.registrarAccesoClinico.mockClear();

    const v2Note = await service.createCorrection(medico, v1Note.id, {
      correctionReason: 'Aclaración de diagnóstico CIE-10 y conducta terapéutica',
      title: 'Evolución v2 corregida',
      content: 'Contenido clínico corregido v2 con detalle completo.',
      diagnosisCode: 'K04.0',
    });

    expect(v2Note.currentVersionId).toBe(v2Note.currentVersion?.id);
    expect(v2Note.currentVersionId).not.toBe(v1Snapshot.id);
    expect(v2Note.versionCount).toBe(2);
    expect(v2Note.currentVersion?.versionNumber).toBe(2);
    expect(v2Note.currentVersion?.previousVersionId).toBe(v1Snapshot.id);
    expect(v2Note.currentVersion?.correctionReason).toBe(
      'Aclaración de diagnóstico CIE-10 y conducta terapéutica',
    );
    expect(v2Note.currentVersion?.authorId).toBe(medico.id);

    // Verificar que v1 permanece intacta
    expect(repo.versions[0]).toEqual(v1Snapshot);

    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_RECORD_CORRECTED',
        resourceId: v1Note.id,
        patientId,
        actor: medico,
      }),
    );

    // Historial completo ordenado por versionNumber ASC + auditoría CLINICAL_RECORD_HISTORY_READ
    auditMock.registrarAccesoClinico.mockClear();
    const history = await service.getNoteVersions(odontologo, v1Note.id);
    expect(history.versions.map((v) => v.versionNumber)).toEqual([1, 2]);
    expect(history.versions[0].content).toBe('Contenido clínico original v1.');
    expect(history.versions[1].content).toBe('Contenido clínico corregido v2 con detalle completo.');
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_RECORD_HISTORY_READ',
        resourceId: v1Note.id,
        patientId,
      }),
    );

    // Listado de paciente muestra versión vigente y audita CLINICAL_RECORD_READ
    auditMock.registrarAccesoClinico.mockClear();
    const list = await service.listPatientNotes(medico, patientId);
    expect(list).toHaveLength(1);
    expect(list[0].currentVersion?.versionNumber).toBe(2);
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_RECORD_READ',
        patientId,
      }),
    );
  });

  it('rechaza corrección con correctionReason vacío o solo espacios', async () => {
    const v1 = await service.createNote(odontologo, {
      patientId,
      noteType: ClinicalNoteType.RECETA,
      title: 'Receta inicial',
      content: 'Amoxicilina 500mg.',
    });

    await expect(
      service.createCorrection(odontologo, v1.id, {
        correctionReason: '    ',
        title: 'Receta corregida',
        content: 'Amoxicilina 875mg.',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('almacena adjuntos válidos (PDF/PNG/JPEG/WEBP) con sha256 real y audita subida/descarga', async () => {
    for (const sample of [
      { name: 'informe-ficticio.pdf', mime: 'application/pdf', bytes: VALID_PDF_BYTES },
      { name: 'rx-pieza-16.png', mime: 'image/png', bytes: VALID_PNG_BYTES },
      { name: 'foto-intraoral.jpg', mime: 'image/jpeg', bytes: VALID_JPEG_BYTES },
      { name: 'escaneo.webp', mime: 'image/webp', bytes: VALID_WEBP_BYTES },
    ]) {
      const expectedSha256 = createHash('sha256').update(sample.bytes).digest('hex');

      const uploaded = await service.uploadAttachment(odontologo, patientId, {
        originalFilename: sample.name,
        mimeType: sample.mime,
        contentBase64: sample.bytes.toString('base64'),
      });

      expect(uploaded.sha256).toBe(expectedSha256);
      expect(uploaded.sizeBytes).toBe(sample.bytes.length);
      expect(uploaded.mimeType).toBe(sample.mime);
      expect('storageKey' in uploaded).toBe(false);

      const downloaded = await service.downloadAttachment(medico, uploaded.id);
      expect(downloaded.buffer.equals(sample.bytes)).toBe(true);
      expect(downloaded.safeFilename).toBe(sample.name);
    }

    expect(storage.files.size).toBe(4);
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_ATTACHMENT_CREATED',
        patientId,
      }),
    );
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_ATTACHMENT_READ',
        patientId,
      }),
    );
  });

  it('rechaza adjuntos falsificados (HTML/ejecutables PE y ELF con MIME falseado) y exceso de 10 MB', async () => {
    const spoofedHtml = Buffer.from('<html><body><script>alert("xss")</script></body></html>');
    const spoofedWindowsExe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const spoofedLinuxElf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);

    await expect(
      service.uploadAttachment(odontologo, patientId, {
        originalFilename: 'falso.pdf',
        mimeType: 'application/pdf',
        contentBase64: spoofedHtml.toString('base64'),
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadAttachment(odontologo, patientId, {
        originalFilename: 'payload.png',
        mimeType: 'image/png',
        contentBase64: spoofedWindowsExe.toString('base64'),
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadAttachment(odontologo, patientId, {
        originalFilename: 'elf.jpg',
        mimeType: 'image/jpeg',
        contentBase64: spoofedLinuxElf.toString('base64'),
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadAttachment(odontologo, patientId, {
        originalFilename: 'pagina.html',
        mimeType: 'text/html',
        contentBase64: spoofedHtml.toString('base64'),
      }),
    ).rejects.toThrow(BadRequestException);

    // Excede 10 MB
    const oversized = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x41);
    oversized.set(VALID_PDF_BYTES, 0);
    await expect(
      service.uploadAttachment(odontologo, patientId, {
        originalFilename: 'gigante.pdf',
        mimeType: 'application/pdf',
        contentBase64: oversized.toString('base64'),
      }),
    ).rejects.toThrow(BadRequestException);

    // Ningún archivo malicioso llegó al storage ni a la base
    expect(storage.files.size).toBe(0);
    expect(repo.attachments.size).toBe(0);
  });

  it('deniega en el Service cualquier operación a RECEPCION y ADMIN (defensa en profundidad)', async () => {
    for (const forbiddenActor of [recepcion, admin]) {
      await expect(service.listPatientNotes(forbiddenActor, patientId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.createNote(forbiddenActor, {
          patientId,
          noteType: ClinicalNoteType.EVOLUCION,
          title: 'Intento no autorizado',
          content: 'Bloqueado',
        }),
      ).rejects.toThrow(ForbiddenException);
    }

    await expect(service.getNoteVersions(odontologo, randomUUID())).rejects.toThrow(
      NotFoundException,
    );
  });

  it('LocalDiskStorageAdapter bloquea path traversal y guarda/lee claves UUID seguras', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hc-storage-test-'));
    const prevEnv = process.env.ATTACHMENTS_STORAGE_DIR;
    process.env.ATTACHMENTS_STORAGE_DIR = tmpDir;

    try {
      const diskAdapter = new LocalDiskStorageAdapter();
      const safeKey = `${randomUUID()}.pdf`;

      await diskAdapter.save({ storageKey: safeKey, buffer: VALID_PDF_BYTES });
      expect(await diskAdapter.exists(safeKey)).toBe(true);
      const readBack = await diskAdapter.read(safeKey);
      expect(readBack.equals(VALID_PDF_BYTES)).toBe(true);

      await expect(diskAdapter.read('../etc/passwd')).rejects.toThrow(BadRequestException);
      await expect(
        diskAdapter.save({ storageKey: '../../escape.pdf', buffer: VALID_PDF_BYTES }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.ATTACHMENTS_STORAGE_DIR;
      } else {
        process.env.ATTACHMENTS_STORAGE_DIR = prevEnv;
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
