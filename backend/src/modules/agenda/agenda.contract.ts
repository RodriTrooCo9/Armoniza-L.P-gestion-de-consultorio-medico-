import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';

const roles = ['ADMIN', 'ODONTOLOGO', 'MEDICO', 'RECEPCION'] as const;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestampPattern = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const timeHhMmPattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export const CLINIC_TIMEZONE = 'America/La_Paz';

export interface AgendaActor {
  id: string;
  role: (typeof roles)[number];
}

export interface AgendaRequestContext {
  ipAddress?: string;
  userAgent?: string;
}

export function assertActor(actor: AgendaActor | undefined): asserts actor is AgendaActor {
  if (!actor || typeof actor.id !== 'string' || !uuidPattern.test(actor.id)) {
    throw new UnauthorizedException('Se requiere una sesión autenticada');
  }
  if (!roles.includes(actor.role)) {
    throw new ForbiddenException('Rol sin permiso para gestionar citas');
  }
}

export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new BadRequestException(`${field} debe ser un UUID`);
  }
  return value.toLowerCase();
}

export function parseTimeHhMm(value: unknown, field: string): string {
  if (typeof value !== 'string' || !timeHhMmPattern.test(value)) {
    throw new BadRequestException(`${field} debe tener formato HH:MM (00:00 a 23:59)`);
  }
  return value;
}

export function parseDayOfWeek(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 6) {
    throw new BadRequestException('dayOfWeek debe ser un entero entre 0 (Domingo) y 6 (Sábado)');
  }
  return value;
}

function instant(value: unknown, field: string): Date {
  const match = typeof value === 'string' ? timestampPattern.exec(value) : null;
  if (!match) throw new BadRequestException(`${field} debe incluir fecha, hora y zona horaria`);

  const calendarDay = new Date(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== match[1]) {
    throw new BadRequestException(`${field} no es una fecha válida`);
  }
  return new Date(value as string);
}

export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Se requiere un objeto JSON');
  }
  return value as Record<string, unknown>;
}

export function parseSlot(body: Record<string, unknown>) {
  const startsAt = instant(body.startsAt, 'startsAt');
  const endsAt = instant(body.endsAt, 'endsAt');
  if (endsAt <= startsAt) throw new BadRequestException('La hora final debe ser posterior al inicio');

  return {
    startsAt,
    endsAt,
    professionalId: uuid(body.professionalId, 'professionalId'),
    resourceId: uuid(body.resourceId, 'resourceId'),
  };
}
