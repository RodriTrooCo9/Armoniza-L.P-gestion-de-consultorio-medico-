import { DentitionType, ToothSurface } from '@prisma/client';

export type ConditionScope = 'SURFACE' | 'TOOTH' | 'BOTH';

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

export interface FdiToothDefinition {
  readonly code: string;
  readonly name: string;
  readonly dentition: 'PERMANENTE' | 'TEMPORAL';
  readonly quadrant: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly arch: 'SUPERIOR' | 'INFERIOR';
}

export interface ToothSurfaceDefinition {
  readonly code: ToothSurface;
  readonly label: string;
  readonly shortCode: string;
}

export interface DentalConditionDefinition {
  readonly code: ToothConditionCode;
  readonly label: string;
  readonly color: string;
  readonly scope: ConditionScope;
}

const PERMANENT_TOOTH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  '1': 'Incisivo central',
  '2': 'Incisivo lateral',
  '3': 'Canino',
  '4': 'Primer premolar',
  '5': 'Segundo premolar',
  '6': 'Primer molar',
  '7': 'Segundo molar',
  '8': 'Tercer molar',
});

const TEMPORAL_TOOTH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  '1': 'Incisivo central temporal',
  '2': 'Incisivo lateral temporal',
  '3': 'Canino temporal',
  '4': 'Primer molar temporal',
  '5': 'Segundo molar temporal',
});

const QUADRANT_META: Readonly<
  Record<
    1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
    { arch: 'SUPERIOR' | 'INFERIOR'; side: string; dentition: 'PERMANENTE' | 'TEMPORAL' }
  >
> = Object.freeze({
  1: { arch: 'SUPERIOR', side: 'superior derecho', dentition: 'PERMANENTE' },
  2: { arch: 'SUPERIOR', side: 'superior izquierdo', dentition: 'PERMANENTE' },
  3: { arch: 'INFERIOR', side: 'inferior izquierdo', dentition: 'PERMANENTE' },
  4: { arch: 'INFERIOR', side: 'inferior derecho', dentition: 'PERMANENTE' },
  5: { arch: 'SUPERIOR', side: 'superior derecho', dentition: 'TEMPORAL' },
  6: { arch: 'SUPERIOR', side: 'superior izquierdo', dentition: 'TEMPORAL' },
  7: { arch: 'INFERIOR', side: 'inferior izquierdo', dentition: 'TEMPORAL' },
  8: { arch: 'INFERIOR', side: 'inferior derecho', dentition: 'TEMPORAL' },
});

function buildPermanentTeeth(): readonly FdiToothDefinition[] {
  const teeth: FdiToothDefinition[] = [];
  for (const quadrant of [1, 2, 3, 4] as const) {
    const meta = QUADRANT_META[quadrant];
    for (let position = 1; position <= 8; position += 1) {
      const code = `${quadrant}${position}`;
      teeth.push(
        Object.freeze({
          code,
          name: `${PERMANENT_TOOTH_NAMES[String(position)]} ${meta.side}`,
          dentition: 'PERMANENTE',
          quadrant,
          arch: meta.arch,
        }),
      );
    }
  }
  return Object.freeze(teeth);
}

function buildTemporalTeeth(): readonly FdiToothDefinition[] {
  const teeth: FdiToothDefinition[] = [];
  for (const quadrant of [5, 6, 7, 8] as const) {
    const meta = QUADRANT_META[quadrant];
    for (let position = 1; position <= 5; position += 1) {
      const code = `${quadrant}${position}`;
      teeth.push(
        Object.freeze({
          code,
          name: `${TEMPORAL_TOOTH_NAMES[String(position)]} ${meta.side}`,
          dentition: 'TEMPORAL',
          quadrant,
          arch: meta.arch,
        }),
      );
    }
  }
  return Object.freeze(teeth);
}

export const FDI_PERMANENT_TEETH: readonly FdiToothDefinition[] = buildPermanentTeeth();
export const FDI_TEMPORAL_TEETH: readonly FdiToothDefinition[] = buildTemporalTeeth();
export const FDI_ALL_TEETH: readonly FdiToothDefinition[] = Object.freeze([
  ...FDI_PERMANENT_TEETH,
  ...FDI_TEMPORAL_TEETH,
]);

export const FDI_PERMANENT_CODE_SET: ReadonlySet<string> = new Set(
  FDI_PERMANENT_TEETH.map((t) => t.code),
);
export const FDI_TEMPORAL_CODE_SET: ReadonlySet<string> = new Set(
  FDI_TEMPORAL_TEETH.map((t) => t.code),
);
export const FDI_ALL_CODE_SET: ReadonlySet<string> = new Set(FDI_ALL_TEETH.map((t) => t.code));

export const TOOTH_SURFACES: readonly ToothSurfaceDefinition[] = Object.freeze([
  Object.freeze({
    code: ToothSurface.PIEZA_COMPLETA,
    label: 'Pieza completa',
    shortCode: 'PC',
  }),
  Object.freeze({
    code: ToothSurface.VESTIBULAR,
    label: 'Vestibular',
    shortCode: 'V',
  }),
  Object.freeze({
    code: ToothSurface.LINGUAL_PALATINA,
    label: 'Lingual / Palatina',
    shortCode: 'L/P',
  }),
  Object.freeze({
    code: ToothSurface.MESIAL,
    label: 'Mesial',
    shortCode: 'M',
  }),
  Object.freeze({
    code: ToothSurface.DISTAL,
    label: 'Distal',
    shortCode: 'D',
  }),
  Object.freeze({
    code: ToothSurface.OCLUSAL_INCISAL,
    label: 'Oclusal / Incisal',
    shortCode: 'O/I',
  }),
]);

export const DENTAL_CONDITIONS: readonly DentalConditionDefinition[] = Object.freeze([
  Object.freeze({
    code: 'SANO',
    label: 'Sano',
    color: '#10B981',
    scope: 'BOTH',
  }),
  Object.freeze({
    code: 'CARIES',
    label: 'Caries dental',
    color: '#EF4444',
    scope: 'SURFACE',
  }),
  Object.freeze({
    code: 'OBTURACION',
    label: 'Obturación / Restauración',
    color: '#2563EB',
    scope: 'SURFACE',
  }),
  Object.freeze({
    code: 'CORONA',
    label: 'Corona protésica',
    color: '#F59E0B',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'ENDODONCIA',
    label: 'Endodoncia (tratamiento de conducto)',
    color: '#8B5CF6',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'AUSENTE',
    label: 'Pieza ausente',
    color: '#64748B',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'IMPLANTE',
    label: 'Implante dental',
    color: '#0D9488',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'EXTRACCION_INDICADA',
    label: 'Extracción indicada',
    color: '#B91C1C',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'FRACTURA',
    label: 'Fractura dental',
    color: '#EA580C',
    scope: 'BOTH',
  }),
  Object.freeze({
    code: 'SELLANTE',
    label: 'Sellante de fosas y fisuras',
    color: '#06B6D4',
    scope: 'SURFACE',
  }),
  Object.freeze({
    code: 'PROTESIS_FIJA',
    label: 'Prótesis fija',
    color: '#4F46E5',
    scope: 'TOOTH',
  }),
  Object.freeze({
    code: 'PROTESIS_REMOVIBLE',
    label: 'Prótesis removible',
    color: '#DB2777',
    scope: 'TOOTH',
  }),
]);

export const DENTAL_CONDITION_MAP: ReadonlyMap<string, DentalConditionDefinition> = new Map(
  DENTAL_CONDITIONS.map((condition) => [condition.code, condition]),
);

export const TOOTH_SURFACE_SET: ReadonlySet<string> = new Set(Object.values(ToothSurface));

export function isValidFdiToothCode(code: string): boolean {
  return FDI_ALL_CODE_SET.has(code);
}

export function isValidToothForDentition(code: string, dentitionType: DentitionType): boolean {
  if (dentitionType === DentitionType.PERMANENTE) {
    return FDI_PERMANENT_CODE_SET.has(code);
  }
  if (dentitionType === DentitionType.TEMPORAL) {
    return FDI_TEMPORAL_CODE_SET.has(code);
  }
  return FDI_ALL_CODE_SET.has(code);
}

export function isValidToothSurface(surface: string): surface is ToothSurface {
  return TOOTH_SURFACE_SET.has(surface);
}

export function getDentalCondition(code: string): DentalConditionDefinition | undefined {
  return DENTAL_CONDITION_MAP.get(code);
}

export function isValidConditionCode(code: string): code is ToothConditionCode {
  return DENTAL_CONDITION_MAP.has(code);
}

export function isConditionCompatibleWithSurface(
  conditionCode: string,
  surface: ToothSurface,
): boolean {
  const condition = getDentalCondition(conditionCode);
  if (!condition) {
    return false;
  }
  if (condition.scope === 'BOTH') {
    return true;
  }
  if (condition.scope === 'TOOTH') {
    return surface === ToothSurface.PIEZA_COMPLETA;
  }
  return surface !== ToothSurface.PIEZA_COMPLETA;
}

export function getFdiCatalog() {
  return {
    dentitionTypes: Object.values(DentitionType),
    permanentTeeth: FDI_PERMANENT_TEETH,
    temporalTeeth: FDI_TEMPORAL_TEETH,
    surfaces: TOOTH_SURFACES,
    conditions: DENTAL_CONDITIONS,
  };
}
