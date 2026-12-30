import { Module } from '@nestjs/common';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { PacientesController } from './pacientes.controller';
import { PacientesRepository } from './pacientes.repository';
import { PacientesService } from './pacientes.service';

export { PacientesService } from './pacientes.service';

@Module({
  imports: [PrismaModule, AuditoriaModule],
  controllers: [PacientesController],
  providers: [PacientesRepository, PacientesService],
  exports: [PacientesService],
})
export class PacientesModule {}
