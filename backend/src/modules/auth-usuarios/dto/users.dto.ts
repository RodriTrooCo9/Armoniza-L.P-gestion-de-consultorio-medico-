import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'dra.morales@consultorio.test' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'Dra. Valeria Morales' })
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  fullName: string;

  @ApiProperty({
    description: 'Contraseña inicial (mínimo 15 caracteres; se guarda con Argon2id)',
    example: 'ClaveSeguraFicticia2026!',
  })
  @IsString()
  @MinLength(15)
  @MaxLength(256)
  password: string;

  @ApiProperty({ enum: Role, example: Role.ODONTOLOGO })
  @IsEnum(Role)
  role: Role;

  @ApiPropertyOptional({ example: 'Odontología General' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  specialty?: string;

  @ApiPropertyOptional({ example: 'MAT-OD-12345' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  professionalLicense?: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'Dra. Valeria Morales Quispe' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  fullName?: string;

  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ example: 'Endodoncia' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  specialty?: string | null;

  @ApiPropertyOptional({ example: 'MAT-OD-12345' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  professionalLicense?: string | null;

  @ApiPropertyOptional({ description: 'Desactivación lógica; revoca sesiones activas' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
