import { Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

export const USER_SAFE_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  specialty: true,
  professionalLicense: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type SafeUser = Prisma.UserGetPayload<{ select: typeof USER_SAFE_SELECT }>;

export interface CreateUserRecord {
  email: string;
  fullName: string;
  passwordHash: string;
  role: Role;
  specialty?: string | null;
  professionalLicense?: string | null;
}

export interface UpdateUserRecord {
  fullName?: string;
  role?: Role;
  specialty?: string | null;
  professionalLicense?: string | null;
  isActive?: boolean;
}

@Injectable()
export class UsersRepository {
  constructor(private readonly db: PrismaService) {}

  findAll(filters?: { role?: Role; isActive?: boolean }): Promise<SafeUser[]> {
    return this.db.user.findMany({
      where: {
        ...(filters?.role ? { role: filters.role } : {}),
        ...(typeof filters?.isActive === 'boolean' ? { isActive: filters.isActive } : {}),
      },
      select: USER_SAFE_SELECT,
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
    });
  }

  findById(id: string): Promise<SafeUser | null> {
    return this.db.user.findUnique({
      where: { id },
      select: USER_SAFE_SELECT,
    });
  }

  findByEmail(email: string): Promise<{ id: string } | null> {
    return this.db.user.findUnique({
      where: { email },
      select: { id: true },
    });
  }

  countActiveAdmins(): Promise<number> {
    return this.db.user.count({
      where: { role: Role.ADMIN, isActive: true },
    });
  }

  create(data: CreateUserRecord): Promise<SafeUser> {
    return this.db.user.create({
      data,
      select: USER_SAFE_SELECT,
    });
  }

  updateWithSessionPolicy(
    id: string,
    data: UpdateUserRecord,
    revokeActiveSessions: boolean,
  ): Promise<SafeUser> {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data,
        select: USER_SAFE_SELECT,
      });

      if (revokeActiveSessions) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return updated;
    });
  }
}
