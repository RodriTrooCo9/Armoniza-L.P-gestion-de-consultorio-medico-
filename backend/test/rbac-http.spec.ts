import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request = require('supertest');
import { AuditoriaModule } from '../src/modules/auditoria/auditoria.module';
import { AuthModule, StaffAuthGuard } from '../src/modules/auth-usuarios/auth-usuarios.module';
import { AuthService, StaffSession } from '../src/modules/auth-usuarios/auth.service';
import { UsersRepository } from '../src/modules/auth-usuarios/users.repository';
import { AuditoriaRepository } from '../src/modules/auditoria/auditoria.repository';
import { PermissionsGuard, RolesGuard } from '../src/platform/auth/rbac.guards';
import { PrismaService } from '../src/platform/prisma/prisma.service';

describe('Seguridad HTTP RBAC — Auth, Usuarios y Auditoría (Fase 4)', () => {
  let app: INestApplication;

  const sessionsByToken: Record<string, StaffSession> = {
    'token-admin': {
      id: '11111111-1111-4111-8111-111111111111',
      role: Role.ADMIN,
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    },
    'token-odonto': {
      id: '22222222-2222-4222-8222-222222222222',
      role: Role.ODONTOLOGO,
      sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    },
    'token-medico': {
      id: '33333333-3333-4333-8333-333333333333',
      role: Role.MEDICO,
      sessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    },
    'token-recepcion': {
      id: '44444444-4444-4444-8444-444444444444',
      role: Role.RECEPCION,
      sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    },
  };

  beforeAll(async () => {
    const authServiceMock = {
      authenticate: jest.fn(async (authHeader?: string) => {
        const token = authHeader?.replace(/^Bearer\s+/i, '') ?? '';
        const session = sessionsByToken[token];
        if (!session) {
          const { UnauthorizedException } = await import('@nestjs/common');
          throw new UnauthorizedException('Sesión inválida');
        }
        return session;
      }),
    };

    const usersRepoMock = {
      findAll: jest.fn().mockResolvedValue([]),
      findById: jest.fn(async (id: string) => {
        const found = Object.values(sessionsByToken).find((s) => s.id === id);
        if (!found) return null;
        return {
          id: found.id,
          email: `${found.role.toLowerCase()}@consultorio.test`,
          fullName: `Usuario ${found.role} Ficticio`,
          role: found.role,
          specialty: null,
          professionalLicense: null,
          isActive: true,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        };
      }),
    };

    const auditRepoMock = {
      append: jest.fn().mockResolvedValue(undefined),
      findMany: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AuditoriaModule, AuthModule],
      providers: [
        { provide: APP_GUARD, useExisting: StaffAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(AuthService)
      .useValue(authServiceMock)
      .overrideProvider(UsersRepository)
      .useValue(usersRepoMock)
      .overrideProvider(AuditoriaRepository)
      .useValue(auditRepoMock)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rechaza con 401 si no hay token en /usuarios, /auditoria y /auth/me', async () => {
    await request(app.getHttpServer()).get('/api/v1/usuarios').expect(401);
    await request(app.getHttpServer()).get('/api/v1/auditoria').expect(401);
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
  });

  it('bloquea con 403 Forbidden el acceso a /auditoria y /usuarios para RECEPCION, MEDICO y ODONTOLOGO', async () => {
    for (const token of ['token-recepcion', 'token-medico', 'token-odonto']) {
      await request(app.getHttpServer())
        .get('/api/v1/auditoria')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/usuarios')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }

    await request(app.getHttpServer())
      .get('/api/v1/auditoria')
      .set('Authorization', 'Bearer token-admin')
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/usuarios')
      .set('Authorization', 'Bearer token-admin')
      .expect(200);
  });

  it('GET /api/v1/auth/me refleja correctamente capacidades de observación vs edición del odontograma', async () => {
    const odontoRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer token-odonto')
      .expect(200);
    expect(odontoRes.body.capabilities.canReadOdontogram).toBe(true);
    expect(odontoRes.body.capabilities.canModifyOdontogram).toBe(true);

    const medicoRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer token-medico')
      .expect(200);
    expect(medicoRes.body.capabilities.canReadOdontogram).toBe(true);
    expect(medicoRes.body.capabilities.canModifyOdontogram).toBe(false);

    const recepRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer token-recepcion')
      .expect(200);
    expect(recepRes.body.capabilities.canReadOdontogram).toBe(false);
    expect(recepRes.body.capabilities.canModifyOdontogram).toBe(false);
    expect(recepRes.body.capabilities.canReadClinicalRecords).toBe(false);
  });
});
