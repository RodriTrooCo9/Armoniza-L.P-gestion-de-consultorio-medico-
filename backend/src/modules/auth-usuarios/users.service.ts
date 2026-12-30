import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import {
  getPermissionsForRole,
  getRoleCapabilities,
  Permission,
  RoleCapabilities,
} from '../../platform/auth/permissions';
import { AuditRequestContext, AuditoriaService } from '../auditoria/auditoria.service';
import { hashPassword, StaffSession } from './auth.service';
import { CreateUserDto, UpdateUserDto } from './dto/users.dto';
import { SafeUser, UsersRepository } from './users.repository';

export interface UserProfileResponse extends SafeUser {
  permissions: readonly Permission[];
  capabilities: RoleCapabilities;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly audit: AuditoriaService,
  ) {}

  listUsers(filters?: { role?: Role; isActive?: boolean }): Promise<SafeUser[]> {
    return this.repository.findAll(filters);
  }

  async getMyProfile(actor: StaffSession): Promise<UserProfileResponse> {
    const user = await this.repository.findById(actor.id);
    if (!user || !user.isActive) {
      throw new NotFoundException('Usuario activo no encontrado');
    }

    return {
      ...user,
      permissions: getPermissionsForRole(user.role),
      capabilities: getRoleCapabilities(user.role),
    };
  }

  async createUser(
    actor: StaffSession,
    dto: CreateUserDto,
    context?: AuditRequestContext,
  ): Promise<SafeUser> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.repository.findByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictException('Ya existe un usuario registrado con ese correo');
    }

    const passwordHash = await hashPassword(dto.password);
    const created = await this.repository.create({
      email: normalizedEmail,
      fullName: dto.fullName.trim(),
      passwordHash,
      role: dto.role,
      specialty: dto.specialty?.trim() || null,
      professionalLicense: dto.professionalLicense?.trim() || null,
    });

    await this.audit.registrarEvento({
      action: 'USUARIO_CREADO',
      module: 'auth-usuarios',
      resourceType: 'USER',
      resourceId: created.id,
      actor,
      context,
      metadata: {
        role: created.role,
        isActive: created.isActive,
      },
    });

    return created;
  }

  async updateUser(
    actor: StaffSession,
    targetId: string,
    dto: UpdateUserDto,
    context?: AuditRequestContext,
  ): Promise<SafeUser> {
    if (!isUUID(targetId)) {
      throw new BadRequestException('Identificador de usuario inválido');
    }

    const existing = await this.repository.findById(targetId);
    if (!existing) {
      throw new NotFoundException('Usuario no encontrado');
    }

    const isDeactivating = dto.isActive === false && existing.isActive;
    const isChangingRole = dto.role !== undefined && dto.role !== existing.role;

    if (actor.id === existing.id && (isDeactivating || isChangingRole)) {
      throw new BadRequestException(
        'No puedes desactivar tu propia cuenta ni cambiar tu propio rol',
      );
    }

    if (existing.role === Role.ADMIN && existing.isActive && (isDeactivating || isChangingRole)) {
      const activeAdmins = await this.repository.countActiveAdmins();
      if (activeAdmins <= 1) {
        throw new ConflictException(
          'Debe permanecer al menos una cuenta ADMIN activa en el consultorio',
        );
      }
    }

    const revokeActiveSessions = isDeactivating || isChangingRole;
    const updated = await this.repository.updateWithSessionPolicy(
      existing.id,
      {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.specialty !== undefined ? { specialty: dto.specialty?.trim() || null } : {}),
        ...(dto.professionalLicense !== undefined
          ? { professionalLicense: dto.professionalLicense?.trim() || null }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      revokeActiveSessions,
    );

    const action = isDeactivating
      ? 'USUARIO_DESACTIVADO'
      : isChangingRole
        ? 'ROL_ACTUALIZADO'
        : 'USUARIO_ACTUALIZADO';

    await this.audit.registrarEvento({
      action,
      module: 'auth-usuarios',
      resourceType: 'USER',
      resourceId: updated.id,
      actor,
      context,
      metadata: {
        previousRole: existing.role,
        newRole: updated.role,
        previousActive: existing.isActive,
        newActive: updated.isActive,
        sessionsRevoked: revokeActiveSessions,
      },
    });

    return updated;
  }
}
