import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { AuditoriaRepository } from './auditoria.repository';
import { QueryAuditDto } from './dto/query-audit.dto';

export interface AuditActor {
  id: string;
  role: string;
}

export interface AuditRequestContext {
  ipAddress?: string;
  userAgent?: string;
}

export interface AuditEventInput {
  action: string;
  module: string;
  resourceType: string;
  resourceId?: string;
  patientId?: string;
  actor?: AuditActor;
  context?: AuditRequestContext;
  metadata?: Record<string, unknown>;
}

export interface ClinicalAuditInput {
  action: string;
  module: 'pacientes' | 'historia-clinica' | 'odontologia' | 'consultas';
  resourceType: string;
  resourceId?: string;
  patientId: string;
  actor: AuditActor;
  context?: AuditRequestContext;
  metadata?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN = /(password|secret|token|authorization|hash|cookie|credential)/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = '[REDACTED]';
      } else {
        clean[key] = sanitizeValue(val, depth + 1);
      }
    }
    return clean;
  }
  return value;
}

@Injectable()
export class AuditoriaService {
  constructor(private readonly repository: AuditoriaRepository) {}

  registrarAutenticacion(
    action: string,
    actor?: AuditActor,
    context?: AuditRequestContext,
  ): Promise<void> {
    return this.registrarEvento({
      action,
      module: 'auth-usuarios',
      resourceType: 'SESSION',
      actor,
      context,
    });
  }

  registrarEvento(input: AuditEventInput): Promise<void> {
    const metadataJson = input.metadata
      ? (sanitizeValue(input.metadata) as Prisma.InputJsonValue)
      : undefined;

    return this.repository.append({
      action: input.action.slice(0, 80),
      module: input.module.slice(0, 50),
      resourceType: input.resourceType.slice(0, 80),
      resourceId: input.resourceId,
      patientId: input.patientId,
      actorUserId: input.actor?.id,
      actorRole: input.actor?.role,
      ipAddress: input.context?.ipAddress?.slice(0, 64),
      userAgent: input.context?.userAgent?.slice(0, 512),
      metadataJson,
    });
  }

  registrarAccesoClinico(input: ClinicalAuditInput): Promise<void> {
    return this.registrarEvento(input);
  }

  async consultar(query: QueryAuditDto): Promise<{
    items: AuditLog[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;

    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('La fecha inicial (from) no puede ser mayor que la final (to)');
    }

    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);

    const { items, total } = await this.repository.findMany({
      patientId: query.patientId,
      actorUserId: query.actorUserId,
      module: query.module?.trim(),
      action: query.action?.trim(),
      from,
      to,
      limit,
      offset,
    });

    return { items, total, limit, offset };
  }
}
