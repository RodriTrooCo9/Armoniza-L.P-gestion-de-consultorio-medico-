import { Module } from '@nestjs/common';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { HistoriaClinicaController } from './historia-clinica.controller';
import { HistoriaClinicaRepository } from './historia-clinica.repository';
import { HistoriaClinicaService } from './historia-clinica.service';
import { LocalDiskStorageAdapter, STORAGE_ADAPTER } from './storage.adapter';

export { HistoriaClinicaService } from './historia-clinica.service';

@Module({
  imports: [PrismaModule, PacientesModule, AuditoriaModule],
  controllers: [HistoriaClinicaController],
  providers: [
    HistoriaClinicaRepository,
    HistoriaClinicaService,
    {
      provide: STORAGE_ADAPTER,
      useClass: LocalDiskStorageAdapter,
    },
  ],
  exports: [HistoriaClinicaService],
})
export class HistoriaClinicaModule {}
