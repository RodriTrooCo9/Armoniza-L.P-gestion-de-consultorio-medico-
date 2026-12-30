import { BadRequestException, ConflictException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { verify } from 'argon2';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { StaffSession } from './auth.service';
import { SafeUser, UsersRepository } from './users.repository';
import { UsersService } from './users.service';

describe('UsersService (Fase 4)', () => {
  const adminActor: StaffSession = {
    id: '11111111-1111-4111-8111-111111111111',
    role: Role.ADMIN,
    sessionId: '22222222-2222-4222-8222-222222222222',
  };

  function makeSafeUser(overrides: Partial<SafeUser> = {}): SafeUser {
    return {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'dra.ficticia@consultorio.test',
      fullName: 'Dra. Ana Ficticia',
      role: Role.ODONTOLOGO,
      specialty: 'Odontología General',
      professionalLicense: 'MAT-001',
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    };
  }

  it('crea un usuario con hash Argon2id y registra evento en auditoría', async () => {
    let savedHash = '';
    const repo = {
      findByEmail: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async (data) => {
        savedHash = data.passwordHash;
        return makeSafeUser({ email: data.email, fullName: data.fullName, role: data.role });
      }),
    } as unknown as UsersRepository;

    const audit = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditoriaService;

    const service = new UsersService(repo, audit);
    const created = await service.createUser(adminActor, {
      email: '  Dra.Ficticia@Consultorio.Test ',
      fullName: 'Dra. Ana Ficticia',
      password: 'ClaveFicticiaSegura2026!',
      role: Role.ODONTOLOGO,
    });

    expect(created.email).toBe('dra.ficticia@consultorio.test');
    expect((created as unknown as Record<string, unknown>).passwordHash).toBeUndefined();
    expect(savedHash.startsWith('$argon2id$')).toBe(true);
    expect(await verify(savedHash, 'ClaveFicticiaSegura2026!')).toBe(true);
    expect(audit.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USUARIO_CREADO',
        module: 'auth-usuarios',
        resourceType: 'USER',
        resourceId: created.id,
      }),
    );
  });

  it('rechaza correo duplicado con ConflictException', async () => {
    const repo = {
      findByEmail: jest.fn().mockResolvedValue({ id: 'existing-id' }),
    } as unknown as UsersRepository;
    const audit = { registrarEvento: jest.fn() } as unknown as AuditoriaService;

    const service = new UsersService(repo, audit);
    await expect(
      service.createUser(adminActor, {
        email: 'duplicado@consultorio.test',
        fullName: 'Persona Ficticia',
        password: 'ClaveFicticiaSegura2026!',
        role: Role.RECEPCION,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('revoca sesiones activas y audita cuando cambia el rol o se desactiva un usuario', async () => {
    const target = makeSafeUser({ role: Role.RECEPCION, isActive: true });
    const repo = {
      findById: jest.fn().mockResolvedValue(target),
      updateWithSessionPolicy: jest
        .fn()
        .mockResolvedValue(makeSafeUser({ role: Role.RECEPCION, isActive: false })),
    } as unknown as UsersRepository;
    const audit = { registrarEvento: jest.fn().mockResolvedValue(undefined) } as unknown as AuditoriaService;

    const service = new UsersService(repo, audit);
    const updated = await service.updateUser(adminActor, target.id, { isActive: false });

    expect(updated.isActive).toBe(false);
    expect(repo.updateWithSessionPolicy).toHaveBeenCalledWith(
      target.id,
      expect.objectContaining({ isActive: false }),
      true,
    );
    expect(audit.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USUARIO_DESACTIVADO',
        metadata: expect.objectContaining({ sessionsRevoked: true }),
      }),
    );
  });

  it('impide que un ADMIN se desactive a sí mismo o deje el sistema sin admins activos', async () => {
    const selfAdmin = makeSafeUser({ id: adminActor.id, role: Role.ADMIN, isActive: true });
    const otherAdmin = makeSafeUser({ id: '44444444-4444-4444-8444-444444444444', role: Role.ADMIN, isActive: true });

    const repo = {
      findById: jest.fn().mockResolvedValueOnce(selfAdmin).mockResolvedValueOnce(otherAdmin),
      countActiveAdmins: jest.fn().mockResolvedValue(1),
    } as unknown as UsersRepository;
    const audit = { registrarEvento: jest.fn() } as unknown as AuditoriaService;

    const service = new UsersService(repo, audit);

    await expect(
      service.updateUser(adminActor, adminActor.id, { isActive: false }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateUser(adminActor, otherAdmin.id, { role: Role.RECEPCION }),
    ).rejects.toThrow(ConflictException);
  });

  it('getMyProfile devuelve permisos y capacidades de odontograma según el rol', async () => {
    const repo = {
      findById: jest.fn().mockResolvedValue(makeSafeUser({ role: Role.MEDICO })),
    } as unknown as UsersRepository;
    const audit = { registrarEvento: jest.fn() } as unknown as AuditoriaService;

    const service = new UsersService(repo, audit);
    const profile = await service.getMyProfile({
      id: '33333333-3333-4333-8333-333333333333',
      role: Role.MEDICO,
      sessionId: '22222222-2222-4222-8222-222222222222',
    });

    expect(profile.capabilities.canReadOdontogram).toBe(true);
    expect(profile.capabilities.canModifyOdontogram).toBe(false);
    expect(profile.capabilities.canReadAudit).toBe(false);
  });
});
