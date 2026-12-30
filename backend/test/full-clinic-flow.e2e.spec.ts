import {
  BadRequestException,
  ConflictException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  AppointmentStatus,
  AuditLog,
  BudgetStatus,
  ClinicalNoteType,
  DentitionType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  ResourceType,
  Role,
  ToothSurface,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { AgendaPrisma, AgendaRepository } from '../src/modules/agenda/agenda.repository';
import {
  AuditoriaRepository,
  AuditLogQueryFilters,
} from '../src/modules/auditoria/auditoria.repository';
import { AuthRepository } from '../src/modules/auth-usuarios/auth.repository';
import { hashPassword } from '../src/modules/auth-usuarios/auth.service';
import { SafeUser, UsersRepository } from '../src/modules/auth-usuarios/users.repository';
import {
  BudgetWithDetailsRecord,
  CajaRepository,
  CreateBudgetPersistenceInput,
  PaymentRecord,
  PaymentWithBudgetRecord,
  RecordPaymentAtomicInput,
  VoidPaymentAtomicInput,
} from '../src/modules/caja/caja.repository';
import { addCentavos, toCentavos, toPrismaDecimal } from '../src/modules/caja/money.util';
import {
  AppendConsultationCorrectionInput,
  ConsultasRepository,
  ConsultationRecord,
  ConsultationVersionRecord,
  ConsultationWithCurrentVersionRecord,
  ConsultationWithTemplateRecord,
  CreateConsultationWithVersionInput,
  CreateTemplateVersionInput,
  FindTemplatesFilter,
  SpecialtyTemplateRecord,
} from '../src/modules/consultas/consultas.repository';
import {
  AppendCorrectionVersionInput,
  ClinicalAttachmentRecord,
  ClinicalNoteRecord,
  ClinicalNoteVersionRecord,
  ClinicalNoteWithCurrentVersionRecord,
  CreateAttachmentRecordInput,
  CreateNoteWithVersionInput,
  HistoriaClinicaRepository,
} from '../src/modules/historia-clinica/historia-clinica.repository';
import {
  AppendOdontogramVersionInput,
  CreateTreatmentPlanRecordInput,
  OdontologiaRepository,
  OdontogramAggregateRecord,
  OdontogramVersionRecord,
  TreatmentPlanRecord,
  UpdateTreatmentPlanItemStatusRecordInput,
} from '../src/modules/odontologia/odontologia.repository';
import {
  AppendMedicalProfileInput,
  CreatePatientRecordInput,
  FindPatientsFilter,
  MedicalProfileRecord,
  PacientesRepository,
  PatientAdminRecord,
  UpdatePatientRecordInput,
} from '../src/modules/pacientes/pacientes.repository';
import { PrismaService } from '../src/platform/prisma/prisma.service';

// ============================================================================
// Repositorios estatales en memoria para E2E determinista sin Postgres externo
// ============================================================================

interface StoredUser extends SafeUser {
  passwordHash: string;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
}

interface StoredRefreshSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

class InMemoryAuthAndUsersStore {
  readonly users = new Map<string, StoredUser>();
  readonly sessions = new Map<string, StoredRefreshSession>();

  seedUser(user: StoredUser): void {
    this.users.set(user.id, user);
  }
}

class InMemoryAuthRepository {
  constructor(private readonly store: InMemoryAuthAndUsersStore) {}

  async userByEmail(email: string) {
    return Array.from(this.store.users.values()).find((u) => u.email === email) ?? null;
  }

  async professional(id: string) {
    const user = this.store.users.get(id);
    if (!user || !user.isActive) return null;
    if (user.role !== Role.ODONTOLOGO && user.role !== Role.MEDICO) return null;
    return { id: user.id };
  }

  async activeSession(id: string, userId: string) {
    const session = this.store.sessions.get(id);
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }
    const user = this.store.users.get(userId);
    if (!user || !user.isActive) return null;
    return { user: { id: user.id, role: user.role } };
  }

  async recordFailure(user: { id: string; failedLoginAttempts: number; updatedAt: Date }) {
    const stored = this.store.users.get(user.id);
    if (!stored || !stored.isActive) return false;
    stored.failedLoginAttempts = Math.min(stored.failedLoginAttempts + 1, 20);
    stored.updatedAt = new Date(Math.max(Date.now(), stored.updatedAt.getTime() + 1));
    return true;
  }

  async login(
    user: { id: string; passwordHash: string },
    tokenHash: string,
    expiresAt: Date,
  ) {
    const stored = this.store.users.get(user.id);
    if (!stored || !stored.isActive || stored.passwordHash !== user.passwordHash) return null;
    stored.failedLoginAttempts = 0;
    stored.lockedUntil = null;
    const sessionId = randomUUID();
    this.store.sessions.set(sessionId, {
      id: sessionId,
      userId: stored.id,
      tokenHash,
      expiresAt,
      revokedAt: null,
    });
    return { user: { id: stored.id, role: stored.role }, sessionId };
  }

  async revoke(id: string, userId: string) {
    const session = this.store.sessions.get(id);
    if (session && session.userId === userId && !session.revokedAt) {
      session.revokedAt = new Date();
    }
  }
}

class InMemoryUsersRepository {
  constructor(private readonly store: InMemoryAuthAndUsersStore) {}

  async findAll(filters?: { role?: Role; isActive?: boolean }): Promise<SafeUser[]> {
    return Array.from(this.store.users.values())
      .filter((u) => {
        if (filters?.role && u.role !== filters.role) return false;
        if (typeof filters?.isActive === 'boolean' && u.isActive !== filters.isActive) return false;
        return true;
      })
      .map((u) => this.toSafeUser(u));
  }

  async findById(id: string): Promise<SafeUser | null> {
    const found = this.store.users.get(id);
    return found ? this.toSafeUser(found) : null;
  }

  async findByEmail(email: string): Promise<{ id: string } | null> {
    const found = Array.from(this.store.users.values()).find((u) => u.email === email);
    return found ? { id: found.id } : null;
  }

  async countActiveAdmins(): Promise<number> {
    return Array.from(this.store.users.values()).filter(
      (u) => u.role === Role.ADMIN && u.isActive,
    ).length;
  }

  private toSafeUser(u: StoredUser): SafeUser {
    return {
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      specialty: u.specialty,
      professionalLicense: u.professionalLicense,
      isActive: u.isActive,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }
}

class InMemoryAuditoriaRepository {
  readonly logs: AuditLog[] = [];

  async append(data: Prisma.AuditLogCreateInput): Promise<void> {
    const entry: AuditLog = {
      id: randomUUID(),
      actorUserId: (data.actorUserId as string | null | undefined) ?? null,
      actorRole: (data.actorRole as string | null | undefined) ?? null,
      action: data.action,
      module: data.module,
      resourceType: data.resourceType,
      resourceId: (data.resourceId as string | null | undefined) ?? null,
      patientId: (data.patientId as string | null | undefined) ?? null,
      ipAddress: (data.ipAddress as string | null | undefined) ?? null,
      userAgent: (data.userAgent as string | null | undefined) ?? null,
      metadataJson: (data.metadataJson as Prisma.JsonValue | undefined) ?? null,
      createdAt: new Date(),
    };
    this.logs.push(entry);
  }

  async findMany(filters: AuditLogQueryFilters): Promise<{ items: AuditLog[]; total: number }> {
    const filtered = [...this.logs]
      .reverse()
      .filter((entry) => {
        if (filters.patientId && entry.patientId !== filters.patientId) return false;
        if (filters.actorUserId && entry.actorUserId !== filters.actorUserId) return false;
        if (filters.module && entry.module !== filters.module) return false;
        if (filters.action && entry.action !== filters.action) return false;
        if (filters.from && entry.createdAt < filters.from) return false;
        if (filters.to && entry.createdAt > filters.to) return false;
        return true;
      });

    return {
      items: filtered.slice(filters.offset, filters.offset + filters.limit),
      total: filtered.length,
    };
  }
}

class InMemoryPacientesRepository {
  readonly patients = new Map<string, PatientAdminRecord>();
  readonly medicalProfiles: MedicalProfileRecord[] = [];

  async isActive(id: string): Promise<{ id: string } | null> {
    const patient = this.patients.get(id);
    return patient && patient.isActive ? { id: patient.id } : null;
  }

  async findById(id: string): Promise<PatientAdminRecord | null> {
    return this.patients.get(id) ?? null;
  }

  async findMany(
    filter: FindPatientsFilter,
  ): Promise<{ items: PatientAdminRecord[]; total: number }> {
    const list = Array.from(this.patients.values()).filter((p) => {
      if (filter.isActive !== undefined && p.isActive !== filter.isActive) return false;
      if (filter.q) {
        const q = filter.q.toLowerCase();
        const hay = `${p.firstName} ${p.lastName} ${p.ci ?? ''} ${p.phone ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return {
      items: list.slice(filter.offset, filter.offset + filter.limit),
      total: list.length,
    };
  }

  async findByCiAndComplement(
    ci: string,
    ciComplement: string | null,
    excludeId?: string,
  ): Promise<{ id: string } | null> {
    const found = Array.from(this.patients.values()).find((p) => {
      if (excludeId && p.id === excludeId) return false;
      if (p.ci !== ci) return false;
      const storedComp = p.ciComplement || null;
      return storedComp === (ciComplement || null);
    });
    return found ? { id: found.id } : null;
  }

  async create(data: CreatePatientRecordInput): Promise<PatientAdminRecord> {
    const now = new Date();
    const record: PatientAdminRecord = {
      id: randomUUID(),
      ...data,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.patients.set(record.id, record);
    return record;
  }

  async update(id: string, data: UpdatePatientRecordInput): Promise<PatientAdminRecord> {
    const existing = this.patients.get(id)!;
    const updated: PatientAdminRecord = {
      ...existing,
      ...data,
      updatedAt: new Date(),
    };
    this.patients.set(id, updated);
    return updated;
  }

  async findLatestMedicalProfile(patientId: string): Promise<MedicalProfileRecord | null> {
    return (
      this.medicalProfiles
        .filter((p) => p.patientId === patientId)
        .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null
    );
  }

  async findMedicalProfileHistory(patientId: string): Promise<MedicalProfileRecord[]> {
    return this.medicalProfiles
      .filter((p) => p.patientId === patientId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async appendMedicalProfileVersion(
    input: AppendMedicalProfileInput,
  ): Promise<MedicalProfileRecord> {
    const latest = await this.findLatestMedicalProfile(input.patientId);
    const created: MedicalProfileRecord = {
      id: randomUUID(),
      patientId: input.patientId,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      previousVersionId: latest?.id ?? null,
      allergies: input.allergies,
      chronicConditions: input.chronicConditions,
      currentMedications: input.currentMedications,
      bloodType: input.bloodType,
      notes: input.notes,
      changeReason: input.changeReason,
      createdById: input.createdById,
      createdAt: new Date(),
    };
    this.medicalProfiles.push(created);
    return created;
  }
}

interface StoredResource {
  id: string;
  name: string;
  type: ResourceType;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredSchedule {
  id: string;
  professionalId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredAppointment {
  id: string;
  patientId: string;
  professionalId: string;
  resourceId: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  adminReason: string | null;
  cancelReason: string | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

class InMemoryAgendaRepository {
  readonly resources = new Map<string, StoredResource>();
  readonly schedulesList = new Map<string, StoredSchedule>();
  readonly appointments = new Map<string, StoredAppointment>();

  async listResources(filters?: { type?: ResourceType; isActive?: boolean }) {
    return Array.from(this.resources.values()).filter((r) => {
      if (filters?.type !== undefined && r.type !== filters.type) return false;
      if (filters?.isActive !== undefined && r.isActive !== filters.isActive) return false;
      return true;
    });
  }

  async findResource(id: string) {
    return this.resources.get(id) ?? null;
  }

  async findResourceByName(name: string) {
    return Array.from(this.resources.values()).find((r) => r.name === name) ?? null;
  }

  async createResource(data: { name: string; type: ResourceType; isActive?: boolean }) {
    const now = new Date();
    const record: StoredResource = {
      id: randomUUID(),
      name: data.name,
      type: data.type,
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.resources.set(record.id, record);
    return record;
  }

  async hasActiveResource(id: string) {
    const r = this.resources.get(id);
    return Boolean(r && r.isActive);
  }

  async listSchedules(filters?: {
    professionalId?: string;
    dayOfWeek?: number;
    isActive?: boolean;
  }) {
    return Array.from(this.schedulesList.values()).filter((s) => {
      if (filters?.professionalId && s.professionalId !== filters.professionalId) return false;
      if (filters?.dayOfWeek !== undefined && s.dayOfWeek !== filters.dayOfWeek) return false;
      if (filters?.isActive !== undefined && s.isActive !== filters.isActive) return false;
      return true;
    });
  }

  async createSchedule(data: {
    professionalId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    isActive?: boolean;
  }) {
    const now = new Date();
    const record: StoredSchedule = {
      id: randomUUID(),
      professionalId: data.professionalId,
      dayOfWeek: data.dayOfWeek,
      startTime: data.startTime,
      endTime: data.endTime,
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.schedulesList.set(record.id, record);
    return record;
  }

  async schedules(professionalId: string, dayOfWeek: number) {
    return Array.from(this.schedulesList.values())
      .filter((s) => s.professionalId === professionalId && s.dayOfWeek === dayOfWeek && s.isActive)
      .map((s) => ({ startTime: s.startTime, endTime: s.endTime }));
  }

  async find(id: string) {
    return this.appointments.get(id) ?? null;
  }

  async listAppointments(filters?: {
    from?: Date;
    to?: Date;
    professionalId?: string;
    resourceId?: string;
    patientId?: string;
    status?: AppointmentStatus;
  }) {
    return Array.from(this.appointments.values())
      .filter((a) => {
        if (filters?.professionalId && a.professionalId !== filters.professionalId) return false;
        if (filters?.resourceId && a.resourceId !== filters.resourceId) return false;
        if (filters?.patientId && a.patientId !== filters.patientId) return false;
        if (filters?.status && a.status !== filters.status) return false;
        if (filters?.from && a.startsAt < filters.from) return false;
        if (filters?.to && a.startsAt > filters.to) return false;
        return true;
      })
      .map((a) => this.summary(a));
  }

  async busyIntervals(professionalId: string, resourceId: string, start: Date, end: Date) {
    return Array.from(this.appointments.values())
      .filter(
        (a) =>
          (a.professionalId === professionalId || a.resourceId === resourceId) &&
          a.status !== AppointmentStatus.CANCELADA &&
          a.startsAt < end &&
          a.endsAt > start,
      )
      .map((a) => ({ startsAt: a.startsAt, endsAt: a.endsAt }));
  }

  async overlaps(
    slot: { startsAt: Date; endsAt: Date },
    assignment: { professionalId: string } | { resourceId: string },
    excludeId?: string,
  ) {
    const found = Array.from(this.appointments.values()).find((a) => {
      if (excludeId && a.id === excludeId) return false;
      if (a.status === AppointmentStatus.CANCELADA) return false;
      if ('professionalId' in assignment && a.professionalId !== assignment.professionalId) {
        return false;
      }
      if ('resourceId' in assignment && a.resourceId !== assignment.resourceId) {
        return false;
      }
      return a.startsAt < slot.endsAt && a.endsAt > slot.startsAt;
    });
    return found ? { id: found.id } : null;
  }

  async create(data: {
    patientId: string;
    professionalId: string;
    resourceId: string;
    startsAt: Date;
    endsAt: Date;
    adminReason?: string;
    createdById: string;
  }) {
    const now = new Date();
    const record: StoredAppointment = {
      id: randomUUID(),
      patientId: data.patientId,
      professionalId: data.professionalId,
      resourceId: data.resourceId,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      status: AppointmentStatus.PROGRAMADA,
      adminReason: data.adminReason ?? null,
      cancelReason: null,
      createdById: data.createdById,
      createdAt: now,
      updatedAt: now,
    };
    this.appointments.set(record.id, record);
    return this.summary(record);
  }

  async update(id: string, previousUpdate: Date, data: Partial<StoredAppointment>) {
    const existing = this.appointments.get(id);
    if (!existing || existing.updatedAt.getTime() !== previousUpdate.getTime()) {
      throw new ConflictException('La cita cambió. Vuelve a consultarla');
    }
    const updated: StoredAppointment = {
      ...existing,
      ...data,
      updatedAt: new Date(Math.max(Date.now(), previousUpdate.getTime() + 1)),
    };
    this.appointments.set(id, updated);
    return this.summary(updated);
  }

  private summary(a: StoredAppointment) {
    return {
      id: a.id,
      patientId: a.patientId,
      professionalId: a.professionalId,
      resourceId: a.resourceId,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      status: a.status,
      adminReason: a.adminReason,
      cancelReason: a.cancelReason,
    };
  }
}

class InMemoryHistoriaClinicaRepository {
  readonly notes = new Map<string, ClinicalNoteRecord>();
  readonly versions: ClinicalNoteVersionRecord[] = [];
  readonly attachments = new Map<string, ClinicalAttachmentRecord>();

  async findNotesByPatientId(patientId: string): Promise<ClinicalNoteWithCurrentVersionRecord[]> {
    return Array.from(this.notes.values())
      .filter((n) => n.patientId === patientId)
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
      prescriptionJson: input.prescriptionJson as Prisma.JsonValue,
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
    const note = this.notes.get(input.clinicalNoteId);
    if (!note) return null;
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
      prescriptionJson: input.prescriptionJson as Prisma.JsonValue,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
    };
    this.versions.push(version);
    const updatedNote: ClinicalNoteRecord = { ...note, currentVersionId: version.id };
    this.notes.set(note.id, updatedNote);
    return { ...updatedNote, versionCount: version.versionNumber, currentVersion: version };
  }

  async findAttachmentsByPatientId(patientId: string): Promise<ClinicalAttachmentRecord[]> {
    return Array.from(this.attachments.values()).filter((a) => a.patientId === patientId);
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
    const odontogram = this.odontograms.get(patientId);
    if (!odontogram) return null;
    const list = this.versions
      .filter((v) => v.odontogramId === odontogram.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return {
      ...odontogram,
      versionCount: list.length,
      currentVersion: list[0] ?? null,
    };
  }

  async findOdontogramVersions(
    patientId: string,
  ): Promise<{ odontogramId: string; versions: OdontogramVersionRecord[] } | null> {
    const odontogram = this.odontograms.get(patientId);
    if (!odontogram) return null;
    const list = this.versions
      .filter((v) => v.odontogramId === odontogram.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return { odontogramId: odontogram.id, versions: list };
  }

  async findOdontogramVersionByNumber(
    patientId: string,
    versionNumber: number,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord } | null> {
    const odontogram = this.odontograms.get(patientId);
    if (!odontogram) return null;
    const found = this.versions.find(
      (v) => v.odontogramId === odontogram.id && v.versionNumber === versionNumber,
    );
    return found ? { odontogramId: odontogram.id, version: found } : null;
  }

  async findLatestVersionMeta(
    patientId: string,
  ): Promise<{ odontogramId: string; versionNumber: number; versionId: string } | null> {
    const agg = await this.findOdontogramWithCurrentVersion(patientId);
    if (!agg || !agg.currentVersion) return null;
    return {
      odontogramId: agg.id,
      versionNumber: agg.currentVersion.versionNumber,
      versionId: agg.currentVersion.id,
    };
  }

  async appendOdontogramVersion(
    input: AppendOdontogramVersionInput,
  ): Promise<{ odontogramId: string; version: OdontogramVersionRecord }> {
    let odontogram = this.odontograms.get(input.patientId);
    if (!odontogram) {
      odontogram = {
        id: randomUUID(),
        patientId: input.patientId,
        currentVersionId: null,
        createdAt: new Date(),
      };
      this.odontograms.set(input.patientId, odontogram);
    }

    const latest = this.versions
      .filter((v) => v.odontogramId === odontogram!.id)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];

    const versionId = randomUUID();
    const version: OdontogramVersionRecord = {
      id: versionId,
      odontogramId: odontogram.id,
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

    this.versions.push(version);
    odontogram.currentVersionId = versionId;
    return { odontogramId: odontogram.id, version };
  }

  async findTreatmentPlansByPatient(patientId: string): Promise<TreatmentPlanRecord[]> {
    return Array.from(this.treatmentPlans.values()).filter((p) => p.patientId === patientId);
  }

  async findTreatmentPlanById(planId: string): Promise<TreatmentPlanRecord | null> {
    return this.treatmentPlans.get(planId) ?? null;
  }

  async createTreatmentPlan(input: CreateTreatmentPlanRecordInput): Promise<TreatmentPlanRecord> {
    const now = new Date();
    const planId = randomUUID();
    const plan: TreatmentPlanRecord = {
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
        status: 'PROPUESTO',
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      })),
    };
    this.treatmentPlans.set(planId, plan);
    return plan;
  }

  async updateTreatmentPlanItemStatus(
    input: UpdateTreatmentPlanItemStatusRecordInput,
  ): Promise<TreatmentPlanRecord> {
    const plan = this.treatmentPlans.get(input.planId)!;
    const item = plan.items.find((i) => i.id === input.itemId)!;
    item.status = input.status;
    item.completedAt = input.completedAt;
    item.updatedAt = new Date();
    plan.status = input.nextPlanStatus;
    plan.updatedAt = new Date();
    return plan;
  }
}

class InMemoryConsultasRepository {
  readonly templates = new Map<string, SpecialtyTemplateRecord>();
  readonly consultations = new Map<string, ConsultationRecord>();
  readonly versions: ConsultationVersionRecord[] = [];

  async findTemplates(filter: FindTemplatesFilter): Promise<SpecialtyTemplateRecord[]> {
    return Array.from(this.templates.values())
      .filter((t) => {
        if (filter.specialtyCode && t.specialtyCode !== filter.specialtyCode) return false;
        if (filter.isActive !== undefined && t.isActive !== filter.isActive) return false;
        return true;
      })
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async findTemplateById(templateId: string): Promise<SpecialtyTemplateRecord | null> {
    return this.templates.get(templateId) ?? null;
  }

  async createTemplateVersion(
    input: CreateTemplateVersionInput,
  ): Promise<SpecialtyTemplateRecord> {
    const maxVersion = Array.from(this.templates.values())
      .filter((t) => t.specialtyCode === input.specialtyCode)
      .reduce((max, t) => Math.max(max, t.versionNumber), 0);

    const record: SpecialtyTemplateRecord = {
      id: randomUUID(),
      specialtyCode: input.specialtyCode,
      name: input.name,
      versionNumber: maxVersion + 1,
      isActive: input.isActive,
      schemaJson: structuredClone(input.schemaJson) as unknown as Prisma.JsonValue,
      createdById: input.createdById,
      createdAt: new Date(),
    };
    this.templates.set(record.id, record);
    return record;
  }

  async updateTemplateStatus(
    templateId: string,
    isActive: boolean,
  ): Promise<SpecialtyTemplateRecord> {
    const existing = this.templates.get(templateId)!;
    const updated: SpecialtyTemplateRecord = { ...existing, isActive };
    this.templates.set(templateId, updated);
    return updated;
  }

  async findConsultationsByPatientId(
    patientId: string,
  ): Promise<ConsultationWithCurrentVersionRecord[]> {
    return Array.from(this.consultations.values())
      .filter((c) => c.patientId === patientId)
      .map((consultation) => {
        const template = this.templates.get(consultation.templateId)!;
        const list = this.versions
          .filter((v) => v.consultationId === consultation.id)
          .sort((a, b) => b.versionNumber - a.versionNumber);
        return {
          ...consultation,
          template: {
            id: template.id,
            specialtyCode: template.specialtyCode,
            name: template.name,
            versionNumber: template.versionNumber,
            isActive: template.isActive,
          },
          versionCount: list.length,
          currentVersion: list[0] ?? null,
        };
      });
  }

  async findConsultationByIdWithTemplate(
    consultationId: string,
  ): Promise<ConsultationWithTemplateRecord | null> {
    const consultation = this.consultations.get(consultationId);
    if (!consultation) return null;
    const template = this.templates.get(consultation.templateId);
    if (!template) return null;
    return { ...consultation, template };
  }

  async findVersionsByConsultationId(
    consultationId: string,
  ): Promise<ConsultationVersionRecord[]> {
    return this.versions
      .filter((v) => v.consultationId === consultationId)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async createConsultationWithFirstVersion(
    input: CreateConsultationWithVersionInput,
  ): Promise<ConsultationWithCurrentVersionRecord> {
    const template = this.templates.get(input.templateId)!;
    const now = new Date();
    const consultationId = randomUUID();
    const versionId = randomUUID();
    const version: ConsultationVersionRecord = {
      id: versionId,
      consultationId,
      versionNumber: 1,
      previousVersionId: null,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: null,
      authorId: input.authorId,
      createdAt: now,
    };
    const consultation: ConsultationRecord = {
      id: consultationId,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      templateId: input.templateId,
      currentVersionId: versionId,
      createdAt: now,
    };
    this.consultations.set(consultationId, consultation);
    this.versions.push(version);
    return {
      ...consultation,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: 1,
      currentVersion: version,
    };
  }

  async appendCorrectionVersion(
    input: AppendConsultationCorrectionInput,
  ): Promise<ConsultationWithCurrentVersionRecord | null> {
    const existing = this.consultations.get(input.consultationId);
    if (!existing) return null;
    const latest = this.versions
      .filter((v) => v.consultationId === input.consultationId)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!latest) return null;
    const version: ConsultationVersionRecord = {
      id: randomUUID(),
      consultationId: input.consultationId,
      versionNumber: latest.versionNumber + 1,
      previousVersionId: latest.id,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
    };
    this.versions.push(version);
    const updated: ConsultationRecord = { ...existing, currentVersionId: version.id };
    this.consultations.set(existing.id, updated);
    const template = this.templates.get(existing.templateId)!;
    return {
      ...updated,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: version.versionNumber,
      currentVersion: version,
    };
  }
}

class InMemoryCajaRepository {
  readonly budgets = new Map<string, BudgetWithDetailsRecord>();
  readonly payments = new Map<string, PaymentRecord>();

  async findBudgetsByPatientId(patientId: string): Promise<BudgetWithDetailsRecord[]> {
    return Array.from(this.budgets.values())
      .filter((b) => b.patientId === patientId)
      .map((b) => this.hydrate(b.id)!);
  }

  async findBudgetById(budgetId: string): Promise<BudgetWithDetailsRecord | null> {
    return this.hydrate(budgetId);
  }

  async findPaymentWithBudgetById(paymentId: string): Promise<PaymentWithBudgetRecord | null> {
    const payment = this.payments.get(paymentId);
    if (!payment) return null;
    const budget = this.budgets.get(payment.budgetId);
    if (!budget) return null;
    return { ...payment, budget };
  }

  async findPaymentsInWindow(startUtc: Date, endUtc: Date): Promise<PaymentRecord[]> {
    return Array.from(this.payments.values()).filter(
      (p) => p.paidAt >= startUtc && p.paidAt < endUtc,
    );
  }

  async createBudget(input: CreateBudgetPersistenceInput): Promise<BudgetWithDetailsRecord> {
    const now = new Date();
    const id = randomUUID();
    const record: BudgetWithDetailsRecord = {
      id,
      patientId: input.patientId,
      treatmentPlanId: input.treatmentPlanId,
      status: input.status,
      subtotalBob: toPrismaDecimal(input.subtotalCentavos),
      discountBob: toPrismaDecimal(input.discountCentavos),
      totalBob: toPrismaDecimal(input.totalCentavos),
      paidTotalBob: toPrismaDecimal(0),
      balanceBob: toPrismaDecimal(input.totalCentavos),
      createdById: input.createdById,
      createdAt: now,
      updatedAt: now,
      items: input.items.map((item) => ({
        id: randomUUID(),
        budgetId: id,
        treatmentPlanItemId: item.treatmentPlanItemId,
        description: item.description,
        quantity: item.quantity,
        unitPriceBob: toPrismaDecimal(item.unitPriceCentavos),
        totalBob: toPrismaDecimal(item.totalCentavos),
      })),
      payments: [],
    };
    this.budgets.set(id, record);
    return this.hydrate(id)!;
  }

  async updateBudgetStatus(
    budgetId: string,
    status: BudgetStatus,
  ): Promise<BudgetWithDetailsRecord> {
    const budget = this.budgets.get(budgetId);
    if (!budget) throw new NotFoundException('Presupuesto no encontrado');
    budget.status = status;
    budget.updatedAt = new Date();
    return this.hydrate(budgetId)!;
  }

  async recordPaymentAtomic(
    input: RecordPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    const budget = this.budgets.get(input.budgetId);
    if (!budget) throw new NotFoundException('Presupuesto no encontrado');
    if (
      budget.status !== BudgetStatus.APROBADO &&
      budget.status !== BudgetStatus.PARCIALMENTE_PAGADO
    ) {
      throw new BadRequestException(
        'Solo se pueden registrar pagos sobre presupuestos en estado APROBADO o PARCIALMENTE_PAGADO',
      );
    }

    const totalCentavos = toCentavos(budget.totalBob, 'totalBob');
    const paidCentavos = toCentavos(budget.paidTotalBob, 'paidTotalBob');
    const balanceCentavos = toCentavos(budget.balanceBob, 'balanceBob');
    if (input.amountCentavos <= 0 || input.amountCentavos > balanceCentavos) {
      throw new BadRequestException('El monto del pago excede el saldo pendiente del presupuesto');
    }

    const newPaidCentavos = addCentavos(paidCentavos, input.amountCentavos);
    const newBalanceCentavos = totalCentavos - newPaidCentavos;
    const payment: PaymentRecord = {
      id: randomUUID(),
      budgetId: budget.id,
      patientId: budget.patientId,
      receiptNumber: input.receiptNumber,
      amountBob: toPrismaDecimal(input.amountCentavos),
      method: input.method,
      reference: input.reference,
      status: PaymentStatus.REGISTRADO,
      voidReason: null,
      voidedById: null,
      voidedAt: null,
      receivedById: input.receivedById,
      paidAt: input.paidAt,
      createdAt: new Date(),
    };
    this.payments.set(payment.id, payment);
    budget.paidTotalBob = toPrismaDecimal(newPaidCentavos);
    budget.balanceBob = toPrismaDecimal(newBalanceCentavos);
    budget.status =
      newBalanceCentavos === 0 ? BudgetStatus.PAGADO : BudgetStatus.PARCIALMENTE_PAGADO;
    budget.updatedAt = new Date();
    return { payment, budget: this.hydrate(budget.id)! };
  }

  async voidPaymentAtomic(
    input: VoidPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (payment.status === PaymentStatus.ANULADO) {
      throw new BadRequestException('El pago ya fue anulado previamente');
    }

    const budget = this.budgets.get(payment.budgetId)!;
    const paymentCentavos = toCentavos(payment.amountBob, 'amountBob');
    const totalCentavos = toCentavos(budget.totalBob, 'totalBob');
    const paidCentavos = toCentavos(budget.paidTotalBob, 'paidTotalBob');
    const newPaidCentavos = paidCentavos - paymentCentavos;
    const newBalanceCentavos = totalCentavos - newPaidCentavos;

    payment.status = PaymentStatus.ANULADO;
    payment.voidReason = input.voidReason;
    payment.voidedById = input.voidedById;
    payment.voidedAt = input.voidedAt;

    budget.paidTotalBob = toPrismaDecimal(newPaidCentavos);
    budget.balanceBob = toPrismaDecimal(newBalanceCentavos);
    budget.status =
      newPaidCentavos === 0 ? BudgetStatus.APROBADO : BudgetStatus.PARCIALMENTE_PAGADO;
    budget.updatedAt = new Date();
    return { payment, budget: this.hydrate(budget.id)! };
  }

  private hydrate(id: string): BudgetWithDetailsRecord | null {
    const budget = this.budgets.get(id);
    if (!budget) return null;
    const payments = Array.from(this.payments.values()).filter((p) => p.budgetId === id);
    return { ...budget, items: [...budget.items], payments };
  }
}

// ============================================================================
// Suite E2E completa de los 8 módulos sobre AppModule real
// ============================================================================

describe('Flujo Clínico Completo E2E — Todos los 8 Módulos (Fase 8)', () => {
  let app: INestApplication;
  let originalJwtSecret: string | undefined;

  const authStore = new InMemoryAuthAndUsersStore();
  const auditRepo = new InMemoryAuditoriaRepository();
  const pacientesRepo = new InMemoryPacientesRepository();
  const agendaRepo = new InMemoryAgendaRepository();
  const historiaRepo = new InMemoryHistoriaClinicaRepository();
  const odontoRepo = new InMemoryOdontologiaRepository();
  const consultasRepo = new InMemoryConsultasRepository();
  const cajaRepo = new InMemoryCajaRepository();

  const TEST_PASSWORD = 'ClaveFicticiaE2E_2026_Segura!';

  const staffIds = {
    admin: '11111111-1111-4111-8111-111111111101',
    odonto: '22222222-2222-4222-8222-222222222202',
    medico: '33333333-3333-4333-8333-333333333303',
    recepcion: '44444444-4444-4444-8444-444444444404',
  };

  const tokens: Record<'admin' | 'odonto' | 'medico' | 'recepcion', string> = {
    admin: '',
    odonto: '',
    medico: '',
    recepcion: '',
  };

  const api = () => request(app.getHttpServer());
  const bearer = (req: request.Test, token: string) =>
    req.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    originalJwtSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET =
      'e2e_fictitious_test_secret_minimum_64_bytes_for_jwt_and_hmac_2026!!';

    const passwordHash = await hashPassword(TEST_PASSWORD);
    const now = new Date('2026-01-01T12:00:00.000Z');

    authStore.seedUser({
      id: staffIds.admin,
      email: 'admin.e2e@consultorio.test',
      fullName: 'Elena Vargas Administradora (Ficticia)',
      role: Role.ADMIN,
      specialty: null,
      professionalLicense: null,
      isActive: true,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
    });
    authStore.seedUser({
      id: staffIds.odonto,
      email: 'odonto.e2e@consultorio.test',
      fullName: 'Dr. Mateo Quispe Odontólogo (Ficticio)',
      role: Role.ODONTOLOGO,
      specialty: 'Odontología General',
      professionalLicense: 'MAT-ODO-9001',
      isActive: true,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
    });
    authStore.seedUser({
      id: staffIds.medico,
      email: 'medico.e2e@consultorio.test',
      fullName: 'Dra. Valeria Rojas Médica (Ficticia)',
      role: Role.MEDICO,
      specialty: 'Medicina General',
      professionalLicense: 'MAT-MED-9002',
      isActive: true,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
    });
    authStore.seedUser({
      id: staffIds.recepcion,
      email: 'recepcion.e2e@consultorio.test',
      fullName: 'Sofía Choque Recepción (Ficticia)',
      role: Role.RECEPCION,
      specialty: null,
      professionalLicense: null,
      isActive: true,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
        $connect: jest.fn().mockResolvedValue(undefined),
        $disconnect: jest.fn().mockResolvedValue(undefined),
      })
      .overrideProvider(AgendaPrisma)
      .useValue({
        $disconnect: jest.fn().mockResolvedValue(undefined),
      })
      .overrideProvider(AuthRepository)
      .useValue(new InMemoryAuthRepository(authStore))
      .overrideProvider(UsersRepository)
      .useValue(new InMemoryUsersRepository(authStore))
      .overrideProvider(AuditoriaRepository)
      .useValue(auditRepo)
      .overrideProvider(PacientesRepository)
      .useValue(pacientesRepo)
      .overrideProvider(AgendaRepository)
      .useValue(agendaRepo)
      .overrideProvider(HistoriaClinicaRepository)
      .useValue(historiaRepo)
      .overrideProvider(OdontologiaRepository)
      .useValue(odontoRepo)
      .overrideProvider(ConsultasRepository)
      .useValue(consultasRepo)
      .overrideProvider(CajaRepository)
      .useValue(cajaRepo)
      .compile();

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

    // Autenticación real vía Argon2id + JWT HS256 para los 4 roles
    const login = async (email: string) => {
      const res = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: TEST_PASSWORD })
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      return res.body.accessToken as string;
    };

    tokens.admin = await login('admin.e2e@consultorio.test');
    tokens.odonto = await login('odonto.e2e@consultorio.test');
    tokens.medico = await login('medico.e2e@consultorio.test');
    tokens.recepcion = await login('recepcion.e2e@consultorio.test');
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalJwtSecret;
    }
  });

  it('ejercita de punta a punta los 8 módulos cumpliendo RBAC, versionado append-only, observación solo lectura, caja BOB y auditoría', async () => {
    // =========================================================================
    // 0. Healthcheck y verificación de identidad (/auth/me)
    // =========================================================================
    const healthRes = await api().get('/api/v1/health').expect(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.database).toBe('up');

    const odontoMe = await bearer(api().get('/api/v1/auth/me'), tokens.odonto).expect(200);
    expect(odontoMe.body.capabilities.canModifyOdontogram).toBe(true);

    const medicoMe = await bearer(api().get('/api/v1/auth/me'), tokens.medico).expect(200);
    expect(medicoMe.body.capabilities.canReadOdontogram).toBe(true);
    expect(medicoMe.body.capabilities.canModifyOdontogram).toBe(false);

    // =========================================================================
    // 1. RECEPCION crea paciente ficticio, recibe solo DTO administrativo
    //    y es bloqueado con 403 en historia-clinica, odontologia, consultas y auditoria
    // =========================================================================
    const createPatientRes = await bearer(api().post('/api/v1/pacientes'), tokens.recepcion)
      .send({
        ci: '7845120',
        ciComplement: '1A',
        firstName: 'Camila',
        lastName: 'Mamani Condori',
        birthDate: '1995-04-12',
        sex: 'F',
        phone: '71900123',
        email: 'camila.ficticia@consultorio.test',
        address: 'Av. Arce Nro. 450 (Ficticia), La Paz',
      })
      .expect(201);

    const patientId = createPatientRes.body.id as string;
    expect(patientId).toBeDefined();
    expect(createPatientRes.body.firstName).toBe('Camila');

    const recepPatientDetail = await bearer(
      api().get(`/api/v1/pacientes/${patientId}`),
      tokens.recepcion,
    ).expect(200);
    expect(recepPatientDetail.body.id).toBe(patientId);
    expect(recepPatientDetail.body).not.toHaveProperty('medicalProfile');
    expect(recepPatientDetail.body).not.toHaveProperty('allergies');
    expect(recepPatientDetail.body).not.toHaveProperty('chronicConditions');

    // Bloqueos 403 Forbidden estrictos para RECEPCION
    await bearer(api().get(`/api/v1/pacientes/${patientId}/perfil-medico`), tokens.recepcion).expect(
      403,
    );
    await bearer(api().get(`/api/v1/historia-clinica/paciente/${patientId}`), tokens.recepcion).expect(
      403,
    );
    await bearer(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      tokens.recepcion,
    ).expect(403);
    await bearer(api().get(`/api/v1/consultas/paciente/${patientId}`), tokens.recepcion).expect(403);
    await bearer(api().get('/api/v1/consultas/plantillas'), tokens.recepcion).expect(403);
    await bearer(api().get('/api/v1/auditoria'), tokens.recepcion).expect(403);

    // =========================================================================
    // 1b. Módulo Agenda: ADMIN crea sillón y horario; RECEPCION agenda cita y se valida 409 anti-solapamiento
    // =========================================================================
    const resourceRes = await bearer(api().post('/api/v1/agenda/recursos'), tokens.admin)
      .send({ name: 'Sillón Odontológico 1 E2E', type: ResourceType.SILLON })
      .expect(201);
    const resourceId = resourceRes.body.id as string;

    await bearer(api().post('/api/v1/agenda/horarios'), tokens.admin)
      .send({
        professionalId: staffIds.odonto,
        dayOfWeek: 1,
        startTime: '08:00',
        endTime: '18:00',
      })
      .expect(201);

    const apptRes = await bearer(api().post('/api/v1/agenda/citas'), tokens.recepcion)
      .send({
        patientId,
        professionalId: staffIds.odonto,
        resourceId,
        startsAt: '2040-05-07T14:00:00.000Z',
        endsAt: '2040-05-07T14:30:00.000Z',
        adminReason: 'Evaluación odontológica inicial ficticia',
      })
      .expect(201);
    const appointmentId = apptRes.body.id as string;

    // Intento de solapamiento sobre mismo profesional/sillón -> 409 Conflict
    await bearer(api().post('/api/v1/agenda/citas'), tokens.recepcion)
      .send({
        patientId,
        professionalId: staffIds.odonto,
        resourceId,
        startsAt: '2040-05-07T14:15:00.000Z',
        endsAt: '2040-05-07T14:45:00.000Z',
      })
      .expect(409);

    // =========================================================================
    // 2. ODONTOLOGO crea perfil médico v1, nota clínica v1 + corrección v2 (v1 intacta),
    //    odontograma v1 + v2 y genera enlace firmado de observación solo lectura
    // =========================================================================
    const medicalProfileRes = await bearer(
      api().post(`/api/v1/pacientes/${patientId}/perfil-medico`),
      tokens.odonto,
    )
      .send({
        allergies: 'Alergia ficticia a penicilina',
        chronicConditions: 'Sin antecedentes crónicos relevantes',
        currentMedications: 'Ninguna',
        bloodType: 'O+',
        notes: 'Apta para procedimientos odontológicos bajo protocolo estándar',
      })
      .expect(201);
    expect(medicalProfileRes.body.versionNumber).toBe(1);

    // RECEPCION sigue sin ver medicalProfile aun después de creado
    const recepStillClean = await bearer(
      api().get(`/api/v1/pacientes/${patientId}`),
      tokens.recepcion,
    ).expect(200);
    expect(recepStillClean.body).not.toHaveProperty('medicalProfile');

    // Nota clínica v1
    const noteV1Res = await bearer(api().post('/api/v1/historia-clinica/notas'), tokens.odonto)
      .send({
        patientId,
        appointmentId,
        noteType: ClinicalNoteType.EVOLUCION,
        title: 'Evaluación inicial pieza 16',
        content: 'Se observa lesión cariosa oclusal moderada en pieza 16.',
        diagnosisCode: 'K02.1',
      })
      .expect(201);
    const noteId = noteV1Res.body.id as string;
    const noteV1Id = noteV1Res.body.currentVersion.id as string;
    expect(noteV1Res.body.currentVersion.versionNumber).toBe(1);

    // Corrección versionada v2 (v1 preservada)
    const noteV2Res = await bearer(
      api().post(`/api/v1/historia-clinica/notas/${noteId}/correcciones`),
      tokens.odonto,
    )
      .send({
        correctionReason: 'Se precisa compromiso mesio-oclusal tras radiografía periapical',
        title: 'Evaluación inicial pieza 16 (ampliada)',
        content: 'Lesión cariosa mesio-oclusal en pieza 16 sin compromiso pulpar.',
        diagnosisCode: 'K02.2',
      })
      .expect(201);
    expect(noteV2Res.body.currentVersion.versionNumber).toBe(2);
    expect(noteV2Res.body.currentVersion.previousVersionId).toBe(noteV1Id);

    const noteHistoryRes = await bearer(
      api().get(`/api/v1/historia-clinica/notas/${noteId}/versiones`),
      tokens.odonto,
    ).expect(200);
    expect(noteHistoryRes.body.versions).toHaveLength(2);
    expect(noteHistoryRes.body.versions[0].versionNumber).toBe(1);
    expect(noteHistoryRes.body.versions[0].diagnosisCode).toBe('K02.1');
    expect(noteHistoryRes.body.versions[1].versionNumber).toBe(2);
    expect(noteHistoryRes.body.versions[1].diagnosisCode).toBe('K02.2');

    // Odontograma v1 y v2 (append-only)
    const odontoV1Res = await bearer(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      tokens.odonto,
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        appointmentId,
        summaryNotes: 'NOTA INTERNA CONFIDENCIAL: paciente con sensibilidad moderada',
        toothEntries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'CARIES',
            notes: 'Caries oclusal inicial',
          },
        ],
      })
      .expect(201);
    const odontoV1Id = odontoV1Res.body.version.id as string;
    expect(odontoV1Res.body.version.versionNumber).toBe(1);
    expect(odontoV1Res.body.mode).toBe('EDIT');
    expect(odontoV1Res.body.canEdit).toBe(true);

    const odontoV2Res = await bearer(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      tokens.odonto,
    )
      .send({
        dentitionType: DentitionType.PERMANENTE,
        summaryNotes: 'NOTA INTERNA CONFIDENCIAL v2: restaurar en siguiente sesión',
        correctionReason: 'Se agrega hallazgo mesial en pieza 16 y corona en pieza 21',
        toothEntries: [
          {
            toothCode: '16',
            surface: ToothSurface.OCLUSAL_INCISAL,
            conditionCode: 'CARIES',
            notes: 'Caries oclusal confirmada',
          },
          {
            toothCode: '16',
            surface: ToothSurface.MESIAL,
            conditionCode: 'CARIES',
            notes: 'Compromiso mesial',
          },
          {
            toothCode: '21',
            surface: ToothSurface.PIEZA_COMPLETA,
            conditionCode: 'CORONA',
            notes: 'Corona cerámica previa',
          },
        ],
      })
      .expect(201);
    expect(odontoV2Res.body.version.versionNumber).toBe(2);
    expect(odontoV2Res.body.version.previousVersionId).toBe(odontoV1Id);

    // Enlace firmado de observación solo lectura
    const linkRes = await bearer(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/enlace-observacion`),
      tokens.odonto,
    )
      .send({ expiresInHours: 12 })
      .expect(201);
    const observationToken = linkRes.body.token as string;
    expect(observationToken).toMatch(/^obs1\./);
    expect(linkRes.body.mode).toBe('READ_ONLY');
    expect(linkRes.body.canEdit).toBe(false);

    // =========================================================================
    // 3. Usuario final abre GET /api/v1/odontologia/observacion/:token (READ_ONLY, sin notas internas)
    //    y es rechazado (401) al usar ese token como Bearer en endpoints de staff
    // =========================================================================
    const observeRes = await api()
      .get(`/api/v1/odontologia/observacion/${observationToken}`)
      .expect(200);
    expect(observeRes.body.mode).toBe('READ_ONLY');
    expect(observeRes.body.canEdit).toBe(false);
    expect(observeRes.body.currentVersion.versionNumber).toBe(2);
    expect(observeRes.body.currentVersion).not.toHaveProperty('summaryNotes');
    expect(observeRes.body.currentVersion).not.toHaveProperty('correctionReason');
    expect(observeRes.body.currentVersion).not.toHaveProperty('authorId');
    expect(JSON.stringify(observeRes.body)).not.toContain('NOTA INTERNA CONFIDENCIAL');

    // Intento de usar observationToken como Bearer en rutas de staff -> 401 Unauthorized
    await bearer(api().get('/api/v1/pacientes'), observationToken).expect(401);
    await bearer(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      observationToken,
    ).expect(401);
    await bearer(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      observationToken,
    )
      .send({ toothEntries: [] })
      .expect(401);

    // =========================================================================
    // 4. MEDICO lee odontograma (READ_ONLY, canEdit: false), recibe 403 al modificar,
    //    y crea una consulta dinámica validada contra plantilla creada por ADMIN
    // =========================================================================
    const medicoOdontoRes = await bearer(
      api().get(`/api/v1/odontologia/paciente/${patientId}/odontograma`),
      tokens.medico,
    ).expect(200);
    expect(medicoOdontoRes.body.mode).toBe('READ_ONLY');
    expect(medicoOdontoRes.body.canEdit).toBe(false);
    expect(medicoOdontoRes.body.currentVersion.versionNumber).toBe(2);

    await bearer(
      api().post(`/api/v1/odontologia/paciente/${patientId}/odontograma/versiones`),
      tokens.medico,
    )
      .send({
        correctionReason: 'Intento no autorizado de médico',
        toothEntries: [],
      })
      .expect(403);

    // ADMIN crea plantilla dinámica de especialidad
    const templateRes = await bearer(api().post('/api/v1/consultas/plantillas'), tokens.admin)
      .send({
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Evaluación Medicina General Ficticia',
        schemaJson: {
          sections: [
            {
              id: 'signos-vitales',
              title: 'Signos Vitales',
              fields: [
                {
                  key: 'presionArterial',
                  label: 'Presión Arterial',
                  type: 'text',
                  required: true,
                },
                {
                  key: 'temperaturaC',
                  label: 'Temperatura (°C)',
                  type: 'number',
                  required: true,
                  min: 34,
                  max: 43,
                },
              ],
            },
          ],
        },
      })
      .expect(201);
    const templateId = templateRes.body.id as string;

    // MEDICO sin campo obligatorio -> 400 Bad Request
    await bearer(api().post('/api/v1/consultas'), tokens.medico)
      .send({
        patientId,
        templateId,
        answersJson: { temperaturaC: 36.6 },
      })
      .expect(400);

    // MEDICO registra consulta válida -> 201 Created
    const consultRes = await bearer(api().post('/api/v1/consultas'), tokens.medico)
      .send({
        patientId,
        templateId,
        answersJson: {
          presionArterial: '118/76',
          temperaturaC: 36.6,
        },
      })
      .expect(201);
    expect(consultRes.body.currentVersion.versionNumber).toBe(1);
    expect(consultRes.body.template.specialtyCode).toBe('MEDICINA_GENERAL');

    // =========================================================================
    // 5. RECEPCION crea presupuesto de 1000.00 BOB, registra pago parcial QR de 400.00 BOB,
    //    recibe 400 por sobrepago (700.00) y 403 al intentar anular el pago
    // =========================================================================
    const budgetRes = await bearer(api().post('/api/v1/caja/presupuestos'), tokens.recepcion)
      .send({
        patientId,
        items: [
          {
            description: 'Restauración integral pieza 16 y profilaxis ficticia',
            quantity: 1,
            unitPriceBob: 1000,
          },
        ],
      })
      .expect(201);
    const budgetId = budgetRes.body.id as string;
    expect(budgetRes.body.currency).toBe('BOB');
    expect(budgetRes.body.totalBob).toBe('1000.00');
    expect(budgetRes.body.balanceBob).toBe('1000.00');
    expect(budgetRes.body.status).toBe(BudgetStatus.APROBADO);

    const paymentRes = await bearer(
      api().post(`/api/v1/caja/presupuestos/${budgetId}/pagos`),
      tokens.recepcion,
    )
      .send({
        amountBob: 400,
        method: PaymentMethod.QR,
        reference: 'QR-E2E-TEST-0001',
        paidAt: '2026-05-15T15:00:00.000Z',
      })
      .expect(201);
    const paymentId = paymentRes.body.payment.id as string;
    expect(paymentRes.body.payment.amountBob).toBe('400.00');
    expect(paymentRes.body.budget.paidTotalBob).toBe('400.00');
    expect(paymentRes.body.budget.balanceBob).toBe('600.00');
    expect(paymentRes.body.budget.status).toBe(BudgetStatus.PARCIALMENTE_PAGADO);

    // Sobrepago de 700.00 BOB (saldo pendiente 600.00) -> 400 Bad Request
    await bearer(api().post(`/api/v1/caja/presupuestos/${budgetId}/pagos`), tokens.recepcion)
      .send({
        amountBob: 700,
        method: PaymentMethod.EFECTIVO,
      })
      .expect(400);

    // RECEPCION intenta anular el pago -> 403 Forbidden
    await bearer(api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`), tokens.recepcion)
      .send({ voidReason: 'Intento no autorizado desde recepción' })
      .expect(403);

    // =========================================================================
    // 6. ADMIN anula el pago (saldo restaurado a 1000.00, estado APROBADO)
    //    y consulta GET /api/v1/auditoria verificando trazabilidad transversal
    // =========================================================================
    const voidRes = await bearer(
      api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`),
      tokens.admin,
    )
      .send({ voidReason: 'Reversión administrativa auditada E2E' })
      .expect(200);
    expect(voidRes.body.payment.status).toBe(PaymentStatus.ANULADO);
    expect(voidRes.body.budget.paidTotalBob).toBe('0.00');
    expect(voidRes.body.budget.balanceBob).toBe('1000.00');
    expect(voidRes.body.budget.status).toBe(BudgetStatus.APROBADO);

    // Consulta de cierre diario en America/La_Paz excluyendo pago anulado
    const closingRes = await bearer(
      api().get('/api/v1/caja/cierre-diario?date=2026-05-15'),
      tokens.admin,
    ).expect(200);
    expect(closingRes.body.grandTotalBob).toBe('0.00');
    expect(closingRes.body.voidedCount).toBe(1);
    expect(closingRes.body.voidedTotalBob).toBe('400.00');

    // Auditoría inmutable consultada por ADMIN
    const auditRes = await bearer(api().get('/api/v1/auditoria?limit=200'), tokens.admin).expect(
      200,
    );
    expect(auditRes.body.total).toBeGreaterThanOrEqual(15);

    const auditedModules = new Set(
      (auditRes.body.items as Array<{ module: string }>).map((item) => item.module),
    );
    for (const mod of [
      'auth-usuarios',
      'pacientes',
      'agenda',
      'historia-clinica',
      'odontologia',
      'consultas',
      'caja',
    ]) {
      expect(auditedModules.has(mod)).toBe(true);
    }

    const auditedActions = new Set(
      (auditRes.body.items as Array<{ action: string }>).map((item) => item.action),
    );
    for (const expectedAction of [
      'LOGIN_EXITOSO',
      'PACIENTE_CREADO',
      'PATIENT_MEDICAL_PROFILE_CREATED',
      'CITA_CREADA',
      'CLINICAL_RECORD_CREATED',
      'CLINICAL_RECORD_CORRECTED',
      'ODONTOGRAM_VERSION_CREATED',
      'ODONTOGRAM_OBSERVATION_LINK_CREATED',
      'ODONTOGRAM_END_USER_OBSERVED',
      'ODONTOGRAM_READ',
      'CONSULTATION_TEMPLATE_CREATED',
      'CONSULTATION_CREATED',
      'PRESUPUESTO_CREADO',
      'PAGO_REGISTRADO',
      'PAGO_ANULADO',
    ]) {
      expect(auditedActions.has(expectedAction)).toBe(true);
    }
  });
});
