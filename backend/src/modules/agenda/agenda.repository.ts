import { ConflictException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { AppointmentStatus, Prisma, PrismaClient, ResourceType } from '@prisma/client';

export const appointmentSummary = {
  id: true,
  patientId: true,
  professionalId: true,
  resourceId: true,
  startsAt: true,
  endsAt: true,
  status: true,
  adminReason: true,
  cancelReason: true,
} satisfies Prisma.AppointmentSelect;

@Injectable()
export class AgendaPrisma extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Injectable()
export class AgendaRepository {
  constructor(private readonly db: AgendaPrisma) {}

  // ---------------------------------------------------------------------------
  // Recursos (sillones odontológicos y consultorios médicos)
  // ---------------------------------------------------------------------------

  listResources(filters?: { type?: ResourceType; isActive?: boolean }) {
    return this.db.resource.findMany({
      where: {
        ...(filters?.type !== undefined ? { type: filters.type } : {}),
        ...(filters?.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  findResource(id: string) {
    return this.db.resource.findUnique({ where: { id } });
  }

  findResourceByName(name: string) {
    return this.db.resource.findUnique({ where: { name } });
  }

  createResource(data: Prisma.ResourceCreateInput) {
    return this.writeResource(() => this.db.resource.create({ data }));
  }

  updateResource(id: string, data: Prisma.ResourceUpdateInput) {
    return this.writeResource(() => this.db.resource.update({ where: { id }, data }));
  }

  async hasActiveResource(id: string) {
    return (await this.db.resource.count({ where: { id, isActive: true } })) > 0;
  }

  // ---------------------------------------------------------------------------
  // Horarios base por profesional
  // ---------------------------------------------------------------------------

  listSchedules(filters?: { professionalId?: string; dayOfWeek?: number; isActive?: boolean }) {
    return this.db.professionalSchedule.findMany({
      where: {
        ...(filters?.professionalId !== undefined ? { professionalId: filters.professionalId } : {}),
        ...(filters?.dayOfWeek !== undefined ? { dayOfWeek: filters.dayOfWeek } : {}),
        ...(filters?.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      orderBy: [{ professionalId: 'asc' }, { dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
  }

  findSchedule(id: string) {
    return this.db.professionalSchedule.findUnique({ where: { id } });
  }

  createSchedule(data: Prisma.ProfessionalScheduleUncheckedCreateInput) {
    return this.db.professionalSchedule.create({ data });
  }

  updateSchedule(id: string, data: Prisma.ProfessionalScheduleUncheckedUpdateInput) {
    return this.db.professionalSchedule.update({ where: { id }, data });
  }

  schedules(professionalId: string, dayOfWeek: number) {
    return this.db.professionalSchedule.findMany({
      where: { professionalId, dayOfWeek, isActive: true },
      select: { startTime: true, endTime: true },
    });
  }

  // ---------------------------------------------------------------------------
  // Citas (sin datos clínicos; anti-solapamiento reforzado con PostgreSQL GiST)
  // ---------------------------------------------------------------------------

  find(id: string) {
    return this.db.appointment.findUnique({ where: { id } });
  }

  listAppointments(filters?: {
    from?: Date;
    to?: Date;
    professionalId?: string;
    resourceId?: string;
    patientId?: string;
    status?: AppointmentStatus;
  }) {
    const where: Prisma.AppointmentWhereInput = {
      ...(filters?.professionalId ? { professionalId: filters.professionalId } : {}),
      ...(filters?.resourceId ? { resourceId: filters.resourceId } : {}),
      ...(filters?.patientId ? { patientId: filters.patientId } : {}),
      ...(filters?.status ? { status: filters.status } : {}),
      ...(filters?.from || filters?.to
        ? {
            startsAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {}),
    };

    return this.db.appointment.findMany({
      where,
      select: appointmentSummary,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
  }

  busyIntervals(professionalId: string, resourceId: string, start: Date, end: Date) {
    return this.db.appointment.findMany({
      where: {
        OR: [{ professionalId }, { resourceId }],
        status: { not: AppointmentStatus.CANCELADA },
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
      select: { startsAt: true, endsAt: true },
      orderBy: { startsAt: 'asc' },
    });
  }

  overlaps(
    slot: Pick<Prisma.AppointmentUncheckedCreateInput, 'startsAt' | 'endsAt'>,
    assignment: { professionalId: string } | { resourceId: string },
    excludeId?: string,
  ) {
    return this.db.appointment.findFirst({
      where: {
        ...assignment,
        id: excludeId ? { not: excludeId } : undefined,
        status: { not: AppointmentStatus.CANCELADA },
        startsAt: { lt: slot.endsAt },
        endsAt: { gt: slot.startsAt },
      },
      select: { id: true },
    });
  }

  create(data: Prisma.AppointmentUncheckedCreateInput) {
    return this.write(() => this.db.appointment.create({ data, select: appointmentSummary }));
  }

  async update(id: string, previousUpdate: Date, data: Prisma.AppointmentUncheckedUpdateManyInput) {
    const [appointment] = await this.write(() => this.db.appointment.updateManyAndReturn({
      where: { id, updatedAt: previousUpdate },
      data: { ...data, updatedAt: new Date(Math.max(Date.now(), previousUpdate.getTime() + 1)) },
      select: appointmentSummary,
    }));
    if (!appointment) throw new ConflictException('La cita cambió. Vuelve a consultarla');
    return appointment;
  }

  private async writeResource<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Ya existe un sillón o consultorio con ese nombre');
      }
      throw error;
    }
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private async write<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof Error) {
        if (error.message.includes('ex_appointments_no_overlap_professional')) {
          throw new ConflictException('El profesional ya tiene una cita en ese horario');
        }
        if (error.message.includes('ex_appointments_no_overlap_resource')) {
          throw new ConflictException('El sillón o consultorio ya está ocupado');
        }
      }
      throw error;
    }
  }
}
