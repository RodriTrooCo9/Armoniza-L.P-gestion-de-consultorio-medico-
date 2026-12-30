import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

function parseOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return value;
}

export class QueryPatientsDto {
  @ApiPropertyOptional({
    description: 'Búsqueda por nombre, apellido, CI o teléfono',
    example: 'Quispe',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({
    description: 'Filtrar por estado activo/inactivo del paciente',
    example: true,
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class GetPatientQueryDto {
  @ApiPropertyOptional({
    description:
      'Solo para roles clínicos (ODONTOLOGO, MEDICO): incluir o no la última versión del perfil médico (true por defecto). Ignorado para RECEPCION y ADMIN.',
    default: true,
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  includeMedicalProfile?: boolean;
}

export class CreatePatientDto {
  @ApiPropertyOptional({ example: '8451290' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  ci?: string | null;

  @ApiPropertyOptional({ example: '1A' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  ciComplement?: string | null;

  @ApiProperty({ example: 'Lucía' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  firstName: string;

  @ApiProperty({ example: 'Mamani Flores' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  lastName: string;

  @ApiPropertyOptional({ example: '1994-06-18', description: 'Fecha de nacimiento ISO (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  birthDate?: string | null;

  @ApiPropertyOptional({ example: 'F' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sex?: string | null;

  @ApiPropertyOptional({ example: '71234567' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string | null;

  @ApiPropertyOptional({ example: 'lucia.ficticia@example.test' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({ example: 'Av. 6 de Agosto Nro. 123, La Paz' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ example: 'Carlos Mamani (Tutor)' })
  @IsOptional()
  @IsString()
  @MaxLength(180)
  guardianName?: string | null;

  @ApiPropertyOptional({ example: '76543210' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  guardianPhone?: string | null;
}

export class UpdatePatientDto {
  @ApiPropertyOptional({ example: '8451290' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  ci?: string | null;

  @ApiPropertyOptional({ example: '1A' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  ciComplement?: string | null;

  @ApiPropertyOptional({ example: 'Lucía Elena' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Mamani Flores' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  lastName?: string;

  @ApiPropertyOptional({ example: '1994-06-18' })
  @IsOptional()
  @IsDateString()
  birthDate?: string | null;

  @ApiPropertyOptional({ example: 'F' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sex?: string | null;

  @ApiPropertyOptional({ example: '71234568' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string | null;

  @ApiPropertyOptional({ example: 'lucia.actualizada@example.test' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({ example: 'Zona Sopocachi, La Paz' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ example: 'Carlos Mamani' })
  @IsOptional()
  @IsString()
  @MaxLength(180)
  guardianName?: string | null;

  @ApiPropertyOptional({ example: '76543210' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  guardianPhone?: string | null;

  @ApiPropertyOptional({
    description: 'Desactivación lógica (false) o reactivación (true). Nunca borrado físico.',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateMedicalProfileDto {
  @ApiPropertyOptional({ example: 'Alergia a la penicilina' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  allergies?: string | null;

  @ApiPropertyOptional({ example: 'Hipertensión arterial controlada' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  chronicConditions?: string | null;

  @ApiPropertyOptional({ example: 'Losartán 50mg cada 24h' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  currentMedications?: string | null;

  @ApiPropertyOptional({ example: 'O+' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  bloodType?: string | null;

  @ApiPropertyOptional({ example: 'Requiere profilaxis previa en procedimientos invasivos' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string | null;

  @ApiPropertyOptional({
    example: 'Actualización por nueva medicación reportada en consulta',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  changeReason?: string | null;
}

export class PatientAdminDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ nullable: true })
  ci: string | null;

  @ApiPropertyOptional({ nullable: true })
  ciComplement: string | null;

  @ApiProperty()
  firstName: string;

  @ApiProperty()
  lastName: string;

  @ApiPropertyOptional({ nullable: true, type: String, format: 'date-time' })
  birthDate: Date | null;

  @ApiPropertyOptional({ nullable: true })
  sex: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true })
  guardianName: string | null;

  @ApiPropertyOptional({ nullable: true })
  guardianPhone: string | null;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class PatientMedicalProfileDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ example: 1 })
  versionNumber: number;

  @ApiPropertyOptional({ nullable: true })
  allergies: string | null;

  @ApiPropertyOptional({ nullable: true })
  chronicConditions: string | null;

  @ApiPropertyOptional({ nullable: true })
  currentMedications: string | null;

  @ApiPropertyOptional({ nullable: true })
  bloodType: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true })
  changeReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  previousVersionId: string | null;

  @ApiProperty({ format: 'uuid' })
  createdById: string;

  @ApiProperty()
  createdAt: Date;
}

export class PatientClinicalDetailDto extends PatientAdminDto {
  @ApiPropertyOptional({ type: () => PatientMedicalProfileDto, nullable: true })
  medicalProfile: PatientMedicalProfileDto | null;
}

export class PaginatedPatientsDto {
  @ApiProperty({ type: () => [PatientAdminDto] })
  items: PatientAdminDto[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  limit: number;

  @ApiProperty()
  offset: number;
}
