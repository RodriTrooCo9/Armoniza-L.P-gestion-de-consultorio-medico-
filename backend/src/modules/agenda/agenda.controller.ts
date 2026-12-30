import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import { AgendaActor, AgendaRequestContext, assertActor } from './agenda.contract';
import { AgendaService } from './agenda.service';
import {
  CreateResourceDto,
  CreateScheduleDto,
  QueryAppointmentsDto,
  QueryResourcesDto,
  QuerySchedulesDto,
  UpdateAppointmentStatusDto,
  UpdateResourceDto,
  UpdateScheduleDto,
} from './dto/agenda.dto';

interface StaffRequest {
  // El módulo de autenticación debe establecer user después de verificar la sesión.
  user?: AgendaActor;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}

function requestContext(request: StaffRequest): AgendaRequestContext {
  const userAgent = request.headers?.['user-agent'];
  return {
    ipAddress: request.ip,
    userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
  };
}

@Injectable()
export class AgendaStaffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    assertActor(context.switchToHttp().getRequest<StaffRequest>().user);
    return true;
  }
}

@ApiTags('agenda')
@ApiBearerAuth()
@Controller('agenda')
@UseGuards(AgendaStaffGuard)
export class AgendaController {
  constructor(private readonly agenda: AgendaService) {}

  // ---------------------------------------------------------------------------
  // Recursos (sillones odontológicos y consultorios médicos)
  // ---------------------------------------------------------------------------

  @Get('recursos')
  @RequirePermissions(Permission.AGENDA_READ)
  @ApiOperation({ summary: 'Lista sillones odontológicos y consultorios médicos filtrables por tipo y estado' })
  listarRecursos(@Req() request: StaffRequest, @Query() query: QueryResourcesDto) {
    return this.agenda.listarRecursos(request.user, query);
  }

  @Post('recursos')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Crea un sillón o consultorio con nombre único (solo ADMIN)' })
  crearRecurso(@Req() request: StaffRequest, @Body() dto: CreateResourceDto) {
    return this.agenda.crearRecurso(request.user, dto, requestContext(request));
  }

  @Patch('recursos/:id')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Actualiza nombre, tipo o estado activo de un recurso (solo ADMIN)' })
  actualizarRecurso(
    @Req() request: StaffRequest,
    @Param('id') id: string,
    @Body() dto: UpdateResourceDto,
  ) {
    return this.agenda.actualizarRecurso(request.user, id, dto, requestContext(request));
  }

  // ---------------------------------------------------------------------------
  // Horarios base de disponibilidad por profesional
  // ---------------------------------------------------------------------------

  @Get('horarios')
  @RequirePermissions(Permission.AGENDA_READ)
  @ApiOperation({ summary: 'Lista horarios base filtrables por profesional y día de la semana' })
  listarHorarios(@Req() request: StaffRequest, @Query() query: QuerySchedulesDto) {
    return this.agenda.listarHorarios(request.user, query);
  }

  @Post('horarios')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Crea un horario base en America/La_Paz para un profesional activo (solo ADMIN)' })
  crearHorario(@Req() request: StaffRequest, @Body() dto: CreateScheduleDto) {
    return this.agenda.crearHorario(request.user, dto, requestContext(request));
  }

  @Patch('horarios/:id')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Actualiza día, franja horaria o estado activo de un horario base (solo ADMIN)' })
  actualizarHorario(
    @Req() request: StaffRequest,
    @Param('id') id: string,
    @Body() dto: UpdateScheduleDto,
  ) {
    return this.agenda.actualizarHorario(request.user, id, dto, requestContext(request));
  }

  // ---------------------------------------------------------------------------
  // Citas y disponibilidad (sin exposición de notas clínicas)
  // ---------------------------------------------------------------------------

  @Get('citas')
  @RequirePermissions(Permission.AGENDA_READ)
  @ApiOperation({
    summary: 'Lista citas filtradas por fecha, profesional, recurso, paciente o estado (solo datos operativos)',
  })
  listarCitas(@Req() request: StaffRequest, @Query() query: QueryAppointmentsDto) {
    return this.agenda.listarCitas(request.user, query);
  }

  @Get('citas/disponibilidad')
  @RequirePermissions(Permission.AGENDA_READ)
  @ApiOperation({ summary: 'Consulta franjas disponibles en America/La_Paz para un profesional y recurso' })
  disponibilidad(@Req() request: StaffRequest, @Query() query: unknown) {
    return this.agenda.buscarDisponibilidad(request.user, query);
  }

  @Post('citas')
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Agenda una cita validando anti-solapamiento de profesional y sillón/consultorio' })
  agendar(@Req() request: StaffRequest, @Body() body: unknown) {
    return this.agenda.agendar(request.user, body, requestContext(request));
  }

  @Patch('citas/:id/estado')
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Actualiza el estado de una cita validando transiciones permitidas' })
  actualizarEstado(
    @Req() request: StaffRequest,
    @Param('id') id: string,
    @Body() dto: UpdateAppointmentStatusDto,
  ) {
    return this.agenda.actualizarEstado(request.user, id, dto, requestContext(request));
  }

  @Patch('citas/:id/cancelacion')
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Cancela una cita programada o confirmada con motivo obligatorio' })
  cancelar(@Req() request: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.agenda.cancelar(request.user, id, body, requestContext(request));
  }

  @Patch('citas/:id/reprogramacion')
  @RequirePermissions(Permission.AGENDA_WRITE)
  @ApiOperation({ summary: 'Reprograma una cita validando disponibilidad del profesional y recurso' })
  reprogramar(@Req() request: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.agenda.reprogramar(request.user, id, body, requestContext(request));
  }
}
