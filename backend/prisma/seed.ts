import {
  DentitionType,
  Prisma,
  PrismaClient,
  ResourceType,
  Role,
  ToothSurface,
  TreatmentPlanItemStatus,
  TreatmentPlanStatus,
} from '@prisma/client';
import { hashPassword } from '../src/modules/auth-usuarios/auth.service';
import {
  TemplateSchemaDefinition,
  validateTemplateSchema,
} from '../src/modules/consultas/template-schema.validator';

const DEFAULT_DEV_PASSWORD = 'ConsultorioDev2026!';

interface SeedUserSpec {
  email: string;
  fullName: string;
  role: Role;
  specialty?: string;
  professionalLicense?: string;
}

const SEED_USERS: readonly SeedUserSpec[] = [
  {
    email: 'admin@consultorio.test',
    fullName: 'Dra. Elena Vargas Ficticia',
    role: Role.ADMIN,
  },
  {
    email: 'odontologo@consultorio.test',
    fullName: 'Dr. Mateo Rojas Ficticio',
    role: Role.ODONTOLOGO,
    specialty: 'Odontología General',
    professionalLicense: 'MAT-OD-9001',
  },
  {
    email: 'medico@consultorio.test',
    fullName: 'Dra. Valeria Mendoza Ficticia',
    role: Role.MEDICO,
    specialty: 'Medicina General',
    professionalLicense: 'MAT-MD-9002',
  },
  {
    email: 'recepcion@consultorio.test',
    fullName: 'Camila Flores Ficticia',
    role: Role.RECEPCION,
  },
];

const SEED_RESOURCES: readonly { name: string; type: ResourceType }[] = [
  { name: 'Sillón Odontológico 1', type: ResourceType.SILLON },
  { name: 'Sillón Odontológico 2', type: ResourceType.SILLON },
  { name: 'Consultorio Medicina 1', type: ResourceType.CONSULTORIO },
];

const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
const SCHEDULE_BLOCKS: readonly { startTime: string; endTime: string }[] = [
  { startTime: '08:30', endTime: '12:30' },
  { startTime: '14:30', endTime: '18:30' },
];

interface SeedTemplateSpec {
  specialtyCode: string;
  name: string;
  schemaJson: TemplateSchemaDefinition;
}

const SEED_TEMPLATES: readonly SeedTemplateSpec[] = [
  {
    specialtyCode: 'MEDICINA_GENERAL',
    name: 'Consulta de Medicina General (v1)',
    schemaJson: {
      sections: [
        {
          id: 'signos-vitales',
          title: 'Signos Vitales',
          fields: [
            {
              key: 'presionArterial',
              label: 'Presión Arterial (mmHg)',
              type: 'text',
              required: true,
            },
            {
              key: 'temperaturaC',
              label: 'Temperatura (°C)',
              type: 'number',
              required: false,
              min: 34,
              max: 43,
            },
            {
              key: 'frecuenciaCardiaca',
              label: 'Frecuencia Cardíaca (lpm)',
              type: 'number',
              required: false,
              min: 30,
              max: 240,
            },
          ],
        },
        {
          id: 'evaluacion-medica',
          title: 'Evaluación Clínica',
          fields: [
            {
              key: 'motivoConsulta',
              label: 'Motivo de consulta',
              type: 'textarea',
              required: true,
            },
            {
              key: 'impresionDiagnostica',
              label: 'Impresión diagnóstica',
              type: 'textarea',
              required: true,
            },
            {
              key: 'requiereControl',
              label: 'Requiere cita de control',
              type: 'boolean',
              required: false,
            },
          ],
        },
      ],
    },
  },
  {
    specialtyCode: 'ODONTOLOGIA_GENERAL',
    name: 'Consulta de Odontología General (v1)',
    schemaJson: {
      sections: [
        {
          id: 'anamnesis-dental',
          title: 'Anamnesis Odontológica',
          fields: [
            {
              key: 'motivoOdontologico',
              label: 'Motivo de consulta dental',
              type: 'textarea',
              required: true,
            },
            {
              key: 'nivelDolor',
              label: 'Escala de dolor (0-10)',
              type: 'number',
              required: true,
              min: 0,
              max: 10,
            },
            {
              key: 'higieneOral',
              label: 'Estado de higiene oral',
              type: 'select',
              required: true,
              options: ['BUENA', 'REGULAR', 'DEFICIENTE'],
            },
          ],
        },
        {
          id: 'hallazgos-clinicos',
          title: 'Hallazgos y Conducta',
          fields: [
            {
              key: 'sintomasReportados',
              label: 'Síntomas reportados',
              type: 'multiselect',
              required: false,
              options: [
                'SENSIBILIDAD_TERMICA',
                'SANGRADO_GINGIVAL',
                'DOLOR_MASTICACION',
                'HALITOSIS',
              ],
            },
            {
              key: 'planInmediato',
              label: 'Plan clínico inmediato',
              type: 'textarea',
              required: true,
            },
          ],
        },
      ],
    },
  },
  {
    specialtyCode: 'PEDIATRIA',
    name: 'Control Pediátrico General (v1)',
    schemaJson: {
      sections: [
        {
          id: 'antropometria',
          title: 'Antropometría Pediátrica',
          fields: [
            {
              key: 'pesoKg',
              label: 'Peso (kg)',
              type: 'number',
              required: true,
              min: 1,
              max: 150,
            },
            {
              key: 'tallaCm',
              label: 'Talla (cm)',
              type: 'number',
              required: true,
              min: 30,
              max: 220,
            },
            {
              key: 'esquemaVacunacionAlDia',
              label: 'Esquema de vacunación al día',
              type: 'boolean',
              required: true,
            },
          ],
        },
        {
          id: 'control-desarrollo',
          title: 'Control de Desarrollo',
          fields: [
            {
              key: 'fechaUltimoControl',
              label: 'Fecha de último control',
              type: 'date',
              required: false,
            },
            {
              key: 'observacionesPediatria',
              label: 'Observaciones y recomendaciones',
              type: 'textarea',
              required: true,
            },
          ],
        },
      ],
    },
  },
];

interface SeedPatientSpec {
  ci: string;
  firstName: string;
  lastName: string;
  birthDate: Date;
  sex: string;
  phone: string;
  email: string;
  address: string;
  medicalProfile: {
    allergies: string;
    chronicConditions: string;
    currentMedications: string;
    bloodType: string;
    notes: string;
  };
  odontogramSummary: string;
  odontogramEntries: readonly {
    toothCode: string;
    surface: ToothSurface;
    conditionCode: string;
    notes: string;
  }[];
}

const SEED_PATIENTS: readonly SeedPatientSpec[] = [
  {
    ci: '8451201',
    firstName: 'Sofía',
    lastName: 'Mamani Ficticia',
    birthDate: new Date('1994-05-14T00:00:00.000Z'),
    sex: 'F',
    phone: '71234501',
    email: 'sofia.mamani@consultorio.test',
    address: 'Av. 6 de Agosto Nro. 450, La Paz',
    medicalProfile: {
      allergies: 'Alergia leve a penicilina (dato ficticio)',
      chronicConditions: 'Ninguna declarada',
      currentMedications: 'Ninguna',
      bloodType: 'O+',
      notes: 'Perfil inicial ficticio para entorno de desarrollo.',
    },
    odontogramSummary: 'Evaluación odontológica inicial de desarrollo (datos ficticios).',
    odontogramEntries: [
      {
        toothCode: '16',
        surface: ToothSurface.OCLUSAL_INCISAL,
        conditionCode: 'CARIES',
        notes: 'Lesión cariosa oclusal grado II (ficticio)',
      },
      {
        toothCode: '21',
        surface: ToothSurface.VESTIBULAR,
        conditionCode: 'OBTURACION',
        notes: 'Restauración estética previa en buen estado (ficticio)',
      },
      {
        toothCode: '36',
        surface: ToothSurface.PIEZA_COMPLETA,
        conditionCode: 'ENDODONCIA',
        notes: 'Tratamiento de conducto concluido, requiere corona (ficticio)',
      },
    ],
  },
  {
    ci: '7329104',
    firstName: 'Carlos',
    lastName: 'Quispe Ficticio',
    birthDate: new Date('1988-11-03T00:00:00.000Z'),
    sex: 'M',
    phone: '71234502',
    email: 'carlos.quispe@consultorio.test',
    address: 'Calle Potosí Nro. 820, La Paz',
    medicalProfile: {
      allergies: 'Sin alergias medicamentosas conocidas',
      chronicConditions: 'Hipertensión arterial leve controlada (dato ficticio)',
      currentMedications: 'Losartán 50mg/día (dato ficticio)',
      bloodType: 'A+',
      notes: 'Perfil inicial ficticio para entorno de desarrollo.',
    },
    odontogramSummary: 'Evaluación dental periódica de desarrollo (datos ficticios).',
    odontogramEntries: [
      {
        toothCode: '16',
        surface: ToothSurface.OCLUSAL_INCISAL,
        conditionCode: 'OBTURACION',
        notes: 'Obturación de resina compuesta estable (ficticio)',
      },
      {
        toothCode: '21',
        surface: ToothSurface.OCLUSAL_INCISAL,
        conditionCode: 'FRACTURA',
        notes: 'Microfractura incisal sin compromiso pulpar (ficticio)',
      },
      {
        toothCode: '36',
        surface: ToothSurface.MESIAL,
        conditionCode: 'CARIES',
        notes: 'Caries interproximal mesial incipiente (ficticio)',
      },
    ],
  },
];

const INITIAL_TREATMENT_PLAN_TITLE = 'Plan de rehabilitación conservadora inicial (ficticio)';

function assertSafeEnvironment(): void {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEV_SEED !== 'true') {
    throw new Error(
      'Seed de desarrollo bloqueado en producción (NODE_ENV=production). ' +
        'Ejecuta este comando solo en desarrollo/pruebas o establece ALLOW_DEV_SEED=true explícitamente.',
    );
  }
}

async function seed(): Promise<void> {
  assertSafeEnvironment();

  const rawPassword = process.env.SEED_DEFAULT_PASSWORD ?? DEFAULT_DEV_PASSWORD;
  if ([...rawPassword].length < 15) {
    throw new Error('SEED_DEFAULT_PASSWORD debe tener al menos 15 caracteres.');
  }

  const prisma = new PrismaClient();

  try {
    await prisma.$connect();

    // 1. Usuarios ficticios (Argon2id real, idempotente por email)
    let cachedPasswordHash: string | null = null;
    const usersByRole = new Map<Role, { id: string; email: string }>();
    let createdUsers = 0;

    for (const spec of SEED_USERS) {
      const existing = await prisma.user.findUnique({ where: { email: spec.email } });
      if (existing) {
        usersByRole.set(spec.role, { id: existing.id, email: existing.email });
        continue;
      }

      if (!cachedPasswordHash) {
        cachedPasswordHash = await hashPassword(rawPassword);
      }

      const created = await prisma.user.create({
        data: {
          email: spec.email,
          passwordHash: cachedPasswordHash,
          fullName: spec.fullName,
          role: spec.role,
          specialty: spec.specialty ?? null,
          professionalLicense: spec.professionalLicense ?? null,
          isActive: true,
        },
      });
      usersByRole.set(spec.role, { id: created.id, email: created.email });
      createdUsers += 1;
    }

    const admin = usersByRole.get(Role.ADMIN)!;
    const odontologo = usersByRole.get(Role.ODONTOLOGO)!;
    const medico = usersByRole.get(Role.MEDICO)!;

    // 2. Recursos físicos (sillones y consultorio, idempotente por name único)
    let createdResources = 0;
    for (const resourceSpec of SEED_RESOURCES) {
      const existing = await prisma.resource.findUnique({ where: { name: resourceSpec.name } });
      if (!existing) {
        await prisma.resource.create({
          data: {
            name: resourceSpec.name,
            type: resourceSpec.type,
            isActive: true,
          },
        });
        createdResources += 1;
      }
    }

    // 3. Horarios laborales lunes a viernes (08:30-12:30 y 14:30-18:30) para odontólogo y médico
    let createdSchedules = 0;
    for (const professionalId of [odontologo.id, medico.id]) {
      for (const dayOfWeek of WEEKDAYS) {
        for (const block of SCHEDULE_BLOCKS) {
          const existing = await prisma.professionalSchedule.findFirst({
            where: {
              professionalId,
              dayOfWeek,
              startTime: block.startTime,
              endTime: block.endTime,
            },
          });
          if (!existing) {
            await prisma.professionalSchedule.create({
              data: {
                professionalId,
                dayOfWeek,
                startTime: block.startTime,
                endTime: block.endTime,
                isActive: true,
              },
            });
            createdSchedules += 1;
          }
        }
      }
    }

    // 4. Plantillas activas por especialidad (validadas con template-schema.validator.ts)
    let createdTemplates = 0;
    for (const tpl of SEED_TEMPLATES) {
      const validatedSchema = validateTemplateSchema(tpl.schemaJson);
      const existing = await prisma.specialtyTemplate.findUnique({
        where: {
          specialtyCode_versionNumber: {
            specialtyCode: tpl.specialtyCode,
            versionNumber: 1,
          },
        },
      });
      if (!existing) {
        await prisma.specialtyTemplate.create({
          data: {
            specialtyCode: tpl.specialtyCode,
            name: tpl.name,
            versionNumber: 1,
            isActive: true,
            schemaJson: validatedSchema as unknown as Prisma.InputJsonValue,
            createdById: admin.id,
          },
        });
        createdTemplates += 1;
      }
    }

    // 5. Pacientes ficticios + perfil médico v1 (append-only) + odontograma v1 (append-only)
    const seededPatients = new Map<string, { id: string; ci: string }>();
    let createdPatients = 0;
    let createdMedicalProfiles = 0;
    let createdOdontogramVersions = 0;

    for (const pSpec of SEED_PATIENTS) {
      let patient = await prisma.patient.findFirst({
        where: { ci: pSpec.ci, ciComplement: null },
      });
      if (!patient) {
        patient = await prisma.patient.create({
          data: {
            ci: pSpec.ci,
            ciComplement: null,
            firstName: pSpec.firstName,
            lastName: pSpec.lastName,
            birthDate: pSpec.birthDate,
            sex: pSpec.sex,
            phone: pSpec.phone,
            email: pSpec.email,
            address: pSpec.address,
            isActive: true,
          },
        });
        createdPatients += 1;
      }
      seededPatients.set(pSpec.ci, { id: patient.id, ci: pSpec.ci });

      // Perfil médico v1 (append-only: jamás UPDATE/DELETE)
      const existingProfile = await prisma.patientMedicalProfile.findUnique({
        where: {
          patientId_versionNumber: {
            patientId: patient.id,
            versionNumber: 1,
          },
        },
      });
      if (!existingProfile) {
        await prisma.patientMedicalProfile.create({
          data: {
            patientId: patient.id,
            versionNumber: 1,
            allergies: pSpec.medicalProfile.allergies,
            chronicConditions: pSpec.medicalProfile.chronicConditions,
            currentMedications: pSpec.medicalProfile.currentMedications,
            bloodType: pSpec.medicalProfile.bloodType,
            notes: pSpec.medicalProfile.notes,
            changeReason: 'Registro inicial de desarrollo (datos ficticios)',
            previousVersionId: null,
            createdById: medico.id,
          },
        });
        createdMedicalProfiles += 1;
      }

      // Odontograma v1 con piezas FDI 16, 21, 36 (append-only: jamás UPDATE/DELETE en versiones/entradas)
      let odontogram = await prisma.odontogram.findUnique({
        where: { patientId: patient.id },
      });
      if (!odontogram) {
        odontogram = await prisma.odontogram.create({
          data: {
            patientId: patient.id,
            currentVersionId: null,
          },
        });
      }

      const existingOdontoV1 = await prisma.odontogramVersion.findUnique({
        where: {
          odontogramId_versionNumber: {
            odontogramId: odontogram.id,
            versionNumber: 1,
          },
        },
      });
      if (!existingOdontoV1) {
        const version = await prisma.odontogramVersion.create({
          data: {
            odontogramId: odontogram.id,
            versionNumber: 1,
            previousVersionId: null,
            dentitionType: DentitionType.PERMANENTE,
            summaryNotes: pSpec.odontogramSummary,
            correctionReason: null,
            authorId: odontologo.id,
            toothEntries: {
              create: pSpec.odontogramEntries.map((entry) => ({
                toothCode: entry.toothCode,
                surface: entry.surface,
                conditionCode: entry.conditionCode,
                notes: entry.notes,
              })),
            },
          },
        });

        await prisma.odontogram.update({
          where: { id: odontogram.id },
          data: { currentVersionId: version.id },
        });
        createdOdontogramVersions += 1;
      }
    }

    // 6. Plan de tratamiento inicial con 2 ítems en BOB (idempotente por patientId + title)
    const sofia = seededPatients.get('8451201')!;
    let createdTreatmentPlans = 0;
    const existingPlan = await prisma.treatmentPlan.findFirst({
      where: {
        patientId: sofia.id,
        title: INITIAL_TREATMENT_PLAN_TITLE,
      },
    });
    if (!existingPlan) {
      await prisma.treatmentPlan.create({
        data: {
          patientId: sofia.id,
          authorId: odontologo.id,
          title: INITIAL_TREATMENT_PLAN_TITLE,
          status: TreatmentPlanStatus.PROPUESTO,
          items: {
            create: [
              {
                toothCode: '16',
                surface: ToothSurface.OCLUSAL_INCISAL,
                procedureName: 'Restauración con resina compuesta clase I',
                estimatedPriceBob: new Prisma.Decimal('220.00'),
                status: TreatmentPlanItemStatus.PROPUESTO,
              },
              {
                toothCode: '36',
                surface: ToothSurface.PIEZA_COMPLETA,
                procedureName: 'Corona de porcelana sobre pieza endodonciada',
                estimatedPriceBob: new Prisma.Decimal('680.00'),
                status: TreatmentPlanItemStatus.PROPUESTO,
              },
            ],
          },
        },
      });
      createdTreatmentPlans += 1;
    }

    console.info(
      [
        '[seed:dev] Datos ficticios aplicados de forma idempotente:',
        `usuarios nuevos=${createdUsers}`,
        `recursos nuevos=${createdResources}`,
        `horarios nuevos=${createdSchedules}`,
        `plantillas nuevas=${createdTemplates}`,
        `pacientes nuevos=${createdPatients}`,
        `perfiles médicos v1 nuevos=${createdMedicalProfiles}`,
        `odontogramas v1 nuevos=${createdOdontogramVersions}`,
        `planes de tratamiento nuevos=${createdTreatmentPlans}`,
      ].join(' | '),
    );
  } finally {
    await prisma.$disconnect();
  }
}

void seed().catch((error: unknown) => {
  console.error(
    '[seed:dev] Error ejecutando seed:',
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
});
