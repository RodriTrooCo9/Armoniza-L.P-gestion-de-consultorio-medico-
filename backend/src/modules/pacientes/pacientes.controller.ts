import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import {
  CreateMedicalProfileDto,
  CreatePatientDto,
  GetPatientQueryDto,
  PaginatedPatientsDto,
  PatientAdminDto,
  PatientMedicalProfileDto,
  QueryPatientsDto,
  UpdatePatientDto,
} from './dto/pacientes.dto';
import { PacientesService, PatientActor } from './pacientes.service';

type AuthenticatedRequest = Request & { user: PatientActor };

function extractContext(req: AuthenticatedRequest) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

@ApiTags('pacientes')
@ApiBearerAuth()
@Controller('pacientes')
export class PacientesController {
  constructor(private readonly service: PacientesService) {}

  @Get()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.PATIENTS_ADMIN_READ)
  @ApiOperation({
    summary:
      'Busca y lista pacientes (solo datos administrativos; nunca incluye perfiles médicos)',
  })
  @ApiOkResponse({ type: PaginatedPatientsDto })
  list(@Query() query: QueryPatientsDto) {
    return this.service.list(query);
  }

  @Post()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.PATIENTS_ADMIN_WRITE)
  @ApiOperation({
    summary:
      'Registra un paciente con datos personales/contacto y unicidad parcial por CI + complemento',
  })
  @ApiCreatedResponse({ type: PatientAdminDto })
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreatePatientDto) {
    return this.service.create(req.user, dto, extractContext(req));
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.PATIENTS_ADMIN_READ)
  @ApiOperation({
    summary:
      'Obtiene un paciente con respuesta diferenciada por rol (RECEPCION/ADMIN solo administrativo; ODONTOLOGO/MEDICO incluye último perfil médico auditado)',
  })
  @ApiOkResponse({ type: PatientAdminDto })
  getById(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query() query: GetPatientQueryDto,
  ) {
    return this.service.getById(
      req.user,
      id,
      { includeMedicalProfile: query.includeMedicalProfile },
      extractContext(req),
    );
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.PATIENTS_ADMIN_WRITE)
  @ApiOperation({
    summary:
      'Actualiza datos administrativos o desactiva lógicamente al paciente (sin borrado físico)',
  })
  @ApiOkResponse({ type: PatientAdminDto })
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdatePatientDto,
  ) {
    return this.service.update(req.user, id, dto, extractContext(req));
  }

  @Get(':id/perfil-medico')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.PATIENTS_MEDICAL_READ)
  @ApiOperation({
    summary:
      'Obtiene la última versión del perfil médico del paciente (solo ODONTOLOGO y MEDICO; auditado)',
  })
  @ApiOkResponse({ type: PatientMedicalProfileDto })
  getLatestMedicalProfile(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.getLatestMedicalProfile(req.user, id, extractContext(req));
  }

  @Get(':id/perfil-medico/historial')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.PATIENTS_MEDICAL_READ)
  @ApiOperation({
    summary:
      'Obtiene el historial completo de versiones del perfil médico ordenado descendentemente (solo ODONTOLOGO y MEDICO; auditado)',
  })
  @ApiOkResponse({ type: [PatientMedicalProfileDto] })
  getMedicalProfileHistory(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.getMedicalProfileHistory(req.user, id, extractContext(req));
  }

  @Post(':id/perfil-medico')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.PATIENTS_MEDICAL_WRITE)
  @ApiOperation({
    summary:
      'Registra una nueva versión append-only del perfil médico (solo ODONTOLOGO y MEDICO; nunca sobrescribe ni borra)',
  })
  @ApiCreatedResponse({ type: PatientMedicalProfileDto })
  createMedicalProfileVersion(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CreateMedicalProfileDto,
  ) {
    return this.service.createMedicalProfileVersion(req.user, id, dto, extractContext(req));
  }
}
