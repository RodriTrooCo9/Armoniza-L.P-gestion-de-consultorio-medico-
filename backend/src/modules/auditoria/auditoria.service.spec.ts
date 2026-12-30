import { BadRequestException } from '@nestjs/common';
import { AuditoriaRepository } from './auditoria.repository';
import { AuditoriaService } from './auditoria.service';

describe('AuditoriaService (Fase 4 — append-only)', () => {
  it('redacta campos sensibles antes de persistir en audit_logs', async () => {
    const repo = {
      append: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditoriaRepository;

    const service = new AuditoriaService(repo);
    await service.registrarEvento({
      action: 'ODONTOGRAMA_ACTUALIZADO',
      module: 'odontologia',
      resourceType: 'ODONTOGRAM_VERSION',
      patientId: '55555555-5555-4555-8555-555555555555',
      actor: { id: '11111111-1111-4111-8111-111111111111', role: 'ODONTOLOGO' },
      metadata: {
        toothCode: '16',
        password: 'no-debe-guardarse',
        nested: {
          refreshToken: 'secreto',
          surface: 'OCLUSAL_INCISAL',
        },
      },
    });

    expect(repo.append).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ODONTOGRAMA_ACTUALIZADO',
        module: 'odontologia',
        metadataJson: {
          toothCode: '16',
          password: '[REDACTED]',
          nested: {
            refreshToken: '[REDACTED]',
            surface: 'OCLUSAL_INCISAL',
          },
        },
      }),
    );
  });

  it('rechaza rangos de fechas invertidos y limita el tamaño de página a 200', async () => {
    const repo = {
      findMany: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    } as unknown as AuditoriaRepository;

    const service = new AuditoriaService(repo);

    await expect(
      service.consultar({
        from: '2026-12-31T00:00:00Z',
        to: '2026-01-01T00:00:00Z',
      }),
    ).rejects.toThrow(BadRequestException);

    const res = await service.consultar({ limit: 500, offset: 0, module: 'odontologia' });
    expect(res.limit).toBe(200);
    expect(repo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'odontologia',
        limit: 200,
        offset: 0,
      }),
    );
  });

  it('el repositorio no expone métodos update ni delete (append-only)', () => {
    const proto = AuditoriaRepository.prototype as unknown as Record<string, unknown>;
    expect(proto.update).toBeUndefined();
    expect(proto.delete).toBeUndefined();
    expect(proto.remove).toBeUndefined();
  });
});
