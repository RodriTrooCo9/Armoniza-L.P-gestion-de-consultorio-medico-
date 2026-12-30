import { http, HttpResponse } from 'msw';

/**
 * Datos 100% ficticios para simulación de API con MSW (sin PHI real).
 */
export const FICTITIOUS_PATIENT_ID = '00000000-0000-4000-8000-000000000901';
export const FICTITIOUS_ODONTOGRAM_ID = '00000000-0000-4000-8000-000000000951';

export const sanitizedReadOnlyObservationPayload = {
  mode: 'READ_ONLY' as const,
  canEdit: false as const,
  patientId: FICTITIOUS_PATIENT_ID,
  patientLabel: 'Paciente Ficticio Observación (CI 0000901-LP)',
  odontogramId: FICTITIOUS_ODONTOGRAM_ID,
  expiresAt: '2026-12-31T23:59:00.000Z',
  currentVersion: {
    id: '00000000-0000-4000-8000-000000000962',
    versionNumber: 2,
    dentitionType: 'PERMANENTE' as const,
    createdAt: '2026-04-10T15:00:00.000Z',
    toothEntries: [
      {
        id: 'msw-entry-16-o',
        toothCode: '16',
        surface: 'OCLUSAL_INCISAL' as const,
        conditionCode: 'OBTURACION' as const,
        notes: 'Restauración estética ficticia en pieza 16 (solo lectura).',
      },
      {
        id: 'msw-entry-21-v',
        toothCode: '21',
        surface: 'VESTIBULAR' as const,
        conditionCode: 'FRACTURA' as const,
        notes: 'Microfractura ficticia en borde vestibular.',
      },
    ],
  },
  versionTimeline: [
    {
      id: '00000000-0000-4000-8000-000000000961',
      versionNumber: 1,
      dentitionType: 'PERMANENTE' as const,
      createdAt: '2026-03-10T14:00:00.000Z',
      entryCount: 1,
    },
    {
      id: '00000000-0000-4000-8000-000000000962',
      versionNumber: 2,
      dentitionType: 'PERMANENTE' as const,
      createdAt: '2026-04-10T15:00:00.000Z',
      entryCount: 2,
    },
  ],
};

export const fictitiousOdontogramVersions = [
  {
    id: '00000000-0000-4000-8000-000000000961',
    odontogramId: FICTITIOUS_ODONTOGRAM_ID,
    versionNumber: 1,
    previousVersionId: null,
    dentitionType: 'PERMANENTE' as const,
    summaryNotes: 'Evaluación inicial ficticia.',
    correctionReason: null,
    authorId: '00000000-0000-4000-8000-000000000002',
    createdAt: '2026-03-10T14:00:00.000Z',
    toothEntries: [
      {
        id: 'msw-v1-16-o',
        toothCode: '16',
        surface: 'OCLUSAL_INCISAL' as const,
        conditionCode: 'CARIES' as const,
        notes: 'Lesión cariosa ficticia inicial en pieza 16.',
      },
    ],
  },
  {
    id: '00000000-0000-4000-8000-000000000962',
    odontogramId: FICTITIOUS_ODONTOGRAM_ID,
    versionNumber: 2,
    previousVersionId: '00000000-0000-4000-8000-000000000961',
    dentitionType: 'PERMANENTE' as const,
    summaryNotes: 'Control post-obturación ficticio.',
    correctionReason: 'Actualización tras restauración de pieza 16.',
    authorId: '00000000-0000-4000-8000-000000000002',
    createdAt: '2026-04-10T15:00:00.000Z',
    toothEntries: [
      {
        id: 'msw-v2-16-o',
        toothCode: '16',
        surface: 'OCLUSAL_INCISAL' as const,
        conditionCode: 'OBTURACION' as const,
        notes: 'Restauración estética ficticia en pieza 16.',
      },
    ],
  },
];

export const handlers = [
  http.get('*/api/v1/health', () => {
    return HttpResponse.json({
      status: 'ok',
      database: 'up',
      timestampUtc: '2026-04-15T14:00:00.000Z',
    });
  }),

  http.get('*/api/v1/odontologia/observacion/token-valido-ficticio', () => {
    return HttpResponse.json(sanitizedReadOnlyObservationPayload, { status: 200 });
  }),

  http.get('*/api/v1/odontologia/observacion/token-expirado', () => {
    return HttpResponse.json(
      {
        statusCode: 401,
        error: 'Unauthorized',
        message: 'El token de observación expiró o no es válido.',
      },
      { status: 401 },
    );
  }),

  http.get('*/api/v1/odontologia/paciente/:id/odontograma/versiones', ({ params }) => {
    return HttpResponse.json(
      {
        patientId: String(params.id),
        odontogramId: FICTITIOUS_ODONTOGRAM_ID,
        versions: fictitiousOdontogramVersions,
      },
      { status: 200 },
    );
  }),

  http.post(
    '*/api/v1/odontologia/paciente/:id/odontograma/versiones',
    async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const incomingEntries = Array.isArray(body.entries)
        ? body.entries
        : Array.isArray(body.toothEntries)
          ? body.toothEntries
          : [];

      return HttpResponse.json(
        {
          id: '00000000-0000-4000-8000-000000000963',
          odontogramId: FICTITIOUS_ODONTOGRAM_ID,
          patientId: String(params.id),
          versionNumber: fictitiousOdontogramVersions.length + 1,
          previousVersionId: fictitiousOdontogramVersions[fictitiousOdontogramVersions.length - 1].id,
          dentitionType: body.dentitionType ?? 'PERMANENTE',
          summaryNotes: body.summaryNotes ?? null,
          correctionReason: body.correctionReason ?? null,
          createdAt: '2026-04-15T15:00:00.000Z',
          toothEntries: incomingEntries,
        },
        { status: 201 },
      );
    },
  ),
];
