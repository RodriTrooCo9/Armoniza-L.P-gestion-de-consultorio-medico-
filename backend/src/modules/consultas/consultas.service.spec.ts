import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  AppendConsultationCorrectionInput,
  ConsultasRepository,
  ConsultationRecord,
  ConsultationVersionRecord,
  ConsultationWithCurrentVersionRecord,
  ConsultationWithTemplateRecord,
  CreateConsultationWithVersionInput,
  CreateTemplateVersionInput,
  FindTemplatesFilter,
  SpecialtyTemplateRecord,
} from './consultas.repository';
import { ConsultationActor, ConsultasService } from './consultas.service';
import {
  TemplateSchemaDefinition,
  validateAnswersAgainstSchema,
  validateTemplateSchema,
} from './template-schema.validator';

class InMemoryConsultasRepository {
  readonly templates = new Map<string, SpecialtyTemplateRecord>();
  readonly consultations = new Map<string, ConsultationRecord>();
  readonly versions: ConsultationVersionRecord[] = [];

  async findTemplates(filter: FindTemplatesFilter): Promise<SpecialtyTemplateRecord[]> {
    return Array.from(this.templates.values())
      .filter((t) => {
        if (filter.specialtyCode && t.specialtyCode !== filter.specialtyCode) return false;
        if (filter.isActive !== undefined && t.isActive !== filter.isActive) return false;
        return true;
      })
      .sort((a, b) => {
        const cmp = a.specialtyCode.localeCompare(b.specialtyCode);
        return cmp !== 0 ? cmp : b.versionNumber - a.versionNumber;
      });
  }

  async findTemplateById(templateId: string): Promise<SpecialtyTemplateRecord | null> {
    return this.templates.get(templateId) ?? null;
  }

  async createTemplateVersion(
    input: CreateTemplateVersionInput,
  ): Promise<SpecialtyTemplateRecord> {
    const existingForSpecialty = Array.from(this.templates.values()).filter(
      (t) => t.specialtyCode === input.specialtyCode,
    );
    const maxVersion = existingForSpecialty.reduce(
      (max, t) => Math.max(max, t.versionNumber),
      0,
    );

    const record: SpecialtyTemplateRecord = {
      id: randomUUID(),
      specialtyCode: input.specialtyCode,
      name: input.name,
      versionNumber: maxVersion + 1,
      isActive: input.isActive,
      schemaJson: structuredClone(input.schemaJson) as unknown as Prisma.JsonValue,
      createdById: input.createdById,
      createdAt: new Date(),
    };

    this.templates.set(record.id, record);
    return record;
  }

  async updateTemplateStatus(
    templateId: string,
    isActive: boolean,
  ): Promise<SpecialtyTemplateRecord> {
    const existing = this.templates.get(templateId);
    if (!existing) {
      throw new Error('Template not found');
    }
    const updated: SpecialtyTemplateRecord = { ...existing, isActive };
    this.templates.set(templateId, updated);
    return updated;
  }

  async findConsultationsByPatientId(
    patientId: string,
  ): Promise<ConsultationWithCurrentVersionRecord[]> {
    return Array.from(this.consultations.values())
      .filter((c) => c.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((consultation) => {
        const template = this.templates.get(consultation.templateId)!;
        const consultationVersions = this.versions
          .filter((v) => v.consultationId === consultation.id)
          .sort((a, b) => b.versionNumber - a.versionNumber);

        return {
          ...consultation,
          template: {
            id: template.id,
            specialtyCode: template.specialtyCode,
            name: template.name,
            versionNumber: template.versionNumber,
            isActive: template.isActive,
          },
          versionCount: consultationVersions.length,
          currentVersion: consultationVersions[0] ?? null,
        };
      });
  }

  async findConsultationByIdWithTemplate(
    consultationId: string,
  ): Promise<ConsultationWithTemplateRecord | null> {
    const consultation = this.consultations.get(consultationId);
    if (!consultation) return null;
    const template = this.templates.get(consultation.templateId);
    if (!template) return null;
    return { ...consultation, template };
  }

  async findVersionsByConsultationId(
    consultationId: string,
  ): Promise<ConsultationVersionRecord[]> {
    return this.versions
      .filter((v) => v.consultationId === consultationId)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async createConsultationWithFirstVersion(
    input: CreateConsultationWithVersionInput,
  ): Promise<ConsultationWithCurrentVersionRecord> {
    const template = this.templates.get(input.templateId)!;
    const now = new Date();
    const consultationId = randomUUID();
    const versionId = randomUUID();

    const version: ConsultationVersionRecord = {
      id: versionId,
      consultationId,
      versionNumber: 1,
      previousVersionId: null,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: null,
      authorId: input.authorId,
      createdAt: now,
    };

    const consultation: ConsultationRecord = {
      id: consultationId,
      patientId: input.patientId,
      appointmentId: input.appointmentId,
      templateId: input.templateId,
      currentVersionId: versionId,
      createdAt: now,
    };

    this.consultations.set(consultationId, consultation);
    this.versions.push(version);

    return {
      ...consultation,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: 1,
      currentVersion: version,
    };
  }

  async appendCorrectionVersion(
    input: AppendConsultationCorrectionInput,
  ): Promise<ConsultationWithCurrentVersionRecord | null> {
    const existing = this.consultations.get(input.consultationId);
    if (!existing) return null;

    const latest = this.versions
      .filter((v) => v.consultationId === input.consultationId)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!latest) return null;

    const version: ConsultationVersionRecord = {
      id: randomUUID(),
      consultationId: input.consultationId,
      versionNumber: latest.versionNumber + 1,
      previousVersionId: latest.id,
      answersJson: structuredClone(input.answersJson) as Prisma.JsonValue,
      correctionReason: input.correctionReason,
      authorId: input.authorId,
      createdAt: new Date(),
    };

    this.versions.push(version);

    const updatedConsultation: ConsultationRecord = {
      ...existing,
      currentVersionId: version.id,
    };
    this.consultations.set(existing.id, updatedConsultation);

    const template = this.templates.get(existing.templateId)!;

    return {
      ...updatedConsultation,
      template: {
        id: template.id,
        specialtyCode: template.specialtyCode,
        name: template.name,
        versionNumber: template.versionNumber,
        isActive: template.isActive,
      },
      versionCount: version.versionNumber,
      currentVersion: version,
    };
  }
}

const MEDICINA_V1_SCHEMA: TemplateSchemaDefinition = {
  sections: [
    {
      id: 'signos-vitales',
      title: 'Signos Vitales',
      fields: [
        {
          key: 'presionArterial',
          label: 'Presión Arterial',
          type: 'text',
          required: true,
        },
        {
          key: 'temperaturaC',
          label: 'Temperatura (°C)',
          type: 'number',
          required: true,
          min: 34,
          max: 43,
        },
        {
          key: 'fechaInicioSintomas',
          label: 'Fecha Inicio Síntomas',
          type: 'date',
          required: false,
        },
        {
          key: 'fiebrePersistente',
          label: 'Fiebre Persistente',
          type: 'boolean',
          required: true,
        },
      ],
    },
    {
      id: 'evaluacion',
      title: 'Evaluación Clínica',
      fields: [
        {
          key: 'nivelDolor',
          label: 'Nivel de Dolor',
          type: 'select',
          required: true,
          options: ['LEVE', 'MODERADO', 'SEVERO'],
        },
        {
          key: 'sintomasAsociados',
          label: 'Síntomas Asociados',
          type: 'multiselect',
          required: false,
          options: ['CEFALEA', 'NAUSEAS', 'TOS', 'FATIGA'],
        },
        {
          key: 'observaciones',
          label: 'Observaciones',
          type: 'textarea',
          required: false,
        },
      ],
    },
  ],
};

const MEDICINA_V2_SCHEMA: TemplateSchemaDefinition = {
  sections: [
    ...MEDICINA_V1_SCHEMA.sections,
    {
      id: 'oximetria',
      title: 'Oximetría',
      fields: [
        {
          key: 'saturacionOxigeno',
          label: 'Saturación O2 (%)',
          type: 'number',
          required: true,
          min: 50,
          max: 100,
        },
      ],
    },
  ],
};

describe('ConsultasService y TemplateSchemaValidator (RF-21..RF-23, CU-06)', () => {
  let repo: InMemoryConsultasRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: {
    registrarEvento: jest.Mock;
    registrarAccesoClinico: jest.Mock;
  };
  let service: ConsultasService;

  const adminActor: ConsultationActor = {
    id: '20000000-0000-4000-8000-000000000001',
    role: Role.ADMIN,
  };
  const medicoActor: ConsultationActor = {
    id: '20000000-0000-4000-8000-000000000002',
    role: Role.MEDICO,
  };
  const odontologoActor: ConsultationActor = {
    id: '20000000-0000-4000-8000-000000000003',
    role: Role.ODONTOLOGO,
  };
  const recepcionActor: ConsultationActor = {
    id: '20000000-0000-4000-8000-000000000004',
    role: Role.RECEPCION,
  };

  const patientId = '40000000-0000-4000-8000-000000000401';
  const appointmentId = '50000000-0000-4000-8000-000000000501';

  beforeEach(() => {
    repo = new InMemoryConsultasRepository();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
      registrarAccesoClinico: jest.fn().mockResolvedValue(undefined),
    };

    service = new ConsultasService(
      repo as unknown as ConsultasRepository,
      pacientesMock as never,
      auditMock as never,
    );
  });

  describe('Validación de definiciones de plantillas (RF-21)', () => {
    it('rechaza secciones vacías, claves duplicadas, select sin options y rangos min > max', () => {
      expect(() => validateTemplateSchema({ sections: [] })).toThrow(BadRequestException);

      try {
        validateTemplateSchema({
          sections: [
            {
              id: 'sec-1',
              title: 'Sección 1',
              fields: [
                { key: 'campoDup', label: 'A', type: 'text', required: true },
                { key: 'sinOpciones', label: 'B', type: 'select', required: true },
                { key: 'rangoInvalido', label: 'C', type: 'number', required: false, min: 50, max: 10 },
              ],
            },
            {
              id: 'sec-2',
              title: 'Sección 2',
              fields: [
                { key: 'campoDup', label: 'A duplicado', type: 'textarea', required: false },
              ],
            },
          ],
        });
        fail('Debía lanzar BadRequestException');
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const response = (err as BadRequestException).getResponse() as {
          errors: Array<{ field: string; code: string }>;
        };
        const codes = response.errors.map((e) => e.code);
        expect(codes).toContain('DUPLICATE_FIELD_KEY');
        expect(codes).toContain('OPTIONS_REQUIRED');
        expect(codes).toContain('INVALID_RANGE');
      }
    });

    it('versiona plantillas v1 -> v2 sin sobrescribir la versión previa y audita creación/estado', async () => {
      const v1 = await service.createTemplate(adminActor, {
        specialtyCode: 'medicina_general',
        name: 'Medicina General v1',
        schemaJson: MEDICINA_V1_SCHEMA,
      });

      expect(v1.specialtyCode).toBe('MEDICINA_GENERAL');
      expect(v1.versionNumber).toBe(1);
      expect(v1.isActive).toBe(true);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_TEMPLATE_CREATED',
          module: 'consultas',
          resourceType: 'SPECIALTY_TEMPLATE',
          resourceId: v1.id,
        }),
      );

      const v2 = await service.createTemplate(adminActor, {
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Medicina General v2',
        schemaJson: MEDICINA_V2_SCHEMA,
      });

      expect(v2.versionNumber).toBe(2);
      expect(v2.id).not.toBe(v1.id);
      // v1 permanece intacta
      expect(repo.templates.get(v1.id)?.versionNumber).toBe(1);
      expect(repo.templates.get(v1.id)?.schemaJson).toEqual(MEDICINA_V1_SCHEMA);

      const toggled = await service.updateTemplateStatus(adminActor, v1.id, {
        isActive: false,
      });
      expect(toggled.isActive).toBe(false);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_TEMPLATE_STATUS_UPDATED',
          resourceId: v1.id,
          metadata: expect.objectContaining({
            previousIsActive: true,
            isActive: false,
          }),
        }),
      );

      const onlyActive = await service.listTemplates(medicoActor, {
        specialtyCode: 'medicina_general',
        isActive: true,
      });
      expect(onlyActive).toHaveLength(1);
      expect(onlyActive[0].id).toBe(v2.id);
    });
  });

  describe('Validación dinámica de respuestas en backend (RF-22, CU-06)', () => {
    it('rechaza con 400 BadRequest y detalle por campo cuando falta campo obligatorio, tipo inválido, rango o clave desconocida', () => {
      try {
        validateAnswersAgainstSchema(MEDICINA_V1_SCHEMA, {
          // falta presionArterial (REQUIRED)
          temperaturaC: 45, // MAX_VALUE (> 43)
          fechaInicioSintomas: '2026-02-30', // INVALID_DATE
          fiebrePersistente: 'si', // INVALID_TYPE (boolean)
          nivelDolor: 'EXTREMO', // INVALID_OPTION
          sintomasAsociados: ['CEFALEA', 'INVENTADO'], // INVALID_OPTION
          campoNoAutorizado: 'valor-extra', // UNKNOWN_FIELD
        });
        fail('Debía lanzar BadRequestException');
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const response = (err as BadRequestException).getResponse() as {
          errors: Array<{ field: string; code: string }>;
        };

        expect(response.errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ field: 'presionArterial', code: 'REQUIRED' }),
            expect.objectContaining({ field: 'temperaturaC', code: 'MAX_VALUE' }),
            expect.objectContaining({ field: 'fechaInicioSintomas', code: 'INVALID_DATE' }),
            expect.objectContaining({ field: 'fiebrePersistente', code: 'INVALID_TYPE' }),
            expect.objectContaining({ field: 'nivelDolor', code: 'INVALID_OPTION' }),
            expect.objectContaining({ field: 'sintomasAsociados', code: 'INVALID_OPTION' }),
            expect.objectContaining({ field: 'campoNoAutorizado', code: 'UNKNOWN_FIELD' }),
          ]),
        );
      }
    });

    it('rechaza crear consulta con plantilla inactiva o paciente inactivo', async () => {
      const inactiveTemplate = await service.createTemplate(adminActor, {
        specialtyCode: 'PEDIATRIA',
        name: 'Pediatría Ficticia',
        isActive: false,
        schemaJson: MEDICINA_V1_SCHEMA,
      });

      await expect(
        service.createConsultation(medicoActor, {
          patientId,
          templateId: inactiveTemplate.id,
          answersJson: {
            presionArterial: '110/70',
            temperaturaC: 36.8,
            fiebrePersistente: false,
            nivelDolor: 'LEVE',
          },
        }),
      ).rejects.toThrow(BadRequestException);

      pacientesMock.requireActive.mockRejectedValueOnce(
        new NotFoundException('Paciente no encontrado o inactivo'),
      );

      await expect(
        service.createConsultation(medicoActor, {
          patientId,
          templateId: inactiveTemplate.id,
          answersJson: {
            presionArterial: '110/70',
            temperaturaC: 36.8,
            fiebrePersistente: false,
            nivelDolor: 'LEVE',
          },
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Preservación de v1 tras publicar v2 y correcciones append-only (RF-23, CU-06)', () => {
    it('conserva consulta creada con plantilla v1 intacta y corregible contra esquema v1 tras publicar v2 y desactivar v1', async () => {
      // 1. ADMIN crea plantilla v1
      const templateV1 = await service.createTemplate(adminActor, {
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Medicina General v1',
        schemaJson: MEDICINA_V1_SCHEMA,
      });

      // 2. MEDICO crea consulta con plantilla v1
      const created = await service.createConsultation(medicoActor, {
        patientId,
        appointmentId,
        templateId: templateV1.id,
        answersJson: {
          presionArterial: '125/82',
          temperaturaC: 37.2,
          fechaInicioSintomas: '2026-04-10',
          fiebrePersistente: false,
          nivelDolor: 'LEVE',
          sintomasAsociados: ['CEFALEA', 'FATIGA'],
          observaciones: 'Control preventivo ficticio en La Paz.',
        },
      });

      expect(created.template.versionNumber).toBe(1);
      expect(created.template.specialtyCode).toBe('MEDICINA_GENERAL');
      expect(created.versionCount).toBe(1);
      expect(created.currentVersion?.versionNumber).toBe(1);
      expect(created.currentVersionId).toBe(created.currentVersion?.id);
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_CREATED',
          module: 'consultas',
          resourceId: created.id,
          patientId,
        }),
      );

      // 3. ADMIN publica plantilla v2 con nuevo campo obligatorio `saturacionOxigeno` y desactiva v1
      const templateV2 = await service.createTemplate(adminActor, {
        specialtyCode: 'MEDICINA_GENERAL',
        name: 'Medicina General v2',
        schemaJson: MEDICINA_V2_SCHEMA,
      });
      await service.updateTemplateStatus(adminActor, templateV1.id, { isActive: false });
      expect(templateV2.versionNumber).toBe(2);

      // 4. Consulta v1 no acepta el campo de v2 durante corrección (se valida contra plantilla ORIGINAL v1)
      await expect(
        service.createCorrection(medicoActor, created.id, {
          correctionReason: 'Intento con campo de v2',
          answersJson: {
            presionArterial: '120/80',
            temperaturaC: 36.8,
            fiebrePersistente: false,
            nivelDolor: 'LEVE',
            saturacionOxigeno: 96,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // 5. Corrección válida contra esquema ORIGINAL v1 crea versión 2 enlazada a versión 1
      const corrected = await service.createCorrection(odontologoActor, created.id, {
        correctionReason: 'Segunda medición en reposo actualiza presión arterial',
        answersJson: {
          presionArterial: '118/76',
          temperaturaC: 36.7,
          fechaInicioSintomas: '2026-04-10',
          fiebrePersistente: false,
          nivelDolor: 'LEVE',
          sintomasAsociados: ['CEFALEA'],
          observaciones: 'Presión normalizada en reposo.',
        },
      });

      expect(corrected.templateId).toBe(templateV1.id);
      expect(corrected.template.versionNumber).toBe(1);
      expect(corrected.versionCount).toBe(2);
      expect(corrected.currentVersion?.versionNumber).toBe(2);
      expect(corrected.currentVersion?.previousVersionId).toBe(created.currentVersion?.id);
      expect(corrected.currentVersion?.correctionReason).toBe(
        'Segunda medición en reposo actualiza presión arterial',
      );
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_CORRECTED',
          module: 'consultas',
          resourceId: created.id,
          patientId,
        }),
      );

      // 6. Historial devuelve v1 intacta y v2 ordenada ascendentemente y audita CONSULTATION_HISTORY_READ
      const history = await service.getConsultationVersions(medicoActor, created.id);
      expect(history.template.versionNumber).toBe(1);
      expect(history.versions).toHaveLength(2);
      expect(history.versions[0].versionNumber).toBe(1);
      expect(history.versions[0].answersJson).toEqual(
        expect.objectContaining({ presionArterial: '125/82' }),
      );
      expect(history.versions[1].versionNumber).toBe(2);
      expect(history.versions[1].answersJson).toEqual(
        expect.objectContaining({ presionArterial: '118/76' }),
      );
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_HISTORY_READ',
          resourceId: created.id,
          patientId,
        }),
      );

      // 7. Listado por paciente devuelve metadata exacta de plantilla v1 y audita CONSULTATION_READ
      const list = await service.listPatientConsultations(medicoActor, patientId);
      expect(list).toHaveLength(1);
      expect(list[0].template.versionNumber).toBe(1);
      expect(list[0].currentVersion?.versionNumber).toBe(2);
      expect(auditMock.registrarAccesoClinico).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONSULTATION_READ',
          module: 'consultas',
          patientId,
        }),
      );
    });
  });

  describe('Aislamiento RBAC y estructura append-only del repositorio', () => {
    it('bloquea en Service a RECEPCION en plantillas/consultas y a ADMIN en datos clínicos de consultas', async () => {
      const fakeId = randomUUID();

      await expect(service.listTemplates(recepcionActor, {})).rejects.toThrow(ForbiddenException);
      await expect(
        service.createTemplate(medicoActor, {
          specialtyCode: 'ORTODONCIA',
          name: 'Ortodoncia',
          schemaJson: MEDICINA_V1_SCHEMA,
        }),
      ).rejects.toThrow(ForbiddenException);

      for (const actor of [recepcionActor, adminActor]) {
        await expect(service.listPatientConsultations(actor, patientId)).rejects.toThrow(
          ForbiddenException,
        );
        await expect(service.getConsultationVersions(actor, fakeId)).rejects.toThrow(
          ForbiddenException,
        );
        await expect(
          service.createConsultation(actor, {
            patientId,
            templateId: fakeId,
            answersJson: {},
          }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
          service.createCorrection(actor, fakeId, {
            correctionReason: 'Bloqueado',
            answersJson: {},
          }),
        ).rejects.toThrow(ForbiddenException);
      }
    });

    it('garantiza que ConsultasRepository no expone métodos de borrado ni actualización sobre consultation_versions', () => {
      const repoMethods = Object.getOwnPropertyNames(ConsultasRepository.prototype).filter(
        (name) => name !== 'constructor',
      );

      const forbiddenNames = repoMethods.filter((name) =>
        /(delete|remove|destroy|updateVersion|updateConsultationVersion|overwrite)/i.test(name),
      );
      expect(forbiddenNames).toEqual([]);
    });
  });
});
