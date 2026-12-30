import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import { hasPermission, Permission } from '../../platform/auth/permissions';
import { AuditRequestContext, AuditoriaService } from '../auditoria/auditoria.service';
import {
  CreateMedicalProfileDto,
  CreatePatientDto,
  PaginatedPatientsDto,
  PatientAdminDto,
  PatientClinicalDetailDto,
  PatientMedicalProfileDto,
  QueryPatientsDto,
  UpdatePatientDto,
} from './dto/pacientes.dto';
import {
  MedicalProfileRecord,
  PacientesRepository,
  PatientAdminRecord,
  UpdatePatientRecordInput,
} from './pacientes.repository';

export interface PatientActor {
  id: string;
  role: Role;
  sessionId?: string;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCi(value: string | null | undefined): string | null {
  return normalizeOptionalString(value);
}

function normalizeCiComplement(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  return normalized ? normalized.toUpperCase() : null;
}

function normalizeEmail(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  return normalized ? normalized.toLowerCase() : null;
}

function parseOptionalDate(value: string | null | undefined): Date | null {
  const normalized = normalizeOptionalString(value);
  if (!normalized) return null;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('Fecha de nacimiento inválida');
  }
  return parsed;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}

function toAdminDto(record: PatientAdminRecord): PatientAdminDto {
  return {
    id: record.id,
    ci: record.ci,
    ciComplement: record.ciComplement,
    firstName: record.firstName,
    lastName: record.lastName,
    birthDate: record.birthDate,
    sex: record.sex,
    phone: record.phone,
    email: record.email,
    address: record.address,
    guardianName: record.guardianName,
    guardianPhone: record.guardianPhone,
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toMedicalProfileDto(record: MedicalProfileRecord): PatientMedicalProfileDto {
  return {
    id: record.id,
    patientId: record.patientId,
    versionNumber: record.versionNumber,
    allergies: record.allergies,
    chronicConditions: record.chronicConditions,
    currentMedications: record.currentMedications,
    bloodType: record.bloodType,
    notes: record.notes,
    changeReason: record.changeReason,
    previousVersionId: record.previousVersionId,
    createdById: record.createdById,
    createdAt: record.createdAt,
  };
}

@Injectable()
export class PacientesService {
  constructor(
    private readonly repository: PacientesRepository,
    private readonly audit: AuditoriaService,
  ) {}

  /**
   * Contrato público consumido por otros módulos (ej. agenda, historia-clinica, caja).
   * Valida que el paciente exista y permanezca activo.
   */
  async requireActive(id: string): Promise<void> {
    if (!isUUID(id) || !(await this.repository.isActive(id))) {
      throw new NotFoundException('Paciente activo no encontrado');
    }
  }

  async list(query: QueryPatientsDto): Promise<PaginatedPatientsDto> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const { items, total } = await this.repository.findMany({
      q: query.q,
      isActive: query.isActive,
      limit,
      offset,
    });

    return {
      items: items.map(toAdminDto),
      total,
      limit,
      offset,
    };
  }

  async create(
    actor: PatientActor,
    dto: CreatePatientDto,
    context?: AuditRequestContext,
  ): Promise<PatientAdminDto> {
    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();
    if (!firstName || !lastName) {
      throw new BadRequestException('Nombre y apellido del paciente son obligatorios');
    }

    const ci = normalizeCi(dto.ci);
    const ciComplement = normalizeCiComplement(dto.ciComplement);
    if (!ci && ciComplement) {
      throw new BadRequestException('El complemento de CI requiere un número de CI');
    }

    if (ci) {
      const duplicate = await this.repository.findByCiAndComplement(ci, ciComplement);
      if (duplicate) {
        throw new ConflictException(
          'Ya existe un paciente registrado con el mismo CI y complemento',
        );
      }
    }

    let created: PatientAdminRecord;
    try {
      created = await this.repository.create({
        ci,
        ciComplement,
        firstName,
        lastName,
        birthDate: parseOptionalDate(dto.birthDate),
        sex: normalizeOptionalString(dto.sex),
        phone: normalizeOptionalString(dto.phone),
        email: normalizeEmail(dto.email),
        address: normalizeOptionalString(dto.address),
        guardianName: normalizeOptionalString(dto.guardianName),
        guardianPhone: normalizeOptionalString(dto.guardianPhone),
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Ya existe un paciente registrado con el mismo CI y complemento',
        );
      }
      throw error;
    }

    await this.audit.registrarEvento({
      action: 'PACIENTE_CREADO',
      module: 'pacientes',
      resourceType: 'PATIENT',
      resourceId: created.id,
      patientId: created.id,
      actor,
      context,
      metadata: {
        hasCi: Boolean(created.ci),
        hasGuardian: Boolean(created.guardianName),
      },
    });

    return toAdminDto(created);
  }

  async getById(
    actor: PatientActor,
    id: string,
    options?: { includeMedicalProfile?: boolean },
    context?: AuditRequestContext,
  ): Promise<PatientAdminDto | PatientClinicalDetailDto> {
    if (!isUUID(id)) {
      throw new BadRequestException('Identificador de paciente inválido');
    }

    const patient = await this.repository.findById(id);
    if (!patient) {
      throw new NotFoundException('Paciente no encontrado');
    }

    const adminDto = toAdminDto(patient);
    const canReadMedical = hasPermission(actor.role, Permission.PATIENTS_MEDICAL_READ);

    // RECEPCION y ADMIN reciben exclusivamente DTO administrativo (sin campo medicalProfile)
    if (!canReadMedical || options?.includeMedicalProfile === false) {
      return adminDto;
    }

    const latestProfile = await this.repository.findLatestMedicalProfile(patient.id);

    await this.audit.registrarAccesoClinico({
      action: 'PATIENT_MEDICAL_PROFILE_READ',
      module: 'pacientes',
      resourceType: 'PATIENT_MEDICAL_PROFILE',
      resourceId: latestProfile?.id,
      patientId: patient.id,
      actor,
      context,
      metadata: {
        source: 'patient_detail',
        hasProfile: Boolean(latestProfile),
        versionNumber: latestProfile?.versionNumber ?? null,
      },
    });

    return {
      ...adminDto,
      medicalProfile: latestProfile ? toMedicalProfileDto(latestProfile) : null,
    };
  }

  async update(
    actor: PatientActor,
    id: string,
    dto: UpdatePatientDto,
    context?: AuditRequestContext,
  ): Promise<PatientAdminDto> {
    if (!isUUID(id)) {
      throw new BadRequestException('Identificador de paciente inválido');
    }

    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException('Paciente no encontrado');
    }

    const updateData: UpdatePatientRecordInput = {};
    const updatedFields: string[] = [];

    if (dto.firstName !== undefined) {
      const firstName = dto.firstName.trim();
      if (!firstName) {
        throw new BadRequestException('El nombre del paciente no puede estar vacío');
      }
      updateData.firstName = firstName;
      updatedFields.push('firstName');
    }

    if (dto.lastName !== undefined) {
      const lastName = dto.lastName.trim();
      if (!lastName) {
        throw new BadRequestException('El apellido del paciente no puede estar vacío');
      }
      updateData.lastName = lastName;
      updatedFields.push('lastName');
    }

    const ciProvided = dto.ci !== undefined;
    const ciComplementProvided = dto.ciComplement !== undefined;
    if (ciProvided || ciComplementProvided) {
      const nextCi = ciProvided ? normalizeCi(dto.ci) : existing.ci;
      let nextCiComplement = ciComplementProvided
        ? normalizeCiComplement(dto.ciComplement)
        : existing.ciComplement;

      if (ciProvided && nextCi === null && !ciComplementProvided) {
        nextCiComplement = null;
      }

      if (!nextCi && nextCiComplement) {
        throw new BadRequestException('El complemento de CI requiere un número de CI');
      }

      const ciChanged =
        nextCi !== existing.ci || (nextCiComplement ?? null) !== (existing.ciComplement ?? null);

      if (nextCi && ciChanged) {
        const duplicate = await this.repository.findByCiAndComplement(
          nextCi,
          nextCiComplement,
          existing.id,
        );
        if (duplicate) {
          throw new ConflictException(
            'Ya existe un paciente registrado con el mismo CI y complemento',
          );
        }
      }

      if (ciProvided) {
        updateData.ci = nextCi;
        updatedFields.push('ci');
      }
      if (ciComplementProvided || (ciProvided && nextCi === null)) {
        updateData.ciComplement = nextCiComplement;
        updatedFields.push('ciComplement');
      }
    }

    if (dto.birthDate !== undefined) {
      updateData.birthDate = parseOptionalDate(dto.birthDate);
      updatedFields.push('birthDate');
    }
    if (dto.sex !== undefined) {
      updateData.sex = normalizeOptionalString(dto.sex);
      updatedFields.push('sex');
    }
    if (dto.phone !== undefined) {
      updateData.phone = normalizeOptionalString(dto.phone);
      updatedFields.push('phone');
    }
    if (dto.email !== undefined) {
      updateData.email = normalizeEmail(dto.email);
      updatedFields.push('email');
    }
    if (dto.address !== undefined) {
      updateData.address = normalizeOptionalString(dto.address);
      updatedFields.push('address');
    }
    if (dto.guardianName !== undefined) {
      updateData.guardianName = normalizeOptionalString(dto.guardianName);
      updatedFields.push('guardianName');
    }
    if (dto.guardianPhone !== undefined) {
      updateData.guardianPhone = normalizeOptionalString(dto.guardianPhone);
      updatedFields.push('guardianPhone');
    }
    if (dto.isActive !== undefined) {
      updateData.isActive = dto.isActive;
      updatedFields.push('isActive');
    }

    let updated: PatientAdminRecord;
    try {
      updated = await this.repository.update(existing.id, updateData);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Ya existe un paciente registrado con el mismo CI y complemento',
        );
      }
      throw error;
    }

    const isDeactivating = dto.isActive === false && existing.isActive;
    const action = isDeactivating ? 'PACIENTE_DESACTIVADO' : 'PACIENTE_ACTUALIZADO';

    await this.audit.registrarEvento({
      action,
      module: 'pacientes',
      resourceType: 'PATIENT',
      resourceId: updated.id,
      patientId: updated.id,
      actor,
      context,
      metadata: {
        updatedFields,
        previousActive: existing.isActive,
        newActive: updated.isActive,
      },
    });

    return toAdminDto(updated);
  }

  async getLatestMedicalProfile(
    actor: PatientActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<PatientMedicalProfileDto | null> {
    if (!hasPermission(actor.role, Permission.PATIENTS_MEDICAL_READ)) {
      throw new ForbiddenException('No tienes permiso para consultar perfiles médicos');
    }
    if (!isUUID(patientId)) {
      throw new BadRequestException('Identificador de paciente inválido');
    }

    const patient = await this.repository.findById(patientId);
    if (!patient) {
      throw new NotFoundException('Paciente no encontrado');
    }

    const latest = await this.repository.findLatestMedicalProfile(patient.id);

    await this.audit.registrarAccesoClinico({
      action: 'PATIENT_MEDICAL_PROFILE_READ',
      module: 'pacientes',
      resourceType: 'PATIENT_MEDICAL_PROFILE',
      resourceId: latest?.id,
      patientId: patient.id,
      actor,
      context,
      metadata: {
        hasProfile: Boolean(latest),
        versionNumber: latest?.versionNumber ?? null,
      },
    });

    return latest ? toMedicalProfileDto(latest) : null;
  }

  async getMedicalProfileHistory(
    actor: PatientActor,
    patientId: string,
    context?: AuditRequestContext,
  ): Promise<PatientMedicalProfileDto[]> {
    if (!hasPermission(actor.role, Permission.PATIENTS_MEDICAL_READ)) {
      throw new ForbiddenException('No tienes permiso para consultar el historial médico');
    }
    if (!isUUID(patientId)) {
      throw new BadRequestException('Identificador de paciente inválido');
    }

    const patient = await this.repository.findById(patientId);
    if (!patient) {
      throw new NotFoundException('Paciente no encontrado');
    }

    const history = await this.repository.findMedicalProfileHistory(patient.id);

    await this.audit.registrarAccesoClinico({
      action: 'PATIENT_MEDICAL_PROFILE_HISTORY_READ',
      module: 'pacientes',
      resourceType: 'PATIENT_MEDICAL_PROFILE',
      patientId: patient.id,
      actor,
      context,
      metadata: {
        versionsReturned: history.length,
      },
    });

    return history.map(toMedicalProfileDto);
  }

  async createMedicalProfileVersion(
    actor: PatientActor,
    patientId: string,
    dto: CreateMedicalProfileDto,
    context?: AuditRequestContext,
  ): Promise<PatientMedicalProfileDto> {
    if (!hasPermission(actor.role, Permission.PATIENTS_MEDICAL_WRITE)) {
      throw new ForbiddenException('No tienes permiso para registrar o corregir perfiles médicos');
    }
    if (!isUUID(patientId)) {
      throw new BadRequestException('Identificador de paciente inválido');
    }

    const patient = await this.repository.findById(patientId);
    if (!patient) {
      throw new NotFoundException('Paciente no encontrado');
    }
    if (!patient.isActive) {
      throw new ConflictException(
        'No se puede crear una nueva versión de perfil médico para un paciente inactivo',
      );
    }

    let created: MedicalProfileRecord;
    try {
      created = await this.repository.appendMedicalProfileVersion({
        patientId: patient.id,
        allergies: normalizeOptionalString(dto.allergies),
        chronicConditions: normalizeOptionalString(dto.chronicConditions),
        currentMedications: normalizeOptionalString(dto.currentMedications),
        bloodType: normalizeOptionalString(dto.bloodType)?.toUpperCase() ?? null,
        notes: normalizeOptionalString(dto.notes),
        changeReason: normalizeOptionalString(dto.changeReason),
        createdById: actor.id,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Conflicto de concurrencia al versionar el perfil médico; intente nuevamente',
        );
      }
      throw error;
    }

    await this.audit.registrarAccesoClinico({
      action: 'PATIENT_MEDICAL_PROFILE_CREATED',
      module: 'pacientes',
      resourceType: 'PATIENT_MEDICAL_PROFILE',
      resourceId: created.id,
      patientId: patient.id,
      actor,
      context,
      metadata: {
        versionNumber: created.versionNumber,
        previousVersionId: created.previousVersionId,
        hasChangeReason: Boolean(created.changeReason),
      },
    });

    return toMedicalProfileDto(created);
  }
}
