export type DentitionType = 'PERMANENTE' | 'TEMPORAL' | 'MIXTA';

export type ToothSurface =
  | 'PIEZA_COMPLETA'
  | 'VESTIBULAR'
  | 'LINGUAL_PALATINA'
  | 'MESIAL'
  | 'DISTAL'
  | 'OCLUSAL_INCISAL';

export type ToothConditionCode =
  | 'SANO'
  | 'CARIES'
  | 'OBTURACION'
  | 'CORONA'
  | 'ENDODONCIA'
  | 'AUSENTE'
  | 'IMPLANTE'
  | 'EXTRACCION_INDICADA'
  | 'FRACTURA'
  | 'SELLANTE'
  | 'PROTESIS_FIJA'
  | 'PROTESIS_REMOVIBLE';

export type ConditionScope = 'SURFACE' | 'TOOTH' | 'BOTH';

export interface ConditionDefinition {
  code: ToothConditionCode;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
  strokeColor: string;
  badgeBg: string;
  badgeText: string;
  scope: ConditionScope;
}

export interface OdontogramEntry {
  id?: string;
  toothCode: string;
  surface: ToothSurface;
  conditionCode: ToothConditionCode;
  notes?: string | null;
}

export interface OdontogramVersionView {
  id: string;
  versionNumber: number;
  previousVersionId?: string | null;
  dentitionType: DentitionType;
  summaryNotes?: string | null;
  correctionReason?: string | null;
  authorId?: string;
  authorName?: string;
  createdAt: string;
  entries: OdontogramEntry[];
}

export interface OdontogramVersionSummary {
  id: string;
  versionNumber: number;
  dentitionType: DentitionType;
  summaryNotes?: string | null;
  correctionReason?: string | null;
  createdAt: string;
  entryCount?: number;
}

export interface OdontogramResponse {
  odontogramId: string;
  patientId: string;
  patientLabel?: string;
  mode: 'READ_ONLY' | 'EDIT';
  canEdit: boolean;
  currentVersion: OdontogramVersionView | null;
  versions: OdontogramVersionView[];
  versionSummaries?: OdontogramVersionSummary[];
  expiresAt?: string;
}

export interface CreateOdontogramVersionPayload {
  dentitionType: DentitionType;
  summaryNotes?: string;
  correctionReason?: string;
  entries: Array<{
    toothCode: string;
    surface: ToothSurface;
    conditionCode: ToothConditionCode;
    notes?: string;
  }>;
}

export interface ObservationLinkResult {
  token: string;
  observationPath: string;
  expiresAt: string;
}

export const SURFACE_LABELS: Record<ToothSurface, string> = {
  PIEZA_COMPLETA: 'Pieza completa',
  VESTIBULAR: 'Vestibular',
  LINGUAL_PALATINA: 'Lingual / Palatina',
  MESIAL: 'Mesial',
  DISTAL: 'Distal',
  OCLUSAL_INCISAL: 'Oclusal / Incisal',
};

export const SURFACE_SHORT_LABELS: Record<ToothSurface, string> = {
  PIEZA_COMPLETA: 'Pieza',
  VESTIBULAR: 'V',
  LINGUAL_PALATINA: 'L/P',
  MESIAL: 'M',
  DISTAL: 'D',
  OCLUSAL_INCISAL: 'O/I',
};

export const FIVE_SURFACES: ToothSurface[] = [
  'VESTIBULAR',
  'LINGUAL_PALATINA',
  'MESIAL',
  'DISTAL',
  'OCLUSAL_INCISAL',
];

export const ALL_SURFACES: ToothSurface[] = ['PIEZA_COMPLETA', ...FIVE_SURFACES];

export const DENTITION_LABELS: Record<DentitionType, string> = {
  PERMANENTE: 'Dentición Permanente (32 piezas)',
  TEMPORAL: 'Dentición Temporal (20 piezas)',
  MIXTA: 'Dentición Mixta (52 piezas)',
};

export const CONDITION_CATALOG: Record<ToothConditionCode, ConditionDefinition> = {
  SANO: {
    code: 'SANO',
    label: 'Sano',
    shortLabel: 'Sano',
    description: 'Estructura dental íntegra sin patología activa.',
    color: '#ffffff',
    strokeColor: '#94a3b8',
    badgeBg: '#f0fdf4',
    badgeText: '#166534',
    scope: 'BOTH',
  },
  CARIES: {
    code: 'CARIES',
    label: 'Caries activa',
    shortLabel: 'Caries',
    description: 'Lesión cariosa que requiere tratamiento restaurador.',
    color: '#ef4444',
    strokeColor: '#b91c1c',
    badgeBg: '#fef2f2',
    badgeText: '#991b1b',
    scope: 'SURFACE',
  },
  OBTURACION: {
    code: 'OBTURACION',
    label: 'Obturación / Restauración',
    shortLabel: 'Obturación',
    description: 'Superficie restaurada (resina, amalgama o ionómero).',
    color: '#2563eb',
    strokeColor: '#1d4ed8',
    badgeBg: '#eff6ff',
    badgeText: '#1e40af',
    scope: 'SURFACE',
  },
  CORONA: {
    code: 'CORONA',
    label: 'Corona protésica',
    shortLabel: 'Corona',
    description: 'Recubrimiento coronario total sobre pieza dental.',
    color: '#f59e0b',
    strokeColor: '#b45309',
    badgeBg: '#fffbeb',
    badgeText: '#92400e',
    scope: 'TOOTH',
  },
  ENDODONCIA: {
    code: 'ENDODONCIA',
    label: 'Endodoncia (Conducto)',
    shortLabel: 'Endodoncia',
    description: 'Tratamiento de conductos radiculares realizado o indicado.',
    color: '#7c3aed',
    strokeColor: '#5b21b6',
    badgeBg: '#f5f3ff',
    badgeText: '#5b21b6',
    scope: 'TOOTH',
  },
  AUSENTE: {
    code: 'AUSENTE',
    label: 'Pieza ausente',
    shortLabel: 'Ausente',
    description: 'Pieza dental ausente en arcada.',
    color: '#475569',
    strokeColor: '#1e293b',
    badgeBg: '#f1f5f9',
    badgeText: '#334155',
    scope: 'TOOTH',
  },
  IMPLANTE: {
    code: 'IMPLANTE',
    label: 'Implante dental',
    shortLabel: 'Implante',
    description: 'Implante osteointegrado en posición de la pieza.',
    color: '#0891b2',
    strokeColor: '#155e75',
    badgeBg: '#ecfeff',
    badgeText: '#155e75',
    scope: 'TOOTH',
  },
  EXTRACCION_INDICADA: {
    code: 'EXTRACCION_INDICADA',
    label: 'Extracción indicada',
    shortLabel: 'Exodoncia',
    description: 'Pieza con indicación de extracción.',
    color: '#dc2626',
    strokeColor: '#7f1d1d',
    badgeBg: '#fef2f2',
    badgeText: '#7f1d1d',
    scope: 'TOOTH',
  },
  FRACTURA: {
    code: 'FRACTURA',
    label: 'Fractura dental',
    shortLabel: 'Fractura',
    description: 'Fisura o fractura coronaria/radicular detectada.',
    color: '#ea580c',
    strokeColor: '#9a3412',
    badgeBg: '#fff7ed',
    badgeText: '#9a3412',
    scope: 'BOTH',
  },
  SELLANTE: {
    code: 'SELLANTE',
    label: 'Sellante de fosas y fisuras',
    shortLabel: 'Sellante',
    description: 'Sellado preventivo aplicado en superficie oclusal.',
    color: '#06b6d4',
    strokeColor: '#0e7490',
    badgeBg: '#ecfeff',
    badgeText: '#0e7490',
    scope: 'SURFACE',
  },
  PROTESIS_FIJA: {
    code: 'PROTESIS_FIJA',
    label: 'Prótesis fija / Puente',
    shortLabel: 'Prót. Fija',
    description: 'Pilar o póntico perteneciente a prótesis fija.',
    color: '#1d4ed8',
    strokeColor: '#1e3a8a',
    badgeBg: '#eff6ff',
    badgeText: '#1e3a8a',
    scope: 'TOOTH',
  },
  PROTESIS_REMOVIBLE: {
    code: 'PROTESIS_REMOVIBLE',
    label: 'Prótesis removible',
    shortLabel: 'Prót. Rem.',
    description: 'Reemplazo mediante prótesis parcial o total removible.',
    color: '#9333ea',
    strokeColor: '#6b21a8',
    badgeBg: '#faf5ff',
    badgeText: '#6b21a8',
    scope: 'TOOTH',
  },
};

export const CONDITION_LIST: ConditionDefinition[] = Object.values(CONDITION_CATALOG);

export const PERMANENT_QUADRANTS = {
  upperRight: ['18', '17', '16', '15', '14', '13', '12', '11'],
  upperLeft: ['21', '22', '23', '24', '25', '26', '27', '28'],
  lowerRight: ['48', '47', '46', '45', '44', '43', '42', '41'],
  lowerLeft: ['31', '32', '33', '34', '35', '36', '37', '38'],
} as const;

export const TEMPORAL_QUADRANTS = {
  upperRight: ['55', '54', '53', '52', '51'],
  upperLeft: ['61', '62', '63', '64', '65'],
  lowerRight: ['85', '84', '83', '82', '81'],
  lowerLeft: ['71', '72', '73', '74', '75'],
} as const;

const PERMANENT_POSITION_NAMES: Record<string, string> = {
  '1': 'Incisivo central',
  '2': 'Incisivo lateral',
  '3': 'Canino',
  '4': 'Primer premolar',
  '5': 'Segundo premolar',
  '6': 'Primer molar',
  '7': 'Segundo molar',
  '8': 'Tercer molar',
};

const TEMPORAL_POSITION_NAMES: Record<string, string> = {
  '1': 'Incisivo central temporal',
  '2': 'Incisivo lateral temporal',
  '3': 'Canino temporal',
  '4': 'Primer molar temporal',
  '5': 'Segundo molar temporal',
};

const QUADRANT_NAMES: Record<string, string> = {
  '1': 'Superior derecho (Q1)',
  '2': 'Superior izquierdo (Q2)',
  '3': 'Inferior izquierdo (Q3)',
  '4': 'Inferior derecho (Q4)',
  '5': 'Superior derecho temporal (Q5)',
  '6': 'Superior izquierdo temporal (Q6)',
  '7': 'Inferior izquierdo temporal (Q7)',
  '8': 'Inferior derecho temporal (Q8)',
};

export function getToothMetadata(toothCode: string): {
  code: string;
  quadrant: number;
  isUpper: boolean;
  isRightSide: boolean;
  isTemporal: boolean;
  name: string;
  quadrantLabel: string;
} {
  const quadrant = Number(toothCode.charAt(0));
  const position = toothCode.charAt(1);
  const isTemporal = quadrant >= 5;
  const isUpper = quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;
  const isRightSide = quadrant === 1 || quadrant === 4 || quadrant === 5 || quadrant === 8;
  const baseName = isTemporal
    ? TEMPORAL_POSITION_NAMES[position] ?? 'Pieza temporal'
    : PERMANENT_POSITION_NAMES[position] ?? 'Pieza permanente';
  const quadrantLabel = QUADRANT_NAMES[String(quadrant)] ?? `Cuadrante ${quadrant}`;

  return {
    code: toothCode,
    quadrant,
    isUpper,
    isRightSide,
    isTemporal,
    name: `${baseName} (${toothCode})`,
    quadrantLabel,
  };
}

export function isKnownConditionCode(value: string): value is ToothConditionCode {
  return value in CONDITION_CATALOG;
}

export function formatBoliviaDateTime(isoUtc: string): string {
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) {
    return isoUtc;
  }
  return new Intl.DateTimeFormat('es-BO', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed);
}

/**
 * Normaliza respuestas del backend (`toothEntries` o `entries`, versión única o historial)
 * a una estructura uniforme para los componentes de odontograma.
 */
export function normalizeVersionFromApi(raw: Record<string, unknown>): OdontogramVersionView {
  const rawEntries = (Array.isArray(raw.toothEntries)
    ? raw.toothEntries
    : Array.isArray(raw.entries)
      ? raw.entries
      : []) as Array<Record<string, unknown>>;

  const entries: OdontogramEntry[] = rawEntries
    .filter((item) => typeof item.toothCode === 'string' && typeof item.surface === 'string')
    .map((item) => {
      const code = String(item.conditionCode ?? 'SANO');
      return {
        id: typeof item.id === 'string' ? item.id : undefined,
        toothCode: String(item.toothCode),
        surface: String(item.surface) as ToothSurface,
        conditionCode: isKnownConditionCode(code) ? code : 'SANO',
        notes: typeof item.notes === 'string' ? item.notes : null,
      };
    });

  return {
    id: String(raw.id ?? `v-${raw.versionNumber ?? 1}`),
    versionNumber: Number(raw.versionNumber ?? 1),
    previousVersionId: typeof raw.previousVersionId === 'string' ? raw.previousVersionId : null,
    dentitionType: (raw.dentitionType as DentitionType) ?? 'PERMANENTE',
    summaryNotes: typeof raw.summaryNotes === 'string' ? raw.summaryNotes : null,
    correctionReason: typeof raw.correctionReason === 'string' ? raw.correctionReason : null,
    authorId: typeof raw.authorId === 'string' ? raw.authorId : undefined,
    authorName: typeof raw.authorName === 'string' ? raw.authorName : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    entries,
  };
}

export function normalizeOdontogramResponse(
  raw: Record<string, unknown>,
  versionsOverride?: OdontogramVersionView[],
): OdontogramResponse {
  const rawCurrent =
    raw.currentVersion && typeof raw.currentVersion === 'object'
      ? normalizeVersionFromApi(raw.currentVersion as Record<string, unknown>)
      : null;

  const rawVersionsList = Array.isArray(raw.versions)
    ? (raw.versions as Array<Record<string, unknown>>).map(normalizeVersionFromApi)
    : [];

  const versions =
    versionsOverride && versionsOverride.length > 0
      ? versionsOverride
      : rawVersionsList.length > 0
        ? rawVersionsList
        : rawCurrent
          ? [rawCurrent]
          : [];

  const versionSummaries: OdontogramVersionSummary[] | undefined = Array.isArray(raw.versionTimeline)
    ? (raw.versionTimeline as Array<Record<string, unknown>>).map((item) => ({
        id: String(item.id ?? `vs-${item.versionNumber ?? 1}`),
        versionNumber: Number(item.versionNumber ?? 1),
        dentitionType: (item.dentitionType as DentitionType) ?? 'PERMANENTE',
        summaryNotes: typeof item.summaryNotes === 'string' ? item.summaryNotes : null,
        correctionReason: typeof item.correctionReason === 'string' ? item.correctionReason : null,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        entryCount: typeof item.entryCount === 'number' ? item.entryCount : undefined,
      }))
    : undefined;

  const canEdit = Boolean(raw.canEdit) && raw.mode === 'EDIT';

  return {
    odontogramId: String(raw.odontogramId ?? raw.id ?? 'odontograma'),
    patientId: String(raw.patientId ?? ''),
    patientLabel:
      typeof raw.patientName === 'string'
        ? raw.patientName
        : typeof raw.patientLabel === 'string'
          ? raw.patientLabel
          : undefined,
    mode: canEdit ? 'EDIT' : 'READ_ONLY',
    canEdit,
    currentVersion: rawCurrent,
    versions,
    versionSummaries,
    expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : undefined,
  };
}

/**
 * Datos 100% ficticios para demostración interactiva local (sin PHI real).
 */
export function createFictitiousDemoOdontogram(): OdontogramResponse {
  const v1: OdontogramVersionView = {
    id: '00000000-0000-4000-8000-000000000601',
    versionNumber: 1,
    previousVersionId: null,
    dentitionType: 'PERMANENTE',
    summaryNotes:
      'Evaluación odontológica inicial (datos ficticios). Se registran lesiones cariosas en molares posteriores y ausencia de pieza 18.',
    correctionReason: null,
    authorId: '00000000-0000-4000-8000-000000000002',
    authorName: 'Dra. Sofía Mamani (Demo Ficticio)',
    createdAt: '2026-03-10T14:30:00.000Z',
    entries: [
      {
        id: 'e-v1-1',
        toothCode: '18',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'AUSENTE',
        notes: 'Tercer molar extraído hace 2 años (dato ficticio).',
      },
      {
        id: 'e-v1-2',
        toothCode: '16',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'CARIES',
        notes: 'Caries dentinaria media en fosa central.',
      },
      {
        id: 'e-v1-3',
        toothCode: '16',
        surface: 'MESIAL',
        conditionCode: 'CARIES',
        notes: 'Desmineralización interproximal confirmada en radiografía.',
      },
      {
        id: 'e-v1-4',
        toothCode: '21',
        surface: 'VESTIBULAR',
        conditionCode: 'FRACTURA',
        notes: 'Borde incisal/vestibular con microfractura de esmalte.',
      },
      {
        id: 'e-v1-5',
        toothCode: '26',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'ENDODONCIA',
        notes: 'Tratamiento de conducto previo con evolución estable.',
      },
      {
        id: 'e-v1-6',
        toothCode: '26',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'OBTURACION',
        notes: 'Restauración definitiva en resina compuesta.',
      },
      {
        id: 'e-v1-7',
        toothCode: '36',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'CORONA',
        notes: 'Corona metal-porcelana con buen sellado marginal.',
      },
      {
        id: 'e-v1-8',
        toothCode: '46',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'IMPLANTE',
        notes: 'Implante osteointegrado sin movilidad.',
      },
      {
        id: 'e-v1-9',
        toothCode: '47',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'SELLANTE',
        notes: 'Sellante preventivo íntegro.',
      },
      {
        id: 'e-v1-10',
        toothCode: '38',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'EXTRACCION_INDICADA',
        notes: 'Tercer molar semi-retenido con indicación de exodoncia.',
      },
    ],
  };

  const v2: OdontogramVersionView = {
    id: '00000000-0000-4000-8000-000000000602',
    versionNumber: 2,
    previousVersionId: v1.id,
    dentitionType: 'PERMANENTE',
    summaryNotes:
      'Control post-restauración: pieza 16 restaurada en oclusal y mesial; se mantiene seguimiento en 21 y programación quirúrgica de 38.',
    correctionReason: 'Actualización clínica tras obturación de pieza 16 y control radiográfico.',
    authorId: '00000000-0000-4000-8000-000000000002',
    authorName: 'Dra. Sofía Mamani (Demo Ficticio)',
    createdAt: '2026-04-02T19:15:00.000Z',
    entries: [
      {
        id: 'e-v2-1',
        toothCode: '18',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'AUSENTE',
        notes: 'Tercer molar extraído hace 2 años (dato ficticio).',
      },
      {
        id: 'e-v2-2',
        toothCode: '16',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'OBTURACION',
        notes: 'Resina compuesta fotopolimerizable A2 colocada sin sensibilidad.',
      },
      {
        id: 'e-v2-3',
        toothCode: '16',
        surface: 'MESIAL',
        conditionCode: 'OBTURACION',
        notes: 'Contacto interproximal restaurado y pulido.',
      },
      {
        id: 'e-v2-4',
        toothCode: '14',
        surface: 'DISTAL',
        conditionCode: 'CARIES',
        notes: 'Nueva lesión incipiente detectada en control.',
      },
      {
        id: 'e-v2-5',
        toothCode: '21',
        surface: 'VESTIBULAR',
        conditionCode: 'FRACTURA',
        notes: 'Estable; planificado pulido estético.',
      },
      {
        id: 'e-v2-6',
        toothCode: '26',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'ENDODONCIA',
        notes: 'Control periapical sin lesión.',
      },
      {
        id: 'e-v2-7',
        toothCode: '26',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'OBTURACION',
        notes: 'Restauración definitiva intacta.',
      },
      {
        id: 'e-v2-8',
        toothCode: '36',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'CORONA',
        notes: 'Corona metal-porcelana con buen sellado marginal.',
      },
      {
        id: 'e-v2-9',
        toothCode: '46',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'IMPLANTE',
        notes: 'Implante osteointegrado y rehabilitado.',
      },
      {
        id: 'e-v2-10',
        toothCode: '47',
        surface: 'OCLUSAL_INCISAL',
        conditionCode: 'SELLANTE',
        notes: 'Sellante preventivo íntegro.',
      },
      {
        id: 'e-v2-11',
        toothCode: '38',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'EXTRACCION_INDICADA',
        notes: 'Pendiente exodoncia programada.',
      },
      {
        id: 'e-v2-12',
        toothCode: '24',
        surface: 'PIEZA_COMPLETA',
        conditionCode: 'PROTESIS_FIJA',
        notes: 'Pilar de puente fijo superior izquierdo (dato ficticio).',
      },
    ],
  };

  return {
    odontogramId: '00000000-0000-4000-8000-000000000501',
    patientId: '00000000-0000-4000-8000-000000000101',
    patientLabel: 'Paciente Demo Ficticio (CI 0000001-LP)',
    mode: 'READ_ONLY',
    canEdit: false,
    currentVersion: v2,
    versions: [v1, v2],
  };
}
