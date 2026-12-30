import { Module } from '@nestjs/common';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { ConsultasController } from './consultas.controller';
import { ConsultasRepository } from './consultas.repository';
import { ConsultasService } from './consultas.service';

export { ConsultasService } from './consultas.service';

/**
 * Módulo de consultas con plantillas configurables por especialidad (RF-21..RF-23, CU-06).
 * Dependencias externas permitidas: PacientesModule, AuditoriaModule (grafo acíclico).
 */
@Module({
  imports: [PrismaModule, PacientesModule, AuditoriaModule],
  controllers: [ConsultasController],
  providers: [ConsultasRepository, ConsultasService],
  exports: [ConsultasService],
})
export class ConsultasModule {}
