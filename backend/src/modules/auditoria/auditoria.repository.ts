import { Injectable } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export interface AuditLogQueryFilters {
  patientId?: string;
  actorUserId?: string;
  module?: string;
  action?: string;
  from?: Date;
  to?: Date;
  limit: number;
  offset: number;
}

/**
 * Repositorio estrictamente append-only para audit_logs.
 * Prohibido exponer operaciones de update o delete.
 */
@Injectable()
export class AuditoriaRepository {
  constructor(private readonly db: PrismaService) {}

  async append(data: Prisma.AuditLogCreateInput): Promise<void> {
    await this.db.auditLog.create({ data });
  }

  async findMany(filters: AuditLogQueryFilters): Promise<{ items: AuditLog[]; total: number }> {
    const where: Prisma.AuditLogWhereInput = {
      ...(filters.patientId ? { patientId: filters.patientId } : {}),
      ...(filters.actorUserId ? { actorUserId: filters.actorUserId } : {}),
      ...(filters.module ? { module: filters.module } : {}),
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.from || filters.to
        ? {
            createdAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.db.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit,
        skip: filters.offset,
      }),
      this.db.auditLog.count({ where }),
    ]);

    return { items, total };
  }
}
