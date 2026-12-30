import {
  Body, Controller, ForbiddenException, Get, Header, HttpCode, Injectable, Module,
  Post, Query, RawBodyRequest, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Request } from 'express';
import { AutogestionModule } from '../modules/agenda/autogestion.service';
import { AuditoriaModule } from '../modules/auditoria/auditoria.module';
import { StaffSession } from '../modules/auth-usuarios/auth.service';
import { ContactoModule } from '../modules/pacientes/contacto.service';
import { PublicRoute } from '../platform/http/public-route';
import { WhatsappService } from './whatsapp.service';

function setting(key: string) {
  const value = process.env[key];
  if (!value) throw new ServiceUnavailableException('WhatsApp pendiente de configuración');
  return value;
}

class PermanentDeliveryError extends ServiceUnavailableException {}

@Injectable()
export class WhatsAppCloud {
  async send(to: string, body: string) {
    const version = setting('WA_GRAPH_VERSION');
    const number = setting('WA_PHONE_NUMBER_ID');
    const accessToken = setting('WA_ACCESS_TOKEN');
    const response = await fetch(`https://graph.facebook.com/${version}/${number}/messages`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {
      throw new ServiceUnavailableException('WhatsApp no respondió');
    });
    if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
      throw new PermanentDeliveryError('WhatsApp rechazó el mensaje');
    }
    if (!response.ok) throw new ServiceUnavailableException('WhatsApp no aceptó la respuesta');
  }
}

interface Event {
  object?: string;
  entry?: { changes?: { field: string; value: {
    metadata?: { phone_number_id: string };
    messages?: { id: string; timestamp: string; from: string; type: string; text?: { body: string } }[];
  } }[] }[];
}

@Controller('whatsapp')
class WhatsappController {
  constructor(private readonly service: WhatsappService, private readonly cloud: WhatsAppCloud) {}

  private async deliver(phone: string, answer: string, confirmation: boolean) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.cloud.send(phone, answer);
        return;
      } catch (error) {
        if (!confirmation || attempt >= 2 || error instanceof PermanentDeliveryError ||
            !(error instanceof ServiceUnavailableException)) throw error;
        await delay(250 * 2 ** attempt);
      }
    }
  }

  @Post('autorizaciones')
  @Header('Cache-Control', 'no-store')
  issue(@Req() request: Request & { user: StaffSession }, @Body() body: Record<string, unknown>) {
    return this.service.issue(request.user, body);
  }

  @PublicRoute()
  @Get('webhook')
  @Header('Content-Type', 'text/plain')
  challenge(@Query() query: Record<string, string>) {
    if (query['hub.mode'] !== 'subscribe' || query['hub.verify_token'] !== setting('WA_VERIFY_TOKEN') ||
        !/^\d+$/.test(query['hub.challenge'])) throw new ForbiddenException();
    return query['hub.challenge'];
  }

  @PublicRoute()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() request: RawBodyRequest<Request>, @Body() event: Event) {
    const signature = request.get('x-hub-signature-256') ?? '';
    if (!request.rawBody || !/^sha256=[a-f0-9]{64}$/.test(signature)) throw new ForbiddenException();
    const expected = createHmac('sha256', setting('WA_APP_SECRET')).update(request.rawBody).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) throw new ForbiddenException();
    if (event?.object !== 'whatsapp_business_account') return;
    for (const entry of event.entry ?? []) {
      for (const { field, value } of entry.changes ?? []) {
        if (field !== 'messages' || value.metadata?.phone_number_id !== setting('WA_PHONE_NUMBER_ID')) continue;
        for (const message of value.messages ?? []) {
          if (message.type !== 'text' || typeof message.text?.body !== 'string' || !message.id ||
              !/^\d{8,15}$/.test(message.from) || !/^\d+$/.test(message.timestamp) ||
              Math.abs(Date.now() - Number(message.timestamp) * 1000) > 300000) continue;
          await this.service.receive(message.from, message.id, message.text.body,
            (answer, confirmation) => this.deliver(message.from, answer, confirmation));
        }
      }
    }
  }
}

@Module({
  imports: [AutogestionModule, ContactoModule, AuditoriaModule],
  providers: [WhatsappService, WhatsAppCloud],
  controllers: [WhatsappController],
})
export class WhatsappModule {}
