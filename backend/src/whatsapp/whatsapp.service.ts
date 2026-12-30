import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DateTime } from 'luxon';
import { Authorization, AutogestionService, Change, Existing } from '../modules/agenda/autogestion.service';
import { ContactoService } from '../modules/pacientes/contacto.service';
import { AuditoriaService } from '../modules/auditoria/auditoria.module';
import { StaffSession } from '../modules/auth-usuarios/auth.service';

interface Session {
  grant: Authorization;
  expires: number;
  digest?: Buffer;
  attempts: number;
  appointments: Existing[];
  pending?: { change: Change; key: string; expires: number };
}

const success = 'Operación realizada. Escribe CITAS para consultar tu agenda.';
type Receipt = { expires: number; awaitingDelivery: boolean };

const help = 'Solicita a recepción un código personal y escribe VERIFICAR seguido del código.';
const menu = 'Escribe CITAS, HORARIOS AAAA-MM-DD o AGENDAR AAAA-MM-DD HH:MM. Para salir escribe SALIR. Hora de Bolivia.';
const digest = (value: string) => createHash('sha256').update(value).digest();
const local = (date: Date) => DateTime.fromJSDate(date, { zone: 'America/La_Paz' }).toFormat('dd/MM/yyyy HH:mm');

@Injectable()
export class WhatsappService {
  private readonly sessions = new Map<string, Session>();
  private readonly processed = new Map<string, Receipt>();
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly contacts: ContactoService,
    private readonly agenda: AutogestionService,
    private readonly audit: AuditoriaService,
  ) {}

  private async serial<T>(phone: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(phone) ?? Promise.resolve();
    const result = previous.then(operation);
    const done = result.then(() => undefined, () => undefined);
    this.queues.set(phone, done);
    try {
      return await result;
    } finally {
      if (this.queues.get(phone) === done) this.queues.delete(phone);
    }
  }

  private purge() {
    const now = Date.now();
    for (const [key, receipt] of this.processed) if (receipt.expires <= now) this.processed.delete(key);
    for (const [phone, session] of this.sessions) if (session.expires <= now) this.sessions.delete(phone);
  }

  async issue(actor: StaffSession, body: Record<string, unknown>) {
    if (!actor || !['ADMIN', 'RECEPCION'].includes(actor.role)) throw new ForbiddenException();
    const { patientId, professionalId, resourceId, duration } = body ?? {};
    if (!isUUID(patientId) || !isUUID(professionalId) || !isUUID(resourceId) ||
        typeof duration !== 'number' || !Number.isInteger(duration) || duration < 5 || duration > 240) {
      throw new BadRequestException('Datos de autorización inválidos');
    }
    const grant: Authorization = {
      patientId: String(patientId), professionalId: String(professionalId), resourceId: String(resourceId),
      duration, staff: { id: actor.id, role: actor.role },
    };
    const phone = await this.contacts.uniquePhone(grant.patientId);
    if (!phone) throw new BadRequestException('Se requiere un paciente activo con teléfono exclusivo');
    await this.agenda.slots(grant, DateTime.now().setZone('America/La_Paz').toISODate()!);
    return this.serial(phone, async () => {
      this.purge();
      const code = randomInt(10000000, 100000000).toString();
      await this.audit.registrarEvento({
        action: 'WA_CODIGO_EMITIDO', module: 'whatsapp', resourceType: 'SESSION', actor, patientId: grant.patientId,
      });
      this.sessions.set(phone, {
        grant, digest: digest(code), attempts: 0, expires: Date.now() + 300000, appointments: [],
      });
      return { code, expiresIn: 300 };
    });
  }

  receive(phone: string, id: string, text: string, send: (body: string, confirmation: boolean) => Promise<void>) {
    return this.serial(phone, async () => {
      this.purge();
      const key = phone + ':' + id;
      const previous = this.processed.get(key);
      if (previous && !previous.awaitingDelivery) return;

      // Un reenvío pendiente solo recupera el acuse genérico. Nunca vuelve a ejecutar el comando.
      const receipt = previous ?? { expires: Date.now() + 600000, awaitingDelivery: false };
      this.processed.set(key, receipt);
      const answer = previous ? success : await this.respond(phone, text);
      receipt.awaitingDelivery = answer === success;
      await send(answer, receipt.awaitingDelivery);
      receipt.awaitingDelivery = false;
    });
  }

  private async respond(phone: string, text: string) {
    const session = this.sessions.get(phone);
    if (!session) return help;
    const { grant } = session;
    if (await this.contacts.uniquePhone(grant.patientId) !== phone || Date.now() >= session.expires) {
      this.sessions.delete(phone);
      await this.audit.registrarAutenticacion('WA_CONTACTO_RECHAZADO');
      return help;
    }
    const command = text.trim().toUpperCase().replace(/\s+/g, ' ');
    if (command === 'SALIR') {
      this.sessions.delete(phone);
      await this.audit.registrarAutenticacion('WA_SALIR');
      return 'Sesión cerrada.';
    }
    if (session.digest) {
      const code = /^VERIFICAR (\d{8})$/.exec(command)?.[1];
      if (!code) return help;
      if (!timingSafeEqual(session.digest, digest(code))) {
        if (++session.attempts >= 3) this.sessions.delete(phone);
        await this.audit.registrarAutenticacion('WA_VERIFICACION_RECHAZADA');
        return help;
      }
      await this.audit.registrarEvento({
        action: 'WA_VERIFICACION_CORRECTA', module: 'whatsapp', resourceType: 'SESSION', patientId: grant.patientId,
      });
      delete session.digest;
      session.expires = Date.now() + 600000;
      return 'Identidad verificada por 10 minutos. ' + menu;
    }
    try {
      return await this.command(session, command);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        return 'La operación ya no está disponible. Consulta CITAS u HORARIOS o contacta a recepción.';
      }
      throw error;
    }

  }

  private async command(session: Session, command: string) {
    const { grant, pending } = session;
    if (command.startsWith('CONFIRMAR')) {
      if (!pending || command !== 'CONFIRMAR ' + pending.key || Date.now() >= pending.expires) {
        return 'Confirmación inválida o vencida. ' + menu;
      }
      delete session.pending;
      session.appointments = [];
      await this.agenda.apply(grant, pending.change);
      await this.audit.registrarEvento({
        action: 'WA_' + pending.change.action.toUpperCase(), module: 'whatsapp', resourceType: 'APPOINTMENT',
        patientId: grant.patientId, metadata: { authorizedBy: grant.staff.id },
      });
      return success;
    }
    delete session.pending;
    if (command === 'CITAS') {
      session.appointments = await this.agenda.upcoming(grant.patientId);
      if (!session.appointments.length) return 'Sin citas próximas. ' + menu;
      return session.appointments.map((item, index) => (index + 1) + '. ' + local(item.startsAt))
        .concat('Escribe CANCELAR número o REPROGRAMAR número AAAA-MM-DD HH:MM. Para ver alternativas escribe HORARIOS AAAA-MM-DD número.').join('\n');
    }

    const hours = /^HORARIOS (\d{4}-\d{2}-\d{2})(?: (\d{1,2}))?$/.exec(command);
    if (hours) {
      const original = session.appointments[Number(hours[2]) - 1];
      if (hours[2] && !original) return 'Consulta CITAS y elige una de tus citas.';
      const slots = await this.agenda.slots(grant, hours[1], original);
      return slots.length ? 'Hora de Bolivia: ' + slots.map(slot => slot.startsAt.slice(11, 16)).join(', ') : 'Sin horarios disponibles.';
    }

    const cancel = /^CANCELAR (\d{1,2})$/.exec(command);
    const book = /^(AGENDAR|REPROGRAMAR (\d{1,2})) (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(command);
    if (!cancel && !book) return menu;
    const number = cancel?.[1] ?? book?.[2];
    const original = session.appointments[Number(number) - 1];
    if (number && !original) return 'Consulta CITAS y elige una de tus citas.';

    let change: Change;
    let summary: string;
    if (book) {
      const [, , , date, time] = book;
      const slots = await this.agenda.slots(grant, date, original);
      if (!slots.some(slot => slot.startsAt.slice(11, 16) === time)) return 'Horario no disponible.';
      change = original ? { action: 'reprogramar', original, date, time } : { action: 'agendar', date, time };
      summary = (original ? 'Mover la cita del ' + local(original.startsAt) + ' al ' : 'Agendar para el ') + date + ' ' + time;
    } else {
      change = { action: 'cancelar', original };
      summary = 'Cancelar la cita del ' + local(original.startsAt);
    }
    const key = randomBytes(5).toString('hex').toUpperCase();
    session.pending = { key, change, expires: Date.now() + 120000 };
    return summary + ' (Bolivia). Escribe CONFIRMAR ' + key + ' en 2 minutos o NO para descartar.';
  }
}
