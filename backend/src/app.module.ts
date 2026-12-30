import { WhatsappModule } from "./whatsapp/whatsapp.module";
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { HealthModule } from './health/health.module';
import { AgendaModule } from './modules/agenda/agenda.module';
import { AuditoriaModule } from './modules/auditoria/auditoria.module';
import { AuthModule, StaffAuthGuard } from './modules/auth-usuarios/auth-usuarios.module';
import { CajaModule } from './modules/caja/caja.module';
import { ConsultasModule } from './modules/consultas/consultas.module';
import { HistoriaClinicaModule } from './modules/historia-clinica/historia-clinica.module';
import { OdontologiaModule } from './modules/odontologia/odontologia.module';
import { PacientesModule } from './modules/pacientes/pacientes.module';
import { PermissionsGuard, RolesGuard } from './platform/auth/rbac.guards';
import { PrismaModule } from './platform/prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    HealthModule,
    AuditoriaModule,
    AuthModule,
    PacientesModule,
    AgendaModule,
    WhatsappModule,
    HistoriaClinicaModule,
    OdontologiaModule,
    ConsultasModule,
    CajaModule,
  ],
  providers: [
    { provide: APP_GUARD, useExisting: StaffAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
