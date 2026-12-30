import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import { PublicRoute } from '../../platform/http/public-route';
import { BudgetResponseDto } from '../caja/dto/caja.dto';
import {
  CreateObservationLinkDto,
  CreateOdontogramVersionDto,
  CreateTreatmentPlanDto,
  EndUserObservationResponseDto,
  GenerateBudgetFromPlanDto,
  ObservationLinkResponseDto,
  OdontogramCurrentResponseDto,
  TreatmentPlanResponseDto,
  UpdateTreatmentPlanItemStatusDto,
} from './dto/odontologia.dto';
import { OdontologiaActor, OdontologiaService } from './odontologia.service';

type AuthenticatedRequest = Request & { user: OdontologiaActor };

function extractContext(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

@ApiTags('odontologia')
@Controller('odontologia')
export class OdontologiaController {
  constructor(private readonly service: OdontologiaService) {}

  @Get('catalogo')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.ODONTOGRAM_READ)
  @ApiOperation({
    summary: 'Devuelve el catálogo oficial FDI (piezas permanentes y temporales), caras y condiciones clínicas',
  })
  getCatalog() {
    return this.service.getCatalog();
  }

  @Get('paciente/:patientId/odontograma')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.ODONTOGRAM_READ)
  @ApiOperation({
    summary:
      'Obtiene la versión vigente del odontograma FDI con modo EDIT (ADMIN/ODONTOLOGO) o READ_ONLY (MEDICO); RECEPCION bloqueado (403)',
  })
  @ApiOkResponse({ type: OdontogramCurrentResponseDto })
  getCurrentOdontogram(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ) {
    return this.service.getCurrentOdontogram(req.user, patientId, extractContext(req));
  }

  @Get('paciente/:patientId/odontograma/versiones')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.ODONTOGRAM_READ)
  @ApiOperation({
    summary: 'Lista el historial inmutable de versiones del odontograma de un paciente (auditado)',
  })
  getOdontogramVersions(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ) {
    return this.service.getOdontogramVersions(req.user, patientId, extractContext(req));
  }

  @Get('paciente/:patientId/odontograma/versiones/:versionNumber')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.ODONTOGRAM_READ)
  @ApiOperation({
    summary: 'Obtiene una versión histórica específica del odontograma FDI y sus hallazgos por pieza/cara',
  })
  getOdontogramVersionByNumber(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
    @Param('versionNumber', ParseIntPipe) versionNumber: number,
  ) {
    return this.service.getOdontogramVersionByNumber(
      req.user,
      patientId,
      versionNumber,
      extractContext(req),
    );
  }

  @Post('paciente/:patientId/odontograma/versiones')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO)
  @RequirePermissions(Permission.ODONTOGRAM_WRITE)
  @ApiOperation({
    summary:
      'Registra una nueva versión inmutable (append-only) del odontograma avanzado (solo ADMIN y ODONTOLOGO)',
  })
  createOdontogramVersion(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
    @Body() dto: CreateOdontogramVersionDto,
  ) {
    return this.service.createOdontogramVersion(req.user, patientId, dto, extractContext(req));
  }

  @Post('paciente/:patientId/odontograma/enlace-observacion')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO)
  @RequirePermissions(Permission.ODONTOGRAM_WRITE)
  @ApiOperation({
    summary:
      'Genera un enlace temporal firmado (HMAC-SHA256) estrictamente de solo lectura para observación por usuario final',
  })
  @ApiCreatedResponse({ type: ObservationLinkResponseDto })
  createObservationLink(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
    @Body() dto: CreateObservationLinkDto,
  ) {
    return this.service.createObservationLink(req.user, patientId, dto, extractContext(req));
  }

  @Get('observacion/:token')
  @PublicRoute()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Vista de observación estrictamente solo lectura para usuario final mediante token firmado temporal (sin notas internas ni edición)',
  })
  @ApiOkResponse({ type: EndUserObservationResponseDto })
  observeByToken(@Req() req: Request, @Param('token') token: string) {
    return this.service.observeOdontogramByToken(token, extractContext(req));
  }

  @Get('paciente/:patientId/planes')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.TREATMENT_PLAN_READ)
  @ApiOperation({
    summary: 'Lista los planes de tratamiento odontológico de un paciente con montos estimados en BOB',
  })
  @ApiOkResponse({ type: [TreatmentPlanResponseDto] })
  listTreatmentPlans(@Req() req: AuthenticatedRequest, @Param('patientId') patientId: string) {
    return this.service.listTreatmentPlans(req.user, patientId, extractContext(req));
  }

  @Post('paciente/:patientId/planes')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO)
  @RequirePermissions(Permission.TREATMENT_PLAN_WRITE)
  @ApiOperation({
    summary: 'Crea un plan de tratamiento odontológico con piezas FDI opcionales y precios en BOB',
  })
  @ApiCreatedResponse({ type: TreatmentPlanResponseDto })
  createTreatmentPlan(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
    @Body() dto: CreateTreatmentPlanDto,
  ) {
    return this.service.createTreatmentPlan(req.user, patientId, dto, extractContext(req));
  }

  @Patch('planes/:planId/items/:itemId/estado')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO)
  @RequirePermissions(Permission.TREATMENT_PLAN_WRITE)
  @ApiOperation({
    summary: 'Actualiza el estado de un ítem del plan de tratamiento (PROPUESTO -> EN_PROCESO -> COMPLETADO/CANCELADO)',
  })
  @ApiOkResponse({ type: TreatmentPlanResponseDto })
  updateTreatmentPlanItemStatus(
    @Req() req: AuthenticatedRequest,
    @Param('planId') planId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateTreatmentPlanItemStatusDto,
  ) {
    return this.service.updateTreatmentPlanItemStatus(
      req.user,
      planId,
      itemId,
      dto,
      extractContext(req),
    );
  }

  @Post('planes/:planId/presupuesto')
  @ApiBearerAuth()
  @Roles(Role.ADMIN, Role.ODONTOLOGO)
  @RequirePermissions(Permission.TREATMENT_PLAN_WRITE, Permission.CAJA_WRITE)
  @ApiOperation({
    summary:
      'Genera un presupuesto en Caja (BOB) a partir de los ítems elegibles de un plan de tratamiento (RF-20 / CU-05)',
  })
  @ApiBody({ type: GenerateBudgetFromPlanDto })
  @ApiCreatedResponse({ type: BudgetResponseDto })
  generateBudgetFromTreatmentPlan(
    @Req() req: AuthenticatedRequest,
    @Param('planId') planId: string,
    @Body() dto: GenerateBudgetFromPlanDto,
  ) {
    return this.service.generateBudgetFromTreatmentPlan(
      req.user,
      planId,
      dto,
      extractContext(req),
    );
  }
}
