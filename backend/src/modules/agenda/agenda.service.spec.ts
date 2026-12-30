import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, ResourceType } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuthService } from '../auth-usuarios/auth.service';
import { PacientesService } from '../pacientes/pacientes.module';
import { AgendaActor } from './agenda.contract';
import { AgendaRepository } from './agenda.repository';
import { AgendaService } from './agenda.service';

describe('AgendaService (Fase 5 — Recursos, Horarios y Citas)', () => {
  const adminActor: AgendaActor = {
    id: '11111111-1111-4111-8111-111111111111',
    role: 'ADMIN',
  };
  const recepcionActor: AgendaActor = {
    id: '22222222-2222-4222-8222-222222222222',
    role: 'RECEPCION',
  };
  const professionalId = '33333333-3333-4333-8333-333333333333';
  const resourceId = '44444444-4444-4444-8444-444444444444';
  const patientId = '55555555-5555-4555-8555-555555555555';
  const appointmentId = '66666666-6666-4666-8666-666666666666';
  const scheduleId = '77777777-7777-4777-8777-777777777777';

  function createDeps() {
    const repo = {
      listResources: jest.fn(),
      findResource: jest.fn(),
      findResourceByName: jest.fn(),
      createResource: jest.fn(),
      updateResource: jest.fn(),
      hasActiveResource: jest.fn().mockResolvedValue(true),
      listSchedules: jest.fn(),
      findSchedule: jest.fn(),
      createSchedule: jest.fn(),
      updateSchedule: jest.fn(),
      schedules: jest.fn(),
      find: jest.fn(),
      listAppointments: jest.fn(),
      busyIntervals: jest.fn(),
      overlaps: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    } as unknown as jest.Mocked<AgendaRepository>;

    const auth = {
      requireActiveProfessional: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuthService>;

    const patients = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<PacientesService>;

    const auditoria = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditoriaService>;

    const service = new AgendaService(repo, auth, patients, auditoria);
    return { repo, auth, patients, auditoria, service };
  }

  describe('Anti-solapamiento de citas (profesional y sillón/consultorio)', () => {
    const validBooking = {
      patientId,
      professionalId,
      resourceId,
      startsAt: '2040-01-12T10:00:00-04:00',
      endsAt: '2040-01-12T10:30:00-04:00',
      adminReason: 'Control odontológico ficticio',
    };

    it('rechaza con 409 Conflict cuando el profesional ya tiene una cita solapada', async () => {
      const { repo, service } = createDeps();
      repo.overlaps.mockResolvedValueOnce({ id: '99999999-9999-4999-8999-999999999999' });

      await expect(service.agendar(recepcionActor, validBooking)).rejects.toThrow(
        new ConflictException('El profesional ya tiene una cita en ese horario'),
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('rechaza con 409 Conflict cuando el sillón o consultorio ya está ocupado', async () => {
      const { repo, service } = createDeps();
      repo.overlaps
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: '88888888-8888-4888-8888-888888888888' });

      await expect(service.agendar(recepcionActor, validBooking)).rejects.toThrow(
        new ConflictException('El sillón o consultorio ya está ocupado'),
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('crea la cita y registra evento CITA_CREADA en auditoría', async () => {
      const { repo, auditoria, service } = createDeps();
      const created = {
        id: appointmentId,
        patientId,
        professionalId,
        resourceId,
        startsAt: new Date('2040-01-12T14:00:00.000Z'),
        endsAt: new Date('2040-01-12T14:30:00.000Z'),
        status: AppointmentStatus.PROGRAMADA,
        adminReason: 'Control odontológico ficticio',
        cancelReason: null,
      };
      repo.create.mockResolvedValue(created);

      const result = await service.agendar(recepcionActor, validBooking, {
        ipAddress: '127.0.0.1',
        userAgent: 'jest-ficticio',
      });

      expect(result).toEqual(created);
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CITA_CREADA',
          module: 'agenda',
          resourceType: 'APPOINTMENT',
          resourceId: appointmentId,
          patientId,
          actor: recepcionActor,
          metadata: expect.objectContaining({
            startsAt: '2040-01-12T14:00:00.000Z',
            endsAt: '2040-01-12T14:30:00.000Z',
          }),
        }),
      );
    });

    it('funciona sin romper si AuditoriaService no se inyecta en pruebas unitarias aisladas', async () => {
      const { repo, auth, patients } = createDeps();
      const serviceWithoutAudit = new AgendaService(repo, auth, patients);
      repo.create.mockResolvedValue({
        id: appointmentId,
        patientId,
        professionalId,
        resourceId,
        startsAt: new Date('2040-01-12T14:00:00.000Z'),
        endsAt: new Date('2040-01-12T14:30:00.000Z'),
        status: AppointmentStatus.PROGRAMADA,
        adminReason: null,
        cancelReason: null,
      });

      await expect(serviceWithoutAudit.agendar(recepcionActor, validBooking)).resolves.toMatchObject({
        id: appointmentId,
        status: AppointmentStatus.PROGRAMADA,
      });
    });
  });

  describe('Gestión de recursos (SILLON / CONSULTORIO)', () => {
    const sampleResource = {
      id: resourceId,
      name: 'Sillón Ficticio 1',
      type: ResourceType.SILLON,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    };

    it('lista recursos aplicando filtros de tipo y estado activo', async () => {
      const { repo, service } = createDeps();
      repo.listResources.mockResolvedValue([sampleResource]);

      const result = await service.listarRecursos(recepcionActor, {
        type: ResourceType.SILLON,
        isActive: true,
      });

      expect(result).toEqual([sampleResource]);
      expect(repo.listResources).toHaveBeenCalledWith({
        type: ResourceType.SILLON,
        isActive: true,
      });
    });

    it('crea recurso único y audita RECURSO_CREADO', async () => {
      const { repo, auditoria, service } = createDeps();
      repo.findResourceByName.mockResolvedValue(null);
      repo.createResource.mockResolvedValue(sampleResource);

      const created = await service.crearRecurso(adminActor, {
        name: '  Sillón Ficticio 1  ',
        type: ResourceType.SILLON,
      });

      expect(created).toEqual(sampleResource);
      expect(repo.findResourceByName).toHaveBeenCalledWith('Sillón Ficticio 1');
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'RECURSO_CREADO',
          module: 'agenda',
          resourceType: 'RESOURCE',
          resourceId,
        }),
      );
    });

    it('rechaza recurso con nombre duplicado con 409 Conflict', async () => {
      const { repo, service } = createDeps();
      repo.findResourceByName.mockResolvedValue(sampleResource);

      await expect(
        service.crearRecurso(adminActor, {
          name: 'Sillón Ficticio 1',
          type: ResourceType.SILLON,
        }),
      ).rejects.toThrow(ConflictException);
      expect(repo.createResource).not.toHaveBeenCalled();
    });

    it('actualiza y desactiva recurso registrando RECURSO_DESACTIVADO', async () => {
      const { repo, auditoria, service } = createDeps();
      repo.findResource.mockResolvedValue(sampleResource);
      repo.findResourceByName.mockResolvedValue(null);
      repo.updateResource.mockResolvedValue({
        ...sampleResource,
        name: 'Consultorio Ficticio Norte',
        type: ResourceType.CONSULTORIO,
        isActive: false,
      });

      const updated = await service.actualizarRecurso(adminActor, resourceId, {
        name: 'Consultorio Ficticio Norte',
        type: ResourceType.CONSULTORIO,
        isActive: false,
      });

      expect(updated.isActive).toBe(false);
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'RECURSO_DESACTIVADO',
          resourceType: 'RESOURCE',
          resourceId,
        }),
      );
    });

    it('rechaza actualizar recurso inexistente con 404 NotFound', async () => {
      const { repo, service } = createDeps();
      repo.findResource.mockResolvedValue(null);

      await expect(
        service.actualizarRecurso(adminActor, resourceId, { isActive: false }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Gestión de horarios base por profesional', () => {
    const sampleSchedule = {
      id: scheduleId,
      professionalId,
      dayOfWeek: 2,
      startTime: '08:30',
      endTime: '12:30',
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    };

    it('valida profesional activo vía AuthService, crea horario y audita HORARIO_CREADO', async () => {
      const { repo, auth, auditoria, service } = createDeps();
      repo.createSchedule.mockResolvedValue(sampleSchedule);

      const created = await service.crearHorario(adminActor, {
        professionalId,
        dayOfWeek: 2,
        startTime: '08:30',
        endTime: '12:30',
      });

      expect(auth.requireActiveProfessional).toHaveBeenCalledWith(professionalId);
      expect(created).toEqual(sampleSchedule);
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'HORARIO_CREADO',
          module: 'agenda',
          resourceType: 'PROFESSIONAL_SCHEDULE',
          resourceId: scheduleId,
        }),
      );
    });

    it('rechaza dayOfWeek fuera de 0..6, formato HH:MM inválido o startTime >= endTime', async () => {
      const { service } = createDeps();

      await expect(
        service.crearHorario(adminActor, {
          professionalId,
          dayOfWeek: 7,
          startTime: '08:00',
          endTime: '12:00',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.crearHorario(adminActor, {
          professionalId,
          dayOfWeek: 1,
          startTime: '25:00',
          endTime: '26:00',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.crearHorario(adminActor, {
          professionalId,
          dayOfWeek: 1,
          startTime: '14:00',
          endTime: '14:00',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.crearHorario(adminActor, {
          professionalId,
          dayOfWeek: 1,
          startTime: '15:00',
          endTime: '12:00',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('propaga 404 si el profesional no existe o está inactivo', async () => {
      const { auth, repo, service } = createDeps();
      auth.requireActiveProfessional.mockRejectedValue(
        new NotFoundException('Profesional activo no encontrado'),
      );

      await expect(
        service.crearHorario(adminActor, {
          professionalId,
          dayOfWeek: 3,
          startTime: '09:00',
          endTime: '13:00',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(repo.createSchedule).not.toHaveBeenCalled();
    });

    it('valida startTime < endTime al actualizar parcialmente un horario existente', async () => {
      const { repo, auditoria, service } = createDeps();
      repo.findSchedule.mockResolvedValue(sampleSchedule);

      await expect(
        service.actualizarHorario(adminActor, scheduleId, { startTime: '13:00' }),
      ).rejects.toThrow(BadRequestException);

      repo.updateSchedule.mockResolvedValue({ ...sampleSchedule, endTime: '13:30' });
      const updated = await service.actualizarHorario(adminActor, scheduleId, { endTime: '13:30' });
      expect(updated.endTime).toBe('13:30');
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'HORARIO_ACTUALIZADO', resourceId: scheduleId }),
      );
    });
  });

  describe('Listado de citas y transiciones de estado', () => {
    function makeAppointment(status: AppointmentStatus) {
      return {
        id: appointmentId,
        patientId,
        professionalId,
        resourceId,
        startsAt: new Date('2040-01-12T14:00:00.000Z'),
        endsAt: new Date('2040-01-12T14:30:00.000Z'),
        status,
        adminReason: 'Consulta general',
        cancelReason: null,
        createdById: recepcionActor.id,
        createdAt: new Date('2040-01-01T00:00:00.000Z'),
        updatedAt: new Date('2040-01-01T00:00:00.000Z'),
      };
    }

    it('lista citas con filtros y devuelve zona horaria America/La_Paz sin datos clínicos', async () => {
      const { repo, service } = createDeps();
      repo.listAppointments.mockResolvedValue([
        {
          id: appointmentId,
          patientId,
          professionalId,
          resourceId,
          startsAt: new Date('2040-01-12T14:00:00.000Z'),
          endsAt: new Date('2040-01-12T14:30:00.000Z'),
          status: AppointmentStatus.CONFIRMADA,
          adminReason: 'Control',
          cancelReason: null,
        },
      ]);

      const result = await service.listarCitas(recepcionActor, {
        from: '2040-01-12',
        to: '2040-01-13',
        professionalId,
        resourceId,
        patientId,
        status: AppointmentStatus.CONFIRMADA,
      });

      expect(result.timeZone).toBe('America/La_Paz');
      expect(result.total).toBe(1);
      expect(result.items[0]).not.toHaveProperty('diagnosisCode');
      expect(result.items[0]).not.toHaveProperty('clinicalNotes');
      expect(repo.listAppointments).toHaveBeenCalledWith(
        expect.objectContaining({
          professionalId,
          resourceId,
          patientId,
          status: AppointmentStatus.CONFIRMADA,
        }),
      );
    });

    it('rechaza rango de fechas invertido (from > to) en listarCitas', async () => {
      const { service } = createDeps();
      await expect(
        service.listarCitas(recepcionActor, { from: '2040-01-15', to: '2040-01-12' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('permite transiciones válidas PROGRAMADA -> CONFIRMADA -> EN_ATENCION -> ATENDIDA y audita', async () => {
      const { repo, auditoria, service } = createDeps();
      const pairs: [AppointmentStatus, AppointmentStatus][] = [
        [AppointmentStatus.PROGRAMADA, AppointmentStatus.CONFIRMADA],
        [AppointmentStatus.CONFIRMADA, AppointmentStatus.EN_ATENCION],
        [AppointmentStatus.EN_ATENCION, AppointmentStatus.ATENDIDA],
        [AppointmentStatus.PROGRAMADA, AppointmentStatus.NO_ASISTIO],
        [AppointmentStatus.CONFIRMADA, AppointmentStatus.NO_ASISTIO],
      ];

      for (const [current, next] of pairs) {
        const record = makeAppointment(current);
        repo.find.mockResolvedValueOnce(record);
        repo.update.mockResolvedValueOnce({
          id: appointmentId,
          patientId,
          professionalId,
          resourceId,
          startsAt: record.startsAt,
          endsAt: record.endsAt,
          status: next,
          adminReason: record.adminReason,
          cancelReason: null,
        });

        const updated = await service.actualizarEstado(recepcionActor, appointmentId, { status: next });
        expect(updated.status).toBe(next);
      }

      expect(auditoria.registrarEvento).toHaveBeenCalledTimes(pairs.length);
      expect(auditoria.registrarEvento).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'CITA_ESTADO_ACTUALIZADO',
          resourceId: appointmentId,
          patientId,
        }),
      );
    });

    it('impide revivir CANCELADA y bloquea saltos ilegales con 409 Conflict', async () => {
      const { repo, service } = createDeps();
      const illegalPairs: [AppointmentStatus, AppointmentStatus][] = [
        [AppointmentStatus.CANCELADA, AppointmentStatus.PROGRAMADA],
        [AppointmentStatus.CANCELADA, AppointmentStatus.CONFIRMADA],
        [AppointmentStatus.PROGRAMADA, AppointmentStatus.ATENDIDA],
        [AppointmentStatus.CONFIRMADA, AppointmentStatus.ATENDIDA],
        [AppointmentStatus.CONFIRMADA, AppointmentStatus.PROGRAMADA],
        [AppointmentStatus.EN_ATENCION, AppointmentStatus.NO_ASISTIO],
        [AppointmentStatus.ATENDIDA, AppointmentStatus.EN_ATENCION],
        [AppointmentStatus.NO_ASISTIO, AppointmentStatus.CONFIRMADA],
      ];

      for (const [current, next] of illegalPairs) {
        repo.find.mockResolvedValueOnce(makeAppointment(current));
        await expect(
          service.actualizarEstado(recepcionActor, appointmentId, { status: next }),
        ).rejects.toThrow(ConflictException);
      }
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('rechaza CANCELADA en actualizarEstado para exigir el endpoint de cancelación con motivo', async () => {
      const { service } = createDeps();
      await expect(
        service.actualizarEstado(recepcionActor, appointmentId, {
          status: AppointmentStatus.CANCELADA,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('registra auditoría en cancelar y reprogramar', async () => {
      const { repo, auditoria, service } = createDeps();
      const existing = makeAppointment(AppointmentStatus.PROGRAMADA);
      repo.find.mockResolvedValue(existing);
      repo.update
        .mockResolvedValueOnce({
          id: appointmentId,
          patientId,
          professionalId,
          resourceId,
          startsAt: existing.startsAt,
          endsAt: existing.endsAt,
          status: AppointmentStatus.CANCELADA,
          adminReason: existing.adminReason,
          cancelReason: 'Motivo ficticio',
        })
        .mockResolvedValueOnce({
          id: appointmentId,
          patientId,
          professionalId,
          resourceId,
          startsAt: new Date('2040-01-12T15:00:00.000Z'),
          endsAt: new Date('2040-01-12T15:30:00.000Z'),
          status: AppointmentStatus.PROGRAMADA,
          adminReason: existing.adminReason,
          cancelReason: null,
        });

      await service.cancelar(recepcionActor, appointmentId, { reason: 'Motivo ficticio' });
      await service.reprogramar(recepcionActor, appointmentId, {
        professionalId,
        resourceId,
        startsAt: '2040-01-12T11:00:00-04:00',
        endsAt: '2040-01-12T11:30:00-04:00',
      });

      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CITA_CANCELADA', resourceId: appointmentId, patientId }),
      );
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CITA_REPROGRAMADA', resourceId: appointmentId, patientId }),
      );
    });
  });
});
