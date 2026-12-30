import { ConflictException, Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AgendaModule } from './agenda.module';
import { AgendaService } from './agenda.service';
import { AgendaActor } from './agenda.contract';

export interface Authorization {
  patientId: string;
  staff: AgendaActor;
  professionalId: string;
  resourceId: string;
  duration: number;
}

export interface Existing {
  id: string;
  updatedAt: Date;
  startsAt: Date;
  endsAt: Date;
  professionalId: string;
  resourceId: string;
}

export type Change =
  | { action: 'cancelar'; original: Existing }
  | { action: 'agendar'; date: string; time: string }
  | { action: 'reprogramar'; original: Existing; date: string; time: string };

@Injectable()
class OwnAppointmentsRepository {
  constructor(private readonly db: PrismaService) {}

  upcoming(patientId: string) {
    return this.db.appointment.findMany({
      where: { patientId, startsAt: { gt: new Date() }, status: { in: ['PROGRAMADA', 'CONFIRMADA'] } },
      select: { id: true, startsAt: true, endsAt: true, updatedAt: true, professionalId: true, resourceId: true },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 20,
    });
  }

  async change(patientId: string, original: Existing, slot?: { startsAt: string; endsAt: string }) {
    try {
      const result = await this.db.appointment.updateMany({
        where: {
          id: original.id, patientId, updatedAt: original.updatedAt,
          startsAt: { gt: new Date() }, status: { in: ['PROGRAMADA', 'CONFIRMADA'] },
        },
        data: {
          ...(slot ?? { status: 'CANCELADA', cancelReason: 'Solicitud del paciente por WhatsApp' }),
          updatedAt: new Date(Math.max(Date.now(), original.updatedAt.getTime() + 1)),
        },
      });
      if (!result.count) throw new ConflictException();
    } catch (error) {
      if (error instanceof Error && error.message.includes('ex_appointments_no_overlap_')) {
        throw new ConflictException();
      }
      throw error;
    }
  }
}

@Injectable()
export class AutogestionService {
  constructor(private readonly agenda: AgendaService, private readonly own: OwnAppointmentsRepository) {}

  upcoming(patientId: string) {
    return this.own.upcoming(patientId);
  }

  async slots(grant: Authorization, date: string, original?: Existing) {
    const { professionalId, resourceId } = original ?? grant;
    const duration = original ? (original.endsAt.getTime() - original.startsAt.getTime()) / 60000 : grant.duration;
    const result = await this.agenda.buscarDisponibilidad(grant.staff, { professionalId, resourceId, duration, date });
    return result.slots;
  }

  async apply(grant: Authorization, change: Change) {
    const { patientId, professionalId, resourceId, staff } = grant;
    if (change.action === 'cancelar') return this.own.change(patientId, change.original);

    const original = change.action === 'reprogramar' ? change.original : undefined;
    const available = await this.slots(grant, change.date, original);
    const selected = available.find(slot => slot.startsAt.slice(11, 16) === change.time);
    if (!selected) throw new ConflictException();
    if (original) return this.own.change(patientId, original, selected);
    await this.agenda.agendar(staff, { patientId, professionalId, resourceId, ...selected });
  }
}

@Module({
  imports: [AgendaModule],
  providers: [OwnAppointmentsRepository, AutogestionService],
  exports: [AutogestionService],
})
export class AutogestionModule {}
