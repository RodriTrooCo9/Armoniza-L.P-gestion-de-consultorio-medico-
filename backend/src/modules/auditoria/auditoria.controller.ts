import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import { AuditoriaService } from './auditoria.service';
import { QueryAuditDto } from './dto/query-audit.dto';

/**
 * Controlador de solo lectura para la bitácora de auditoría.
 * Acceso restringido exclusivamente a ADMIN (sin endpoints de modificación ni borrado).
 */
@ApiTags('auditoria')
@ApiBearerAuth()
@Controller('auditoria')
@Roles(Role.ADMIN)
@RequirePermissions(Permission.AUDIT_READ)
export class AuditoriaController {
  constructor(private readonly service: AuditoriaService) {}

  @Get()
  @ApiOperation({
    summary: 'Consulta filtrable de la bitácora de auditoría inmutable (solo ADMIN)',
  })
  @ApiOkResponse({ description: 'Listado paginado de eventos de auditoría' })
  consultar(@Query() query: QueryAuditDto) {
    return this.service.consultar(query);
  }
}
