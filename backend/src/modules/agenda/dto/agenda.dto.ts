import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AppointmentStatus, ResourceType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const TIME_HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function transformQueryBoolean({ value }: { value: unknown }): unknown {
  if (value === 'true' || value === true) return true;
  if (value === 'false' || value === false) return false;
  return value;
}

export class QueryResourcesDto {
  @ApiPropertyOptional({ enum: ResourceType, example: ResourceType.SILLON })
  @IsOptional()
  @IsEnum(ResourceType)
  type?: ResourceType;

  @ApiPropertyOptional({ description: 'Filtrar por estado activo (true/false)', example: true })
  @IsOptional()
  @Transform(transformQueryBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class CreateResourceDto {
  @ApiProperty({ example: 'Sillón Odontológico 1', minLength: 2, maxLength: 120 })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @ApiProperty({ enum: ResourceType, example: ResourceType.SILLON })
  @IsEnum(ResourceType)
  type: ResourceType;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateResourceDto {
  @ApiPropertyOptional({ example: 'Sillón Odontológico Norte', minLength: 2, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ enum: ResourceType })
  @IsOptional()
  @IsEnum(ResourceType)
  type?: ResourceType;

  @ApiPropertyOptional({ description: 'Activar o desactivar lógicamente el recurso' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QuerySchedulesDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  professionalId?: string;

  @ApiPropertyOptional({ description: 'Día de la semana (0 = Domingo .. 6 = Sábado)', minimum: 0, maximum: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek?: number;

  @ApiPropertyOptional({ description: 'Filtrar por estado activo (true/false)' })
  @IsOptional()
  @Transform(transformQueryBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class CreateScheduleDto {
  @ApiProperty({ format: 'uuid', description: 'ID del profesional activo (ODONTOLOGO o MEDICO)' })
  @IsUUID()
  professionalId: string;

  @ApiProperty({ description: '0 = Domingo .. 6 = Sábado', minimum: 0, maximum: 6, example: 1 })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek: number;

  @ApiProperty({ description: 'Hora de inicio HH:MM en America/La_Paz', example: '08:30' })
  @IsString()
  @Matches(TIME_HH_MM_PATTERN, { message: 'startTime debe tener formato HH:MM (00:00 a 23:59)' })
  startTime: string;

  @ApiProperty({ description: 'Hora de fin HH:MM en America/La_Paz', example: '12:30' })
  @IsString()
  @Matches(TIME_HH_MM_PATTERN, { message: 'endTime debe tener formato HH:MM (00:00 a 23:59)' })
  endTime: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateScheduleDto {
  @ApiPropertyOptional({ description: '0 = Domingo .. 6 = Sábado', minimum: 0, maximum: 6 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek?: number;

  @ApiPropertyOptional({ description: 'Hora de inicio HH:MM en America/La_Paz', example: '09:00' })
  @IsOptional()
  @IsString()
  @Matches(TIME_HH_MM_PATTERN, { message: 'startTime debe tener formato HH:MM (00:00 a 23:59)' })
  startTime?: string;

  @ApiPropertyOptional({ description: 'Hora de fin HH:MM en America/La_Paz', example: '13:00' })
  @IsOptional()
  @IsString()
  @Matches(TIME_HH_MM_PATTERN, { message: 'endTime debe tener formato HH:MM (00:00 a 23:59)' })
  endTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryAppointmentsDto {
  @ApiPropertyOptional({ description: 'Inicio del rango (YYYY-MM-DD o ISO-8601)', example: '2040-01-12' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'Fin del rango (YYYY-MM-DD o ISO-8601)', example: '2040-01-19' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  professionalId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  resourceId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional({ enum: AppointmentStatus })
  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;
}

export class UpdateAppointmentStatusDto {
  @ApiProperty({
    enum: AppointmentStatus,
    description:
      'Nuevo estado operativo (transiciones válidas entre PROGRAMADA, CONFIRMADA, EN_ATENCION, ATENDIDA, NO_ASISTIO)',
    example: AppointmentStatus.CONFIRMADA,
  })
  @IsEnum(AppointmentStatus)
  status: AppointmentStatus;
}
