import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AppointmentStatus, ResourceType } from '@prisma/client';
import { DateTime } from 'luxon';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuthService } from '../auth-usuarios/auth.service';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  AgendaActor,
  AgendaRequestContext,
  assertActor,
  CLINIC_TIMEZONE,
  objectBody,
  parseDayOfWeek,
  parseSlot,
  parseTimeHhMm,
  uuid,
} from './agenda.contract';
import { AgendaRepository } from './agenda.repository';
import {
  CreateResourceDto,
  CreateScheduleDto,
  QueryAppointmentsDto,
  QueryResourcesDto,
  QuerySchedulesDto,
  UpdateAppointmentStatusDto,
  UpdateResourceDto,
  UpdateScheduleDto,
} from './dto/agenda.dto';

const ALLOWED_STATUS_TRANSITIONS: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>> =
  Object.freeze({
    [AppointmentStatus.PROGRAMADA]: Object.freeze([
      AppointmentStatus.CONFIRMADA,
      AppointmentStatus.EN_ATENCION,
      AppointmentStatus.NO_ASISTIO,
    ]),
    [AppointmentStatus.CONFIRMADA]: Object.freeze([
      AppointmentStatus.EN_ATENCION,
      AppointmentStatus.NO_ASISTIO,
    ]),
    [AppointmentStatus.EN_ATENCION]: Object.freeze([AppointmentStatus.ATENDIDA]),
    [AppointmentStatus.ATENDIDA]: Object.freeze([]),
    [AppointmentStatus.NO_ASISTIO]: Object.freeze([]),
    [AppointmentStatus.CANCELADA]: Object.freeze([]),
  });

@Injectable()
export class AgendaService {
  constructor(
    private readonly repository: AgendaRepository,
    private readonly auth: AuthService,
    private readonly patients: PacientesService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ---------------------------------------------------------------------------
  // Gestión de recursos (sillones odontológicos y consultorios médicos)
  // ---------------------------------------------------------------------------

  listarRecursos(actor: AgendaActor | undefined, query?: QueryResourcesDto) {
    assertActor(actor);
    const type = query?.type;
    if (type !== undefined && !Object.values(ResourceType).includes(type)) {
      throw new BadRequestException('type debe ser SILLON o CONSULTORIO');
    }
    return this.repository.listResources({
      type,
      isActive: query?.isActive,
    });
  }

  async crearRecurso(
    actor: AgendaActor | undefined,
    dto: CreateResourceDto,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const name = this.parseResourceName(dto.name);
    if (!Object.values(ResourceType).includes(dto.type)) {
      throw new BadRequestException('type debe ser SILLON o CONSULTORIO');
    }

    const existing = await this.repository.findResourceByName(name);
    if (existing) {
      throw new ConflictException('Ya existe un sillón o consultorio con ese nombre');
    }

    const created = await this.repository.createResource({
      name,
      type: dto.type,
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });

    await this.recordAudit({
      action: 'RECURSO_CREADO',
      resourceType: 'RESOURCE',
      resourceId: created.id,
      actor,
      context,
      metadata: {
        name: created.name,
        type: created.type,
        isActive: created.isActive,
      },
    });

    return created;
  }

  async actualizarRecurso(
    actor: AgendaActor | undefined,
    id: string,
    dto: UpdateResourceDto,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const resourceId = uuid(id, 'id');
    const existing = await this.repository.findResource(resourceId);
    if (!existing) {
      throw new NotFoundException('Sillón o consultorio no encontrado');
    }

    let nextName: string | undefined;
    if (dto.name !== undefined) {
      nextName = this.parseResourceName(dto.name);
      if (nextName !== existing.name) {
        const duplicate = await this.repository.findResourceByName(nextName);
        if (duplicate && duplicate.id !== existing.id) {
          throw new ConflictException('Ya existe un sillón o consultorio con ese nombre');
        }
      }
    }

    if (dto.type !== undefined && !Object.values(ResourceType).includes(dto.type)) {
      throw new BadRequestException('type debe ser SILLON o CONSULTORIO');
    }

    const updated = await this.repository.updateResource(existing.id, {
      ...(nextName !== undefined ? { name: nextName } : {}),
      ...(dto.type !== undefined ? { type: dto.type } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });

    const isDeactivating = dto.isActive === false && existing.isActive;
    await this.recordAudit({
      action: isDeactivating ? 'RECURSO_DESACTIVADO' : 'RECURSO_ACTUALIZADO',
      resourceType: 'RESOURCE',
      resourceId: updated.id,
      actor,
      context,
      metadata: {
        name: updated.name,
        type: updated.type,
        previousActive: existing.isActive,
        isActive: updated.isActive,
      },
    });

    return updated;
  }

  // ---------------------------------------------------------------------------
  // Gestión de horarios base por profesional
  // ---------------------------------------------------------------------------

  listarHorarios(actor: AgendaActor | undefined, query?: QuerySchedulesDto) {
    assertActor(actor);
    const professionalId =
      query?.professionalId !== undefined
        ? uuid(query.professionalId, 'professionalId')
        : undefined;
    const dayOfWeek =
      query?.dayOfWeek !== undefined ? parseDayOfWeek(query.dayOfWeek) : undefined;

    return this.repository.listSchedules({
      professionalId,
      dayOfWeek,
      isActive: query?.isActive,
    });
  }

  async crearHorario(
    actor: AgendaActor | undefined,
    dto: CreateScheduleDto,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const professionalId = uuid(dto.professionalId, 'professionalId');
    const dayOfWeek = parseDayOfWeek(dto.dayOfWeek);
    const startTime = parseTimeHhMm(dto.startTime, 'startTime');
    const endTime = parseTimeHhMm(dto.endTime, 'endTime');
    this.assertValidTimeRange(startTime, endTime);

    await this.auth.requireActiveProfessional(professionalId);

    const created = await this.repository.createSchedule({
      professionalId,
      dayOfWeek,
      startTime,
      endTime,
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });

    await this.recordAudit({
      action: 'HORARIO_CREADO',
      resourceType: 'PROFESSIONAL_SCHEDULE',
      resourceId: created.id,
      actor,
      context,
      metadata: {
        professionalId: created.professionalId,
        dayOfWeek: created.dayOfWeek,
        startTime: created.startTime,
        endTime: created.endTime,
        isActive: created.isActive,
      },
    });

    return created;
  }

  async actualizarHorario(
    actor: AgendaActor | undefined,
    id: string,
    dto: UpdateScheduleDto,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const scheduleId = uuid(id, 'id');
    const existing = await this.repository.findSchedule(scheduleId);
    if (!existing) {
      throw new NotFoundException('Horario de profesional no encontrado');
    }

    const dayOfWeek =
      dto.dayOfWeek !== undefined ? parseDayOfWeek(dto.dayOfWeek) : existing.dayOfWeek;
    const startTime =
      dto.startTime !== undefined
        ? parseTimeHhMm(dto.startTime, 'startTime')
        : existing.startTime;
    const endTime =
      dto.endTime !== undefined ? parseTimeHhMm(dto.endTime, 'endTime') : existing.endTime;
    this.assertValidTimeRange(startTime, endTime);

    const updated = await this.repository.updateSchedule(existing.id, {
      ...(dto.dayOfWeek !== undefined ? { dayOfWeek } : {}),
      ...(dto.startTime !== undefined ? { startTime } : {}),
      ...(dto.endTime !== undefined ? { endTime } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });

    const isDeactivating = dto.isActive === false && existing.isActive;
    await this.recordAudit({
      action: isDeactivating ? 'HORARIO_DESACTIVADO' : 'HORARIO_ACTUALIZADO',
      resourceType: 'PROFESSIONAL_SCHEDULE',
      resourceId: updated.id,
      actor,
      context,
      metadata: {
        professionalId: updated.professionalId,
        dayOfWeek: updated.dayOfWeek,
        startTime: updated.startTime,
        endTime: updated.endTime,
        isActive: updated.isActive,
      },
    });

    return updated;
  }

  // ---------------------------------------------------------------------------
  // Gestión y consulta de citas (sin exposición de datos clínicos)
  // ---------------------------------------------------------------------------

  async listarCitas(actor: AgendaActor | undefined, query?: QueryAppointmentsDto) {
    assertActor(actor);

    const from = query?.from ? this.parseBoundaryDate(query.from, 'from', 'start') : undefined;
    const to = query?.to ? this.parseBoundaryDate(query.to, 'to', 'end') : undefined;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('La fecha inicial (from) no puede ser mayor que la final (to)');
    }

    const professionalId =
      query?.professionalId !== undefined
        ? uuid(query.professionalId, 'professionalId')
        : undefined;
    const resourceId =
      query?.resourceId !== undefined ? uuid(query.resourceId, 'resourceId') : undefined;
    const patientId =
      query?.patientId !== undefined ? uuid(query.patientId, 'patientId') : undefined;

    if (query?.status !== undefined && !Object.values(AppointmentStatus).includes(query.status)) {
      throw new BadRequestException('Estado de cita inválido');
    }

    const items = await this.repository.listAppointments({
      from,
      to,
      professionalId,
      resourceId,
      patientId,
      status: query?.status,
    });

    return {
      timeZone: CLINIC_TIMEZONE,
      total: items.length,
      items,
    };
  }

  async agendar(
    actor: AgendaActor | undefined,
    input: unknown,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const body = objectBody(input);
    const patientId = uuid(body.patientId, 'patientId');
    const slot = parseSlot(body);

    let adminReason: string | undefined;
    if (body.adminReason !== undefined && body.adminReason !== null) {
      if (typeof body.adminReason !== 'string' || body.adminReason.trim().length > 250) {
        throw new BadRequestException('adminReason debe tener como máximo 250 caracteres');
      }
      adminReason = body.adminReason.trim() || undefined;
    }

    await this.patients.requireActive(patientId);
    await this.auth.requireActiveProfessional(slot.professionalId);
    await this.assertAvailable(slot);

    const created = await this.repository.create({
      ...slot,
      patientId,
      ...(adminReason !== undefined ? { adminReason } : {}),
      createdById: actor.id,
    });

    await this.recordAudit({
      action: 'CITA_CREADA',
      resourceType: 'APPOINTMENT',
      resourceId: created.id,
      patientId: created.patientId,
      actor,
      context,
      metadata: {
        professionalId: created.professionalId,
        resourceId: created.resourceId,
        startsAt: created.startsAt.toISOString(),
        endsAt: created.endsAt.toISOString(),
        status: created.status,
      },
    });

    return created;
  }

  async actualizarEstado(
    actor: AgendaActor | undefined,
    id: string,
    dto: UpdateAppointmentStatusDto,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const appointmentId = uuid(id, 'id');
    const nextStatus = dto?.status;

    if (!nextStatus || !Object.values(AppointmentStatus).includes(nextStatus)) {
      throw new BadRequestException('Estado de cita inválido');
    }
    if (nextStatus === AppointmentStatus.CANCELADA) {
      throw new BadRequestException(
        'Para cancelar una cita usa el endpoint de cancelación indicando el motivo',
      );
    }

    const appointment = await this.repository.find(appointmentId);
    if (!appointment) {
      throw new NotFoundException('Cita no encontrada');
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[appointment.status] ?? [];
    if (!allowedNext.includes(nextStatus)) {
      throw new ConflictException(
        `Transición de estado no permitida: ${appointment.status} → ${nextStatus}`,
      );
    }

    const updated = await this.repository.update(appointment.id, appointment.updatedAt, {
      status: nextStatus,
    });

    await this.recordAudit({
      action: 'CITA_ESTADO_ACTUALIZADO',
      resourceType: 'APPOINTMENT',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        previousStatus: appointment.status,
        status: updated.status,
      },
    });

    return updated;
  }

  async cancelar(
    actor: AgendaActor | undefined,
    id: string,
    input: unknown,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const { reason } = objectBody(input);
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300) {
      throw new BadRequestException('Indica un motivo de cancelación de hasta 300 caracteres');
    }
    const appointment = await this.findEditable(id);
    const updated = await this.repository.update(appointment.id, appointment.updatedAt, {
      status: AppointmentStatus.CANCELADA,
      cancelReason: reason.trim(),
    });

    await this.recordAudit({
      action: 'CITA_CANCELADA',
      resourceType: 'APPOINTMENT',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        previousStatus: appointment.status,
        status: updated.status,
        cancelReason: reason.trim(),
      },
    });

    return updated;
  }

  async reprogramar(
    actor: AgendaActor | undefined,
    id: string,
    input: unknown,
    context?: AgendaRequestContext,
  ) {
    assertActor(actor);
    const slot = parseSlot(objectBody(input));
    const appointment = await this.findEditable(id);
    await this.patients.requireActive(appointment.patientId);
    await this.auth.requireActiveProfessional(slot.professionalId);
    await this.assertAvailable(slot, appointment.id);
    const updated = await this.repository.update(appointment.id, appointment.updatedAt, slot);

    await this.recordAudit({
      action: 'CITA_REPROGRAMADA',
      resourceType: 'APPOINTMENT',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        previousStartsAt: appointment.startsAt.toISOString(),
        previousEndsAt: appointment.endsAt.toISOString(),
        startsAt: updated.startsAt.toISOString(),
        endsAt: updated.endsAt.toISOString(),
        professionalId: updated.professionalId,
        resourceId: updated.resourceId,
      },
    });

    return updated;
  }

  async buscarDisponibilidad(actor: AgendaActor | undefined, query: unknown) {
    assertActor(actor);
    const body = objectBody(query);
    const professionalId = uuid(body.professionalId, 'professionalId');
    const resourceId = uuid(body.resourceId, 'resourceId');
    const duration = typeof body.duration === 'string' && /^\d{1,3}$/.test(body.duration)
      ? Number(body.duration)
      : body.duration;
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 5 || duration > 240) {
      throw new BadRequestException('duration debe indicar entre 5 y 240 minutos');
    }

    const zone = CLINIC_TIMEZONE;
    const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? DateTime.fromISO(body.date, { zone })
      : null;
    if (!date?.isValid) throw new BadRequestException('date debe ser una fecha válida con formato AAAA-MM-DD');

    await this.auth.requireActiveProfessional(professionalId);
    if (!await this.repository.hasActiveResource(resourceId)) {
      throw new NotFoundException('Sillón o consultorio activo no encontrado');
    }

    const [schedules, busy] = await Promise.all([
      this.repository.schedules(professionalId, date.weekday % 7),
      this.repository.busyIntervals(professionalId, resourceId, date.toJSDate(), date.plus({ days: 1 }).toJSDate()),
    ]);
    const now = Date.now();
    const durationMs = duration * 60_000;
    const slots = new Map<number, { startsAt: string; endsAt: string }>();

    for (const schedule of schedules) {
      const start = DateTime.fromISO(`${body.date}T${schedule.startTime}`, { zone });
      const end = DateTime.fromISO(`${body.date}T${schedule.endTime}`, { zone });
      if (!start.isValid || !end.isValid || schedule.startTime === '24:00') continue;

      for (let cursor = start; cursor.toMillis() + durationMs <= end.toMillis(); cursor = cursor.plus({ minutes: 15 })) {
        const finish = cursor.plus({ minutes: duration });
        if (cursor.toMillis() < now ||
            busy.some(item => item.startsAt.getTime() < finish.toMillis() && item.endsAt.getTime() > cursor.toMillis())) {
          continue;
        }
        slots.set(cursor.toMillis(), { startsAt: cursor.toISO()!, endsAt: finish.toISO()! });
      }
    }

    return {
      date: body.date,
      timeZone: zone,
      professionalId,
      resourceId,
      slots: [...slots.values()].sort((left, right) => left.startsAt.localeCompare(right.startsAt)),
    };
  }

  private parseResourceName(value: unknown): string {
    if (typeof value !== 'string') {
      throw new BadRequestException('name es obligatorio');
    }
    const trimmed = value.trim();
    if (trimmed.length < 2 || trimmed.length > 120) {
      throw new BadRequestException('name debe tener entre 2 y 120 caracteres');
    }
    return trimmed;
  }

  private assertValidTimeRange(startTime: string, endTime: string) {
    if (startTime >= endTime) {
      throw new BadRequestException('La hora final (endTime) debe ser posterior a la hora inicial (startTime)');
    }
  }

  private parseBoundaryDate(value: string, field: string, edge: 'start' | 'end'): Date {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const parsed = DateTime.fromISO(value, { zone: CLINIC_TIMEZONE });
      if (!parsed.isValid) {
        throw new BadRequestException(`${field} no es una fecha válida`);
      }
      return (edge === 'start' ? parsed.startOf('day') : parsed.endOf('day')).toJSDate();
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) {
      throw new BadRequestException(`${field} no es una fecha válida`);
    }
    return date;
  }

  private async findEditable(id: string) {
    const appointment = await this.repository.find(uuid(id, 'id'));
    if (!appointment) throw new NotFoundException('Cita no encontrada');

    const { status } = appointment;
    if (status !== AppointmentStatus.PROGRAMADA && status !== AppointmentStatus.CONFIRMADA) {
      throw new ConflictException('Solo se pueden modificar citas programadas o confirmadas');
    }
    return appointment;
  }

  private async assertAvailable(slot: ReturnType<typeof parseSlot>, excludeId?: string) {
    if (!await this.repository.hasActiveResource(slot.resourceId)) {
      throw new NotFoundException('Sillón o consultorio activo no encontrado');
    }
    if (await this.repository.overlaps(slot, { professionalId: slot.professionalId }, excludeId)) {
      throw new ConflictException('El profesional ya tiene una cita en ese horario');
    }
    if (await this.repository.overlaps(slot, { resourceId: slot.resourceId }, excludeId)) {
      throw new ConflictException('El sillón o consultorio ya está ocupado');
    }
  }

  private async recordAudit(input: {
    action: string;
    resourceType: string;
    resourceId: string;
    patientId?: string;
    actor: AgendaActor;
    context?: AgendaRequestContext;
    metadata?: Record<string, unknown>;
  }) {
    if (!this.auditoria) return;
    await this.auditoria.registrarEvento({
      action: input.action,
      module: 'agenda',
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      patientId: input.patientId,
      actor: input.actor,
      context: input.context,
      metadata: input.metadata,
    });
  }
}
