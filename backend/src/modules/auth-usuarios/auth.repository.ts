import { Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

const identity = { id: true, role: true } satisfies Prisma.UserSelect;

@Injectable()
export class AuthRepository {
  constructor(private readonly db: PrismaService) {}

  provisionAdmin(email: string, fullName: string, passwordHash: string) {
    return this.db.$transaction(async tx => {
      const existing = await tx.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } });
      if (existing) return null;
      return tx.user.create({ data: { email, fullName, passwordHash, role: Role.ADMIN }, select: identity });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  userByEmail(email: string) {
    return this.db.user.findUnique({ where: { email } });
  }

  professional(id: string) {
    return this.db.user.findFirst({
      where: { id, isActive: true, role: { in: [Role.ODONTOLOGO, Role.MEDICO] } },
      select: { id: true },
    });
  }

  activeSession(id: string, userId: string) {
    return this.db.refreshToken.findFirst({
      where: { id, userId, revokedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } },
      select: { user: { select: identity } },
    });
  }

  async recordFailure(user: { id: string; failedLoginAttempts: number; updatedAt: Date }) {
    const count = Math.min(user.failedLoginAttempts + 1, 20);
    const lockMinutes = count < 5 ? 0 : Math.min(2 ** (count - 5), 30);
    const updated = await this.db.user.updateMany({
      where: { id: user.id, updatedAt: user.updatedAt, isActive: true },
      data: {
        failedLoginAttempts: count,
        lockedUntil: lockMinutes ? new Date(Date.now() + lockMinutes * 60_000) : null,
        updatedAt: new Date(Math.max(Date.now(), user.updatedAt.getTime() + 1)),
      },
    });
    return updated.count > 0;
  }

  login(user: { id: string; passwordHash: string }, tokenHash: string, expiresAt: Date) {
    return this.db.$transaction(async tx => {
      const updated = await tx.user.updateManyAndReturn({
        where: {
          id: user.id, isActive: true, passwordHash: user.passwordHash,
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }],
        },
        data: { failedLoginAttempts: 0, lockedUntil: null },
        select: identity,
      });
      if (!updated.length) return null;

      const session = await tx.refreshToken.create({
        data: { userId: user.id, tokenHash, expiresAt },
        select: { id: true },
      });
      return { user: updated[0], sessionId: session.id };
    });
  }

  rotate(previousHash: string, tokenHash: string, expiresAt: Date) {
    return this.db.$transaction(async tx => {
      const previous = await tx.refreshToken.findUnique({
        where: { tokenHash: previousHash },
        select: { id: true, userId: true, user: { select: { ...identity, isActive: true } } },
      });
      if (!previous?.user.isActive) return null;

      // Se bloquea primero el usuario, en el mismo orden que el cambio de contraseña.
      const [account] = await tx.$queryRaw<{ is_active: boolean; role: Role }[]>`
        SELECT is_active, role FROM users WHERE id = ${previous.userId}::uuid FOR UPDATE
      `;
      if (!account?.is_active) return null;
      const claimed = await tx.refreshToken.updateMany({
        where: { id: previous.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (!claimed.count) return null;

      const session = await tx.refreshToken.create({
        data: { userId: previous.userId, tokenHash, expiresAt },
        select: { id: true },
      });
      await tx.refreshToken.update({ where: { id: previous.id }, data: { replacedByTokenId: session.id } });
      return { user: { id: previous.userId, role: account.role }, sessionId: session.id };
    });
  }

  async revoke(id: string, userId: string) {
    await this.db.refreshToken.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  userPassword(id: string) {
    return this.db.user.findFirst({ where: { id, isActive: true }, select: { passwordHash: true } });
  }

  changePassword(id: string, previousHash: string, passwordHash: string) {
    return this.db.$transaction(async tx => {
      const change = await tx.user.updateMany({ where: { id, passwordHash: previousHash, isActive: true }, data: { passwordHash } });
      if (!change.count) return false;
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      return true;
    });
  }
}
