import { Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';

function phoneNumber(input: string | null) {
  const digits = input?.replace(/[ ().-]/g, '').replace(/^\+|^00/, '');
  if (!digits || !/^\d{8,15}$/.test(digits)) return null;
  return digits.length === 8 ? '591' + digits : digits;
}

@Injectable()
class ContactoRepository {
  constructor(private readonly db: PrismaService) {}

  find(id: string) {
    return this.db.patient.findFirst({
      where: { id, isActive: true },
      select: { phone: true },
    });
  }

  async shared(id: string, phone: string) {
    const local = /^591\d{8}$/.test(phone) ? phone.slice(3) : phone;
    const rows = await this.db.$queryRaw<{ shared: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM patients p, LATERAL unnest(ARRAY[p.phone,p.guardian_phone]) AS number(value)
        WHERE p.id <> ${id}::uuid AND
        regexp_replace(regexp_replace(value, '[^0-9]', '', 'g'), '^00', '')
          IN (${phone}, ${local})
      ) AS shared`;
    return rows[0].shared;
  }
}

@Injectable()
export class ContactoService {
  constructor(private readonly repository: ContactoRepository) {}

  async uniquePhone(id: string) {
    const contact = await this.repository.find(id);
    const phone = phoneNumber(contact?.phone ?? null);
    if (!phone || await this.repository.shared(id, phone)) return null;
    return phone;
  }
}

@Module({ providers: [ContactoRepository, ContactoService], exports: [ContactoService] })
export class ContactoModule {}
