import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import { StaffSession } from './auth.service';
import { CreateUserDto, UpdateUserDto } from './dto/users.dto';
import { UsersService } from './users.service';

type AuthenticatedRequest = Request & { user: StaffSession };

@ApiTags('usuarios')
@ApiBearerAuth()
@Controller('usuarios')
@Roles(Role.ADMIN)
@RequirePermissions(Permission.USERS_MANAGE)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Lista usuarios del consultorio sin exponer hashes (solo ADMIN)' })
  @ApiOkResponse({ description: 'Listado de usuarios' })
  list(@Query('role') role?: Role, @Query('isActive') isActive?: string) {
    const parsedActive =
      isActive === 'true' ? true : isActive === 'false' ? false : undefined;
    const validRole = role && Object.values(Role).includes(role) ? role : undefined;
    return this.users.listUsers({ role: validRole, isActive: parsedActive });
  }

  @Post()
  @ApiOperation({ summary: 'Crea un usuario con contraseña Argon2id y rol asignado (solo ADMIN)' })
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateUserDto) {
    return this.users.createUser(req.user, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualiza datos, rol o estado activo (revoca sesiones si cambia rol o se desactiva)',
  })
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.updateUser(req.user, id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
