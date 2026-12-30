import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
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
import { ConsultationActor, ConsultasService } from './consultas.service';
import {
  ConsultationVersionsHistoryDto,
  ConsultationWithCurrentVersionDto,
  CreateConsultationCorrectionDto,
  CreateConsultationDto,
  CreateSpecialtyTemplateDto,
  QueryTemplatesDto,
  SpecialtyTemplateDto,
  UpdateTemplateStatusDto,
} from './dto/consultas.dto';

type AuthenticatedRequest = Request & { user: ConsultationActor };

function extractContext(req: AuthenticatedRequest) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

/**
 * Controlador REST de plantillas configurables y consultas clínicas append-only (RF-21..RF-23, CU-06).
 * - Plantillas: lectura para ADMIN/ODONTOLOGO/MEDICO; creación/estado exclusivo ADMIN. RECEPCION jamás tiene acceso.
 * - Consultas clínicas: exclusivo ODONTOLOGO y MEDICO (RECEPCION y ADMIN reciben 403 Forbidden).
 * - Cero endpoints PUT o DELETE: toda corrección genera una nueva versión append-only.
 */
@ApiTags('consultas')
@ApiBearerAuth()
@Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
@Controller('consultas')
export class ConsultasController {
  constructor(private readonly service: ConsultasService) {}

  @Get('plantillas')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @ApiOperation({
    summary:
      'Lista plantillas de especialidad filtrables por specialtyCode e isActive (prohibido para RECEPCION)',
  })
  @ApiOkResponse({ type: [SpecialtyTemplateDto] })
  listTemplates(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueryTemplatesDto,
  ): Promise<SpecialtyTemplateDto[]> {
    return this.service.listTemplates(req.user, query);
  }

  @Post('plantillas')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.CONSULTATIONS_TEMPLATE_MANAGE)
  @ApiOperation({
    summary:
      'Crea una nueva versión inmutable de plantilla por especialidad (auto-incrementa versionNumber sin sobrescribir previas)',
  })
  @ApiCreatedResponse({ type: SpecialtyTemplateDto })
  createTemplate(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateSpecialtyTemplateDto,
  ): Promise<SpecialtyTemplateDto> {
    return this.service.createTemplate(req.user, dto, extractContext(req));
  }

  @Patch('plantillas/:templateId/estado')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.CONSULTATIONS_TEMPLATE_MANAGE)
  @ApiOperation({
    summary: 'Activa o desactiva una versión de plantilla existente sin alterar su esquema',
  })
  @ApiOkResponse({ type: SpecialtyTemplateDto })
  updateTemplateStatus(
    @Req() req: AuthenticatedRequest,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateTemplateStatusDto,
  ): Promise<SpecialtyTemplateDto> {
    return this.service.updateTemplateStatus(req.user, templateId, dto, extractContext(req));
  }

  @Get('paciente/:patientId')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CONSULTATIONS_READ)
  @ApiOperation({
    summary:
      'Lista consultas clínicas del paciente con su versión vigente y metadatos exactos de plantilla (lectura auditada)',
  })
  @ApiOkResponse({ type: [ConsultationWithCurrentVersionDto] })
  listPatientConsultations(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ): Promise<ConsultationWithCurrentVersionDto[]> {
    return this.service.listPatientConsultations(req.user, patientId, extractContext(req));
  }

  @Get(':consultationId/versiones')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CONSULTATIONS_READ)
  @ApiOperation({
    summary:
      'Obtiene el historial completo e inmutable de versiones de una consulta ordenado ascendentemente',
  })
  @ApiOkResponse({ type: ConsultationVersionsHistoryDto })
  getConsultationVersions(
    @Req() req: AuthenticatedRequest,
    @Param('consultationId') consultationId: string,
  ): Promise<ConsultationVersionsHistoryDto> {
    return this.service.getConsultationVersions(req.user, consultationId, extractContext(req));
  }

  @Post()
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CONSULTATIONS_WRITE)
  @ApiOperation({
    summary:
      'Registra una nueva consulta clínica (versión 1 inmutable) validando paciente activo y esquema de plantilla activa',
  })
  @ApiCreatedResponse({ type: ConsultationWithCurrentVersionDto })
  createConsultation(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateConsultationDto,
  ): Promise<ConsultationWithCurrentVersionDto> {
    return this.service.createConsultation(req.user, dto, extractContext(req));
  }

  @Post(':consultationId/correcciones')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CONSULTATIONS_WRITE)
  @ApiOperation({
    summary:
      'Registra una corrección append-only (versión N+1) validada contra la versión ORIGINAL de plantilla',
  })
  @ApiCreatedResponse({ type: ConsultationWithCurrentVersionDto })
  createCorrection(
    @Req() req: AuthenticatedRequest,
    @Param('consultationId') consultationId: string,
    @Body() dto: CreateConsultationCorrectionDto,
  ): Promise<ConsultationWithCurrentVersionDto> {
    return this.service.createCorrection(req.user, consultationId, dto, extractContext(req));
  }
}
