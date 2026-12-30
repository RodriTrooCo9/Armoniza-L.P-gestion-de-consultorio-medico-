import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export const PATIENT_ADMIN_SELECT = {
  id: true,
  ci: true,
  ciComplement: true,
  firstName: true,
  lastName: true,
  birthDate: true,
  sex: true,
  phone: true,
  email: true,
  address: true,
  guardianName: true,
  guardianPhone: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PatientSelect;

export const MEDICAL_PROFILE_SELECT = {
  id: true,
  patientId: true,
  versionNumber: true,
  allergies: true,
  chronicConditions: true,
  currentMedications: true,
  bloodType: true,
  notes: true,
  changeReason: true,
  previousVersionId: true,
  createdById: true,
  createdAt: true,
} satisfies Prisma.PatientMedicalProfileSelect;

export type PatientAdminRecord = Prisma.PatientGetPayload<{ select: typeof PATIENT_ADMIN_SELECT }>;
export type MedicalProfileRecord = Prisma.PatientMedicalProfileGetPayload<{
  select: typeof MEDICAL_PROFILE_SELECT;
}>;

export interface FindPatientsFilter {
  q?: string;
  isActive?: boolean;
  limit: number;
  offset: number;
}

export interface CreatePatientRecordInput {
  ci: string | null;
  ciComplement: string | null;
  firstName: string;
  lastName: string;
  birthDate: Date | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
}

export interface UpdatePatientRecordInput {
  ci?: string | null;
  ciComplement?: string | null;
  firstName?: string;
  lastName?: string;
  birthDate?: Date | null;
  sex?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  guardianName?: string | null;
  guardianPhone?: string | null;
  isActive?: boolean;
}

export interface AppendMedicalProfileInput {
  patientId: string;
  allergies: string | null;
  chronicConditions: string | null;
  currentMedications: string | null;
  bloodType: string | null;
  notes: string | null;
  changeReason: string | null;
  createdById: string;
}

@Injectable()
export class PacientesRepository {
  constructor(private readonly db: PrismaService) {}

  isActive(id: string): Promise<{ id: string } | null> {
    return this.db.patient.findFirst({
      where: { id, isActive: true },
      select: { id: true },
    });
  }

  findById(id: string): Promise<PatientAdminRecord | null> {
    return this.db.patient.findUnique({
      where: { id },
      select: PATIENT_ADMIN_SELECT,
    });
  }

  async findMany(
    filter: FindPatientsFilter,
  ): Promise<{ items: PatientAdminRecord[]; total: number }> {
    const where: Prisma.PatientWhereInput = {};

    if (filter.isActive !== undefined) {
      where.isActive = filter.isActive;
    }

    const term = filter.q?.trim();
    if (term) {
      const tokens = term.split(/\s+/).filter(Boolean);
      if (tokens.length <= 1) {
        where.OR = [
          { firstName: { contains: term, mode: 'insensitive' } },
          { lastName: { contains: term, mode: 'insensitive' } },
          { ci: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term, mode: 'insensitive' } },
        ];
      } else {
        where.AND = tokens.map((token) => ({
          OR: [
            { firstName: { contains: token, mode: 'insensitive' } },
            { lastName: { contains: token, mode: 'insensitive' } },
            { ci: { contains: token, mode: 'insensitive' } },
            { phone: { contains: token, mode: 'insensitive' } },
          ],
        }));
      }
    }

    const [items, total] = await Promise.all([
      this.db.patient.findMany({
        where,
        select: PATIENT_ADMIN_SELECT,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { createdAt: 'desc' }],
        take: filter.limit,
        skip: filter.offset,
      }),
      this.db.patient.count({ where }),
    ]);

    return { items, total };
  }

  findByCiAndComplement(
    ci: string,
    ciComplement: string | null,
    excludeId?: string,
  ): Promise<{ id: string } | null> {
    const where: Prisma.PatientWhereInput = {
      ci,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      ...(ciComplement === null
        ? { OR: [{ ciComplement: null }, { ciComplement: '' }] }
        : { ciComplement }),
    };

    return this.db.patient.findFirst({
      where,
      select: { id: true },
    });
  }

  create(data: CreatePatientRecordInput): Promise<PatientAdminRecord> {
    return this.db.patient.create({
      data,
      select: PATIENT_ADMIN_SELECT,
    });
  }

  update(id: string, data: UpdatePatientRecordInput): Promise<PatientAdminRecord> {
    return this.db.patient.update({
      where: { id },
      data,
      select: PATIENT_ADMIN_SELECT,
    });
  }

  findLatestMedicalProfile(patientId: string): Promise<MedicalProfileRecord | null> {
    return this.db.patientMedicalProfile.findFirst({
      where: { patientId },
      orderBy: { versionNumber: 'desc' },
      select: MEDICAL_PROFILE_SELECT,
    });
  }

  findMedicalProfileHistory(patientId: string): Promise<MedicalProfileRecord[]> {
    return this.db.patientMedicalProfile.findMany({
      where: { patientId },
      orderBy: { versionNumber: 'desc' },
      select: MEDICAL_PROFILE_SELECT,
    });
  }

  /**
   * Append-only: inserta siempre una nueva fila en `patient_medical_profiles`
   * enlazada a la versión anterior. Prohibido UPDATE o DELETE.
   */
  appendMedicalProfileVersion(input: AppendMedicalProfileInput): Promise<MedicalProfileRecord> {
    return this.db.$transaction(async (tx) => {
      const latest = await tx.patientMedicalProfile.findFirst({
        where: { patientId: input.patientId },
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true },
      });

      return tx.patientMedicalProfile.create({
        data: {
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
        },
        select: MEDICAL_PROFILE_SELECT,
      });
    });
  }
}
