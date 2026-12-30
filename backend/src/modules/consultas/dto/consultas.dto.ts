import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TemplateSchemaDefinition } from '../template-schema.validator';

export class QueryTemplatesDto {
  @ApiPropertyOptional({
    example: 'MEDICINA_GENERAL',
    maxLength: 64,
    description: 'Filtrar plantillas por código de especialidad',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  specialtyCode?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Filtrar plantillas activas o inactivas',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSpecialtyTemplateDto {
  @ApiProperty({
    example: 'MEDICINA_GENERAL',
    maxLength: 64,
    description: 'Código de especialidad (se normaliza a mayúsculas)',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  specialtyCode: string;

  @ApiProperty({
    example: 'Consulta de Medicina General',
    maxLength: 150,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Indica si la nueva versión de plantilla se crea activa',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    description:
      'Definición del formulario con secciones y campos tipados (text, textarea, number, date, select, multiselect, boolean)',
    example: {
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
              required: false,
              min: 34,
              max: 43,
            },
          ],
        },
      ],
    },
  })
  @IsObject()
  schemaJson: TemplateSchemaDefinition;
}

export class UpdateTemplateStatusDto {
  @ApiProperty({
    example: false,
    description: 'Nuevo estado activo/inactivo de la versión de plantilla',
  })
  @IsBoolean()
  isActive: boolean;
}

export class CreateConsultationDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Identificador UUID del paciente activo',
  })
  @IsUUID()
  patientId: string;

  @ApiProperty({
    format: 'uuid',
    description: 'Identificador UUID de la plantilla de especialidad activa',
  })
  @IsUUID()
  templateId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Identificador UUID opcional de la cita asociada',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string | null;

  @ApiProperty({
    description: 'Respuestas del formulario validadas en backend contra el esquema de la plantilla',
    example: {
      presionArterial: '120/80',
      temperaturaC: 36.7,
    },
  })
  @IsObject()
  answersJson: Record<string, unknown>;
}

export class CreateConsultationCorrectionDto {
  @ApiProperty({
    example: 'Se actualiza lectura de presión arterial tras segunda medición en reposo',
    maxLength: 300,
    description: 'Motivo obligatorio de la corrección append-only',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  correctionReason: string;

  @ApiProperty({
    description:
      'Respuestas corregidas validadas contra el esquema de la versión ORIGINAL de plantilla de la consulta',
    example: {
      presionArterial: '118/76',
      temperaturaC: 36.6,
    },
  })
  @IsObject()
  answersJson: Record<string, unknown>;
}

export class SpecialtyTemplateSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'MEDICINA_GENERAL' })
  specialtyCode: string;

  @ApiProperty({ example: 'Consulta de Medicina General' })
  name: string;

  @ApiProperty({ example: 1 })
  versionNumber: number;

  @ApiProperty({ example: true })
  isActive: boolean;
}

export class SpecialtyTemplateDto extends SpecialtyTemplateSummaryDto {
  @ApiProperty({ description: 'Esquema JSON validado de la plantilla' })
  schemaJson: unknown;

  @ApiProperty({ format: 'uuid' })
  createdById: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class ConsultationVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  consultationId: string;

  @ApiProperty({ example: 1 })
  versionNumber: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  previousVersionId: string | null;

  @ApiProperty({ description: 'Respuestas clínicas inmutables de esta versión' })
  answersJson: unknown;

  @ApiPropertyOptional({ nullable: true })
  correctionReason: string | null;

  @ApiProperty({ format: 'uuid' })
  authorId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class ConsultationWithCurrentVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  appointmentId: string | null;

  @ApiProperty({ format: 'uuid' })
  templateId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  currentVersionId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: SpecialtyTemplateSummaryDto })
  template: SpecialtyTemplateSummaryDto;

  @ApiProperty({ example: 1 })
  versionCount: number;

  @ApiPropertyOptional({ type: ConsultationVersionDto, nullable: true })
  currentVersion: ConsultationVersionDto | null;
}

export class ConsultationVersionsHistoryDto {
  @ApiProperty({ format: 'uuid' })
  consultationId: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  appointmentId: string | null;

  @ApiProperty({ format: 'uuid' })
  templateId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  currentVersionId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: SpecialtyTemplateSummaryDto })
  template: SpecialtyTemplateSummaryDto;

  @ApiProperty({ type: [ConsultationVersionDto] })
  versions: ConsultationVersionDto[];
}
