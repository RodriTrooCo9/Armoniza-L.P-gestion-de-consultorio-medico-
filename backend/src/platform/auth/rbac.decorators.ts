import { SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Permission } from './permissions';

export const ROLES_KEY = Symbol('rbac-roles');
export const PERMISSIONS_KEY = Symbol('rbac-permissions');

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
