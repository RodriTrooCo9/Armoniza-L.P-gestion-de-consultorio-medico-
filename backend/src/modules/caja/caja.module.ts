import { Module } from '@nestjs/common';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { CajaController } from './caja.controller';
import { CajaRepository } from './caja.repository';
import { CajaService } from './caja.service';

export { CajaService } from './caja.service';

@Module({
  imports: [PrismaModule, PacientesModule, AuditoriaModule],
  controllers: [CajaController],
  providers: [CajaRepository, CajaService],
  exports: [CajaService],
})
export class CajaModule {}
