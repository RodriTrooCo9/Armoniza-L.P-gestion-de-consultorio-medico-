import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { AuthModule } from '../auth-usuarios/auth-usuarios.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { AgendaController, AgendaStaffGuard } from './agenda.controller';
import { AgendaPrisma, AgendaRepository } from './agenda.repository';
import { AgendaService } from './agenda.service';

@Module({
  imports: [AuthModule, PacientesModule, AuditoriaModule],
  controllers: [AgendaController],
  providers: [AgendaStaffGuard, AgendaService, AgendaRepository, AgendaPrisma],
  exports: [AgendaService],
})
export class AgendaModule {}
