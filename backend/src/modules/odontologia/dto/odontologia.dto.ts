import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DentitionType,
  ToothSurface,
  TreatmentPlanItemStatus,
  TreatmentPlanStatus,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  DENTAL_CONDITIONS,
  DentalConditionDefinition,
  ToothConditionCode,
} from '../fdi-catalog';

const CONDITION_CODES = DENTAL_CONDITIONS.map((c) => c.code);

export class OdontogramToothEntryInputDto {
  @ApiProperty({
    description: 'Código FDI oficial de la pieza dental (permanente 11..48 o temporal 51..85)',
    example: '16',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(4)
  toothCode: string;

  @ApiProperty({
    enum: ToothSurface,
    description: 'Superficie o pieza completa',
    example: ToothSurface.OCLUSAL_INCISAL,
  })
  @IsEnum(ToothSurface)
  surface: ToothSurface;

  @ApiProperty({
    enum: CONDITION_CODES,
    description: 'Código estandarizado de condición dental',
    example: 'CARIES',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  conditionCode: string;

  @ApiPropertyOptional({
    description: 'Observación breve sobre la pieza o cara (máx. 300 caracteres)',
    example: 'Lesión cariosa incipiente en fosa central',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string | null;
}

export class CreateOdontogramVersionDto {
  @ApiPropertyOptional({
    enum: DentitionType,
    default: DentitionType.PERMANENTE,
    description: 'Tipo de dentición evaluada',
  })
  @IsOptional()
  @IsEnum(DentitionType)
  dentitionType?: DentitionType;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Cita asociada a la actualización del odontograma (opcional)',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string | null;

  @ApiPropertyOptional({
    description: 'Notas clínicas internas de resumen de la versión (no expuestas a usuario final)',
    maxLength: 4000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  summaryNotes?: string | null;

  @ApiPropertyOptional({
    description: 'Motivo de corrección/actualización (obligatorio cuando ya existe una versión previa)',
    example: 'Registro de restauración realizada en pieza 16',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  correctionReason?: string | null;

  @ApiPropertyOptional({
    type: () => [OdontogramToothEntryInputDto],
    description: 'Listado de hallazgos FDI por pieza y cara para la nueva versión inmutable',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(320)
  @ValidateNested({ each: true })
  @Type(() => OdontogramToothEntryInputDto)
  toothEntries?: OdontogramToothEntryInputDto[];

  @ApiPropertyOptional({
    type: () => [OdontogramToothEntryInputDto],
    description: 'Alias compatible con frontend para el listado de hallazgos FDI por pieza y cara',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(320)
  @ValidateNested({ each: true })
  @Type(() => OdontogramToothEntryInputDto)
  entries?: OdontogramToothEntryInputDto[];
}

export class CreateObservationLinkDto {
  @ApiPropertyOptional({
    description: 'Vigencia del enlace de observación solo lectura en horas (1 a 72, por defecto 24)',
    default: 24,
    minimum: 1,
    maximum: 72,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(72)
  expiresInHours?: number;
}

export class CreateTreatmentPlanItemDto {
  @ApiPropertyOptional({
    description: 'Código FDI opcional de la pieza dental involucrada',
    example: '16',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(4)
  toothCode?: string | null;

  @ApiPropertyOptional({
    enum: ToothSurface,
    description: 'Superficie opcional involucrada',
    example: ToothSurface.OCLUSAL_INCISAL,
  })
  @IsOptional()
  @IsEnum(ToothSurface)
  surface?: ToothSurface | null;

  @ApiProperty({
    description: 'Nombre del procedimiento odontológico planificado',
    example: 'Restauración con resina compuesta clase I',
    maxLength: 200,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  procedureName: string;

  @ApiProperty({
    description: 'Precio estimado en Bolivianos (BOB), DECIMAL(12,2) >= 0',
    example: 180.5,
    minimum: 0,
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  estimatedPriceBob: number;
}

export class CreateTreatmentPlanDto {
  @ApiProperty({
    description: 'Título del plan de tratamiento odontológico',
    example: 'Rehabilitación conservadora sector posterior superior',
    maxLength: 200,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({
    enum: [TreatmentPlanStatus.BORRADOR, TreatmentPlanStatus.PROPUESTO],
    default: TreatmentPlanStatus.PROPUESTO,
    description: 'Estado inicial del plan de tratamiento',
  })
  @IsOptional()
  @IsEnum(TreatmentPlanStatus)
  status?: TreatmentPlanStatus;

  @ApiProperty({
    type: () => [CreateTreatmentPlanItemDto],
    description: 'Ítems del plan de tratamiento (mínimo 1)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateTreatmentPlanItemDto)
  items: CreateTreatmentPlanItemDto[];
}

export class UpdateTreatmentPlanItemStatusDto {
  @ApiProperty({
    enum: TreatmentPlanItemStatus,
    description: 'Nuevo estado del ítem del plan de tratamiento',
    example: TreatmentPlanItemStatus.EN_PROCESO,
  })
  @IsEnum(TreatmentPlanItemStatus)
  status: TreatmentPlanItemStatus;
}

export class GenerateBudgetFromPlanDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'UUIDs opcionales de ítems específicos del plan a presupuestar; si se omite se incluyen todos los ítems en estado PROPUESTO o EN_PROCESO',
    example: ['11111111-1111-4111-8111-111111111111'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  itemIds?: string[];

  @ApiPropertyOptional({
    description: 'Descuento opcional en BOB (0 <= discountBob <= subtotal del presupuesto)',
    example: 50,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  discountBob?: number;

  @ApiPropertyOptional({
    description: 'Si es true crea el presupuesto en estado BORRADOR; por defecto APROBADO',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  asDraft?: boolean;
}

export class OdontogramToothEntryViewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: '16' })
  toothCode: string;

  @ApiProperty({ enum: ToothSurface })
  surface: ToothSurface;

  @ApiProperty({ example: 'CARIES' })
  conditionCode: ToothConditionCode | string;

  @ApiProperty({ example: 'Caries dental' })
  conditionLabel: string;

  @ApiProperty({ example: '#EF4444' })
  conditionColor: string;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;
}

export class OdontogramVersionViewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  odontogramId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  appointmentId: string | null;

  @ApiProperty({ example: 1 })
  versionNumber: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  previousVersionId: string | null;

  @ApiProperty({ enum: DentitionType })
  dentitionType: DentitionType;

  @ApiPropertyOptional({ nullable: true })
  summaryNotes: string | null;

  @ApiPropertyOptional({ nullable: true })
  correctionReason: string | null;

  @ApiProperty({ format: 'uuid' })
  authorId: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: () => [OdontogramToothEntryViewDto] })
  toothEntries: OdontogramToothEntryViewDto[];
}

export class OdontogramCurrentResponseDto {
  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  odontogramId: string | null;

  @ApiProperty({ enum: ['EDIT', 'READ_ONLY'] })
  mode: 'EDIT' | 'READ_ONLY';

  @ApiProperty()
  canEdit: boolean;

  @ApiPropertyOptional({ type: () => OdontogramVersionViewDto, nullable: true })
  currentVersion: OdontogramVersionViewDto | null;

  @ApiProperty()
  versionCount: number;

  @ApiProperty()
  catalogSummary: {
    totalPermanentTeeth: number;
    totalTemporalTeeth: number;
    conditions: readonly DentalConditionDefinition[];
  };
}

export class ObservationLinkResponseDto {
  @ApiProperty()
  token: string;

  @ApiProperty()
  observationPath: string;

  @ApiProperty()
  apiPath: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ example: 'READ_ONLY' })
  mode: 'READ_ONLY';

  @ApiProperty({ example: false })
  canEdit: false;

  @ApiProperty({ example: 'odontogram_readonly' })
  purpose: 'odontogram_readonly';

  @ApiProperty()
  expiresAt: string;

  @ApiProperty()
  expiresInHours: number;
}

export class SanitizedOdontogramVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  versionNumber: number;

  @ApiProperty({ enum: DentitionType })
  dentitionType: DentitionType;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: () => [OdontogramToothEntryViewDto] })
  toothEntries: OdontogramToothEntryViewDto[];
}

export class ObservationTimelineItemDto {
  @ApiProperty()
  versionNumber: number;

  @ApiProperty({ enum: DentitionType })
  dentitionType: DentitionType;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  entryCount: number;
}

export class EndUserObservationResponseDto {
  @ApiProperty({ example: 'READ_ONLY' })
  mode: 'READ_ONLY';

  @ApiProperty({ example: false })
  canEdit: false;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  odontogramId: string | null;

  @ApiProperty()
  expiresAt: string;

  @ApiPropertyOptional({ type: () => SanitizedOdontogramVersionDto, nullable: true })
  currentVersion: SanitizedOdontogramVersionDto | null;

  @ApiProperty({ type: () => [ObservationTimelineItemDto] })
  versionTimeline: ObservationTimelineItemDto[];

  @ApiProperty()
  conditionLegend: readonly DentalConditionDefinition[];
}

export class TreatmentPlanItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  treatmentPlanId: string;

  @ApiPropertyOptional({ nullable: true })
  toothCode: string | null;

  @ApiPropertyOptional({ enum: ToothSurface, nullable: true })
  surface: ToothSurface | null;

  @ApiProperty()
  procedureName: string;

  @ApiProperty({ example: '180.50' })
  estimatedPriceBob: string;

  @ApiProperty({ enum: TreatmentPlanItemStatus })
  status: TreatmentPlanItemStatus;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class TreatmentPlanResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ format: 'uuid' })
  authorId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: TreatmentPlanStatus })
  status: TreatmentPlanStatus;

  @ApiProperty({ example: 'BOB' })
  currency: 'BOB';

  @ApiProperty({ example: '350.00' })
  estimatedTotalBob: string;

  @ApiProperty({ type: () => [TreatmentPlanItemResponseDto] })
  items: TreatmentPlanItemResponseDto[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
