import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ClinicalNoteType } from '@prisma/client';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateClinicalNoteDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Identificador UUID del paciente activo',
  })
  @IsUUID()
  patientId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Identificador UUID opcional de la cita asociada',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string | null;

  @ApiProperty({
    enum: ClinicalNoteType,
    example: ClinicalNoteType.EVOLUCION,
    description: 'Tipo de registro clínico',
  })
  @IsEnum(ClinicalNoteType)
  noteType: ClinicalNoteType;

  @ApiProperty({
    example: 'Control odontológico post-restauración',
    maxLength: 200,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @ApiProperty({
    example: 'Paciente refiere remisión de sensibilidad térmica en pieza 16. Oclusión estable.',
    maxLength: 20000,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  content: string;

  @ApiPropertyOptional({
    example: 'K02.1',
    maxLength: 32,
    description: 'Código diagnóstico CIE-10 opcional',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  diagnosisCode?: string | null;

  @ApiPropertyOptional({
    description: 'Receta estructurada opcional en formato JSON',
    example: {
      medications: [
        { name: 'Ibuprofeno 400mg', dosage: '1 comprimido cada 8 horas', durationDays: 3 },
      ],
    },
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  prescriptionJson?: Record<string, unknown> | null;
}

export class CreateClinicalNoteCorrectionDto {
  @ApiProperty({
    example: 'Corrección de código CIE-10 y precisión de dosis en receta',
    maxLength: 300,
    description: 'Motivo obligatorio de la corrección (append-only)',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  correctionReason: string;

  @ApiProperty({
    example: 'Control odontológico post-restauración (corregido)',
    maxLength: 200,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @ApiProperty({
    example: 'Paciente refiere remisión de sensibilidad en pieza 16. Se ajusta pauta analgésica.',
    maxLength: 20000,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  content: string;

  @ApiPropertyOptional({
    example: 'K02.2',
    maxLength: 32,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  diagnosisCode?: string | null;

  @ApiPropertyOptional({
    description: 'Receta estructurada opcional en formato JSON',
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  prescriptionJson?: Record<string, unknown> | null;
}

export class UploadClinicalAttachmentDto {
  @ApiProperty({
    example: 'radiografia-periapical-16.png',
    maxLength: 255,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  originalFilename: string;

  @ApiProperty({
    example: 'image/png',
    enum: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    description: 'Tipo MIME declarado (verificado contra los magic bytes reales del archivo)',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  mimeType: string;

  @ApiProperty({
    description: 'Contenido binario del archivo codificado en Base64 (máximo 10 MB decodificados)',
  })
  @IsString()
  @MinLength(1)
  contentBase64: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Identificador UUID opcional de la nota clínica a la que se vincula el adjunto',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  clinicalNoteId?: string | null;
}

export class ClinicalNoteVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clinicalNoteId: string;

  @ApiProperty({ example: 1 })
  versionNumber: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  previousVersionId: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty()
  content: string;

  @ApiPropertyOptional({ nullable: true })
  diagnosisCode: string | null;

  @ApiPropertyOptional({ nullable: true })
  prescriptionJson: unknown;

  @ApiPropertyOptional({ nullable: true })
  correctionReason: string | null;

  @ApiProperty({ format: 'uuid' })
  authorId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class ClinicalNoteWithCurrentVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  appointmentId: string | null;

  @ApiProperty({ enum: ClinicalNoteType })
  noteType: ClinicalNoteType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  currentVersionId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ example: 1 })
  versionCount: number;

  @ApiPropertyOptional({ type: ClinicalNoteVersionDto, nullable: true })
  currentVersion: ClinicalNoteVersionDto | null;
}

export class ClinicalNoteVersionsHistoryDto {
  @ApiProperty({ format: 'uuid' })
  noteId: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  appointmentId: string | null;

  @ApiProperty({ enum: ClinicalNoteType })
  noteType: ClinicalNoteType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  currentVersionId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: [ClinicalNoteVersionDto] })
  versions: ClinicalNoteVersionDto[];
}

export class ClinicalAttachmentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  clinicalNoteId: string | null;

  @ApiProperty()
  originalFilename: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ example: 24576 })
  sizeBytes: number;

  @ApiProperty({ example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' })
  sha256: string;

  @ApiProperty({ format: 'uuid' })
  uploadedById: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
