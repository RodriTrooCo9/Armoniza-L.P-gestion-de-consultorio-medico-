import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ClinicalNoteType, Prisma, Role } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import { HistoriaClinicaController } from './historia-clinica.controller';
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
import { HistoriaClinicaService } from './historia-clinica.service';
import { STORAGE_ADAPTER, StorageAdapter, StorageSaveInput } from './storage.adapter';

class InMemoryHttpHistoriaRepository {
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

    return { ...note, versionCount: 1, currentVersion: version };
  }

  async appendCorrectionVersion(
    input: AppendCorrectionVersionInput,
  ): Promise<ClinicalNoteWithCurrentVersionRecord | null> {
    const existing = this.notes.get(input.clinicalNoteId);
    if (!existing) return null;

    const latest = this.versions
      .filter((v) => v.clinicalNoteId === input.clinicalNoteId)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!latest) return null;

    const version: ClinicalNoteVersionRecord = {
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

    this.versions.push(version);

    const updatedNote: ClinicalNoteRecord = {
      ...existing,
      currentVersionId: version.id,
    };
    this.notes.set(existing.id, updatedNote);

    return {
      ...updatedNote,
      versionCount: version.versionNumber,
      currentVersion: version,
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

class InMemoryHttpStorage implements StorageAdapter {
  readonly files = new Map<string, Buffer>();

  async save(input: StorageSaveInput): Promise<void> {
    this.files.set(input.storageKey, Buffer.from(input.buffer));
  }

  async read(storageKey: string): Promise<Buffer> {
    const data = this.files.get(storageKey);
    if (!data) throw new Error('ENOENT');
    return data;
  }

  async exists(storageKey: string): Promise<boolean> {
    return this.files.has(storageKey);
  }
}

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('HistoriaClinica HTTP + RBAC Guards + ValidationPipe (Fase 6)', () => {
  let app: INestApplication;
  let repo: InMemoryHttpHistoriaRepository;
  let storage: InMemoryHttpStorage;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarAccesoClinico: jest.Mock };

  const patientId = '30000000-0000-4000-8000-000000000301';

  const actors: Record<Role, { id: string; role: Role }> = {
    [Role.ADMIN]: { id: '10000000-0000-4000-8000-000000000001', role: Role.ADMIN },
    [Role.ODONTOLOGO]: { id: '10000000-0000-4000-8000-000000000002', role: Role.ODONTOLOGO },
    [Role.MEDICO]: { id: '10000000-0000-4000-8000-000000000003', role: Role.MEDICO },
    [Role.RECEPCION]: { id: '10000000-0000-4000-8000-000000000004', role: Role.RECEPCION },
  };

  const api = () => request(app.getHttpServer());
  const asRole = (req: request.Test, role: Role) => req.set('x-test-role', role);

  beforeAll(async () => {
    repo = new InMemoryHttpHistoriaRepository();
    storage = new InMemoryHttpStorage();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [HistoriaClinicaController],
      providers: [
        HistoriaClinicaService,
        { provide: HistoriaClinicaRepository, useValue: repo },
        { provide: PacientesService, useValue: pacientesMock },
        { provide: AuditoriaService, useValue: auditMock },
        { provide: STORAGE_ADAPTER, useValue: storage },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(
      (
        req: { headers: Record<string, string | undefined>; user?: { id: string; role: Role } },
        _res: unknown,
        next: () => void,
      ) => {
        const headerRole = req.headers['x-test-role'] as Role | undefined;
        if (headerRole && actors[headerRole]) {
          req.user = actors[headerRole];
        }
        next();
      },
    );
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
    pacientesMock.requireActive.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('bloquea con 403 Forbidden a RECEPCION y ADMIN en todos los endpoints clínicos', async () => {
    const fakeNoteId = randomUUID();
    const fakeAttachmentId = randomUUID();

    for (const forbiddenRole of [Role.RECEPCION, Role.ADMIN]) {
      await asRole(api().get(`/api/v1/historia-clinica/paciente/${patientId}`), forbiddenRole).expect(
        403,
      );
      await asRole(
        api().get(`/api/v1/historia-clinica/notas/${fakeNoteId}/versiones`),
        forbiddenRole,
      ).expect(403);
      await asRole(api().post('/api/v1/historia-clinica/notas'), forbiddenRole)
        .send({
          patientId,
          noteType: ClinicalNoteType.EVOLUCION,
          title: 'Bloqueado',
          content: 'Sin permiso',
        })
        .expect(403);
      await asRole(
        api().post(`/api/v1/historia-clinica/notas/${fakeNoteId}/correcciones`),
        forbiddenRole,
      )
        .send({
          correctionReason: 'Intento bloqueado',
          title: 'Bloqueado',
          content: 'Sin permiso',
        })
        .expect(403);
      await asRole(
        api().get(`/api/v1/historia-clinica/paciente/${patientId}/adjuntos`),
        forbiddenRole,
      ).expect(403);
      await asRole(
        api().post(`/api/v1/historia-clinica/paciente/${patientId}/adjuntos`),
        forbiddenRole,
      )
        .send({
          originalFilename: 'rx.png',
          mimeType: 'image/png',
          contentBase64: VALID_PNG_BYTES.toString('base64'),
        })
        .expect(403);
      await asRole(
        api().get(`/api/v1/historia-clinica/adjuntos/${fakeAttachmentId}/descarga`),
        forbiddenRole,
      ).expect(403);
    }
  });

  it('permite flujo completo append-only para ODONTOLOGO y MEDICO y devuelve 404 en DELETE/PUT', async () => {
    // ODONTOLOGO crea nota clínica v1
    const createdRes = await asRole(api().post('/api/v1/historia-clinica/notas'), Role.ODONTOLOGO)
      .send({
        patientId,
        noteType: ClinicalNoteType.DIAGNOSTICO,
        title: 'Diagnóstico odontológico ficticio',
        content: 'Pulpitis reversible en pieza 26.',
        diagnosisCode: 'k04.0',
      })
      .expect(201);

    const noteId = createdRes.body.id as string;
    const v1Id = createdRes.body.currentVersion.id as string;
    expect(createdRes.body.currentVersionId).toBe(v1Id);
    expect(createdRes.body.currentVersion.versionNumber).toBe(1);
    expect(createdRes.body.currentVersion.diagnosisCode).toBe('K04.0');

    // Corrección sin correctionReason => 400 por ValidationPipe
    await asRole(
      api().post(`/api/v1/historia-clinica/notas/${noteId}/correcciones`),
      Role.MEDICO,
    )
      .send({
        title: 'Sin motivo',
        content: 'Debe fallar',
      })
      .expect(400);

    // MEDICO registra corrección v2
    const correctedRes = await asRole(
      api().post(`/api/v1/historia-clinica/notas/${noteId}/correcciones`),
      Role.MEDICO,
    )
      .send({
        correctionReason: 'Interconsulta médica actualiza pauta',
        title: 'Diagnóstico odontológico + interconsulta médica',
        content: 'Pulpitis reversible en pieza 26. Apto para procedimiento sin contraindicación.',
        diagnosisCode: 'K04.01',
      })
      .expect(201);

    expect(correctedRes.body.currentVersion.versionNumber).toBe(2);
    expect(correctedRes.body.currentVersion.previousVersionId).toBe(v1Id);

    // Historial devuelve v1 intacta y v2 ordenada ASC
    const historyRes = await asRole(
      api().get(`/api/v1/historia-clinica/notas/${noteId}/versiones`),
      Role.ODONTOLOGO,
    ).expect(200);

    expect(historyRes.body.versions).toHaveLength(2);
    expect(historyRes.body.versions[0].versionNumber).toBe(1);
    expect(historyRes.body.versions[0].content).toBe('Pulpitis reversible en pieza 26.');
    expect(historyRes.body.versions[1].versionNumber).toBe(2);
    expect(historyRes.body.versions[1].previousVersionId).toBe(v1Id);

    // Listado de paciente devuelve versión vigente v2
    const listRes = await asRole(
      api().get(`/api/v1/historia-clinica/paciente/${patientId}`),
      Role.MEDICO,
    ).expect(200);

    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].currentVersion.versionNumber).toBe(2);

    // Inmutabilidad HTTP: NO existen DELETE ni PUT sobre notas clínicas (404 Not Found)
    await asRole(api().delete(`/api/v1/historia-clinica/notas/${noteId}`), Role.ODONTOLOGO).expect(
      404,
    );
    await asRole(api().delete(`/api/v1/historia-clinica/notas/${noteId}`), Role.ADMIN).expect(404);
    await asRole(api().put(`/api/v1/historia-clinica/notas/${noteId}`), Role.ODONTOLOGO)
      .send({ title: 'Sobrescritura prohibida' })
      .expect(404);
  });

  it('valida magic bytes en adjuntos, sirve descarga segura (nosniff + attachment) y audita lectura', async () => {
    // HTML disfrazado de PDF => 400
    await asRole(
      api().post(`/api/v1/historia-clinica/paciente/${patientId}/adjuntos`),
      Role.ODONTOLOGO,
    )
      .send({
        originalFilename: 'malicioso.pdf',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      })
      .expect(400);

    // PNG válido => 201
    const expectedSha256 = createHash('sha256').update(VALID_PNG_BYTES).digest('hex');
    const uploadRes = await asRole(
      api().post(`/api/v1/historia-clinica/paciente/${patientId}/adjuntos`),
      Role.ODONTOLOGO,
    )
      .send({
        originalFilename: 'radiografia-ficticia-26.png',
        mimeType: 'image/png',
        contentBase64: VALID_PNG_BYTES.toString('base64'),
      })
      .expect(201);

    expect(uploadRes.body.sha256).toBe(expectedSha256);
    expect(uploadRes.body.mimeType).toBe('image/png');
    expect(uploadRes.body.sizeBytes).toBe(VALID_PNG_BYTES.length);
    const attachmentId = uploadRes.body.id as string;

    // Listado de metadatos por MEDICO => 200
    const listRes = await asRole(
      api().get(`/api/v1/historia-clinica/paciente/${patientId}/adjuntos`),
      Role.MEDICO,
    ).expect(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].id).toBe(attachmentId);

    auditMock.registrarAccesoClinico.mockClear();

    // Descarga autenticada con headers de seguridad y auditoría CLINICAL_ATTACHMENT_READ
    const downloadRes = await asRole(
      api().get(`/api/v1/historia-clinica/adjuntos/${attachmentId}/descarga`),
      Role.MEDICO,
    )
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(downloadRes.headers['content-type']).toContain('image/png');
    expect(downloadRes.headers['content-disposition']).toBe(
      'attachment; filename="radiografia-ficticia-26.png"',
    );
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
    expect((downloadRes.body as Buffer).equals(VALID_PNG_BYTES)).toBe(true);
    expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLINICAL_ATTACHMENT_READ',
        resourceId: attachmentId,
        patientId,
      }),
    );
  });
});
