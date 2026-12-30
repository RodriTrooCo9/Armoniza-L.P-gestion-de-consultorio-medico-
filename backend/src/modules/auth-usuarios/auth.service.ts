import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { argon2id, hash, verify } from 'argon2';
import { isEmail, isUUID } from 'class-validator';
import { createHash, randomBytes } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuthRepository } from './auth.repository';

export interface StaffSession {
  id: string;
  role: Role;
  sessionId: string;
}

const issuer = 'consultorio';
const audience = 'consultorio-staff';

function tokenDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function lifetime(value: string, maxSeconds: number) {
  const match = /^(\d{1,8})([smhd])$/.exec(value);
  const scale: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  const seconds = match ? Number(match[1]) * scale[match[2]] : 0;
  if (seconds < 1 || seconds > maxSeconds) throw new Error('Vigencia de sesión inválida');
  return seconds;
}

function accessSecret() {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32 || secret.startsWith('CAMBIAR_') || secret === 'dev_access_secret_change_me_min_32_chars') {
    throw new Error('Configura JWT_ACCESS_SECRET con al menos 32 bytes aleatorios');
  }
  return secret;
}

function passwordInput(value: unknown): string {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > 256) {
    throw new BadRequestException('Contraseña inválida');
  }
  return value;
}

export function hashPassword(value: string) {
  return hash(value, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly repository: AuthRepository,
    private readonly audit: AuditoriaService,
    private readonly jwt: JwtService,
  ) {}

  async provisionInitialAdmin(email: string | undefined, fullName: string | undefined, password: unknown) {
    const normalizedEmail = email?.trim().toLowerCase();
    const name = fullName?.trim();
    const value = passwordInput(password);
    if (!normalizedEmail || normalizedEmail.length > 255 || !isEmail(normalizedEmail) ||
        !name || name.length > 180 || [...value].length < 15) {
      throw new BadRequestException('Configura un correo válido, un nombre y una contraseña de al menos 15 caracteres');
    }
    const user = await this.repository.provisionAdmin(normalizedEmail, name, await hashPassword(value));
    if (!user) throw new ConflictException('Ya existe una cuenta ADMIN');
    await this.audit.registrarAutenticacion('ADMIN_INICIAL_CREADO', user);
  }

  async requireActiveProfessional(id: string) {
    if (!await this.repository.professional(id)) throw new NotFoundException('Profesional activo no encontrado');
  }

  async login(email: unknown, password: unknown) {
    if (typeof email !== 'string' || email.length > 255 || !email.trim()) {
      throw new BadRequestException('Correo inválido');
    }
    const supplied = passwordInput(password);
    const normalizedEmail = email.trim().toLowerCase();
    let user = await this.repository.userByEmail(normalizedEmail);
    const eligible = user?.isActive && (!user.lockedUntil || user.lockedUntil <= new Date());
    const storedHash = eligible && user?.passwordHash.startsWith('$argon2id$')
      ? user.passwordHash
      : await (this.dummyHash ??= hashPassword(randomBytes(32).toString('hex')));
    const valid = await verify(storedHash, supplied);

    if (eligible && user && valid && storedHash === user.passwordHash) {
      const config = this.configuration();
      const refresh = this.newRefresh(config.refreshSeconds);
      const login = await this.repository.login(user, refresh.digest, refresh.expiresAt);
      if (login) {
        await this.audit.registrarAutenticacion('LOGIN_EXITOSO', login.user);
        return this.tokens(login, refresh.token, config);
      }
    } else if (eligible && user) {
      for (let attempt = 0; attempt < 8 && user?.isActive && (!user.lockedUntil || user.lockedUntil <= new Date()); attempt++) {
        if (await this.repository.recordFailure(user)) break;
        user = await this.repository.userByEmail(normalizedEmail);
      }
    }

    await this.audit.registrarAutenticacion('LOGIN_RECHAZADO', user ?? undefined);
    throw new UnauthorizedException('Credenciales inválidas');
  }

  async refresh(value: unknown) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
      await this.audit.registrarAutenticacion('REFRESH_RECHAZADO');
      throw new UnauthorizedException('Sesión inválida');
    }

    const config = this.configuration();
    const refresh = this.newRefresh(config.refreshSeconds);
    const login = await this.repository.rotate(tokenDigest(value), refresh.digest, refresh.expiresAt);
    if (!login) {
      await this.audit.registrarAutenticacion('REFRESH_RECHAZADO');
      throw new UnauthorizedException('Sesión inválida');
    }

    await this.audit.registrarAutenticacion('REFRESH_ROTADO', login.user);
    return this.tokens(login, refresh.token, config);
  }

  async authenticate(authorization?: string): Promise<StaffSession> {
    const bearer = /^Bearer ([^\s]+)$/i.exec(authorization ?? '');
    if (!bearer || bearer[1].length > 4096) throw new UnauthorizedException('Sesión inválida');
    const secret = accessSecret();
    let claims: { sub?: string; sid?: string };
    try {
      claims = await this.jwt.verifyAsync(bearer[1], { secret, issuer, audience, algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Sesión inválida');
    }

    if (!isUUID(claims.sub) || !isUUID(claims.sid)) throw new UnauthorizedException('Sesión inválida');
    const result = await this.repository.activeSession(claims.sid!, claims.sub!);
    if (!result) throw new UnauthorizedException('Sesión inválida');
    return { ...result.user, sessionId: claims.sid! };
  }

  async logout(actor: StaffSession) {
    await this.repository.revoke(actor.sessionId, actor.id);
    await this.audit.registrarAutenticacion('LOGOUT', actor);
  }

  async changePassword(actor: StaffSession, current: unknown, replacement: unknown) {
    const oldPassword = passwordInput(current);
    const newPassword = passwordInput(replacement);
    if ([...newPassword].length < 15 || newPassword === oldPassword) {
      throw new BadRequestException('La nueva contraseña debe ser distinta y tener al menos 15 caracteres');
    }

    const account = await this.repository.userPassword(actor.id);
    if (!account?.passwordHash.startsWith('$argon2id$') ||
        !await verify(account.passwordHash, oldPassword) ||
        !await this.repository.changePassword(actor.id, account.passwordHash, await hashPassword(newPassword))) {
      await this.audit.registrarAutenticacion('CAMBIO_PASSWORD_RECHAZADO', actor);
      throw new UnauthorizedException('Credenciales inválidas');
    }
    await this.audit.registrarAutenticacion('PASSWORD_CAMBIADO', actor);
  }

  private configuration() {
    return {
      secret: accessSecret(),
      accessSeconds: lifetime(process.env.JWT_ACCESS_EXPIRES_IN ?? '15m', 900),
      refreshSeconds: lifetime(process.env.JWT_REFRESH_EXPIRES_IN ?? '7d', 30 * 86400),
    };
  }

  private newRefresh(seconds: number) {
    const token = randomBytes(32).toString('base64url');
    return { token, digest: tokenDigest(token), expiresAt: new Date(Date.now() + seconds * 1000) };
  }

  private async tokens(login: { user: { id: string }; sessionId: string }, refreshToken: string,
    config: ReturnType<AuthService['configuration']>) {
    const accessToken = await this.jwt.signAsync({ sid: login.sessionId }, {
      subject: login.user.id, issuer, audience, secret: config.secret, algorithm: 'HS256', expiresIn: config.accessSeconds,
    });
    return { accessToken, refreshToken, expiresIn: config.accessSeconds };
  }
}
