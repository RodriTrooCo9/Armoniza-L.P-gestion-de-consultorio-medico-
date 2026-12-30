import { Module } from '@nestjs/common';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CajaModule } from '../caja/caja.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { OdontologiaController } from './odontologia.controller';
import { OdontologiaRepository } from './odontologia.repository';
import { OdontologiaService } from './odontologia.service';

export {
  OdontologiaService,
  TreatmentPlanItemSummary,
  TreatmentPlanSummary,
} from './odontologia.service';

/** Módulo de odontograma avanzado FDI (append-only) y plan de tratamiento (Fase 6). */
@Module({
  imports: [PrismaModule, AuditoriaModule, PacientesModule, CajaModule],
  controllers: [OdontologiaController],
  providers: [OdontologiaRepository, OdontologiaService],
  exports: [OdontologiaService],
})
export class OdontologiaModule {}
