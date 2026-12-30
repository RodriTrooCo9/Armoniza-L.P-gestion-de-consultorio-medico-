import { ApiProperty } from '@nestjs/swagger';

/**
 * DTOs de documentación Swagger/OpenAPI para AuthController.
 * Se usan únicamente con `@ApiBody({ type: ... })` para mantener intacta la validación en runtime de `AuthService`.
 */
export class LoginSwaggerDto {
  @ApiProperty({
    description: 'Correo electrónico institucional del personal',
    example: 'odontologo@consultorio.test',
    format: 'email',
    maxLength: 255,
  })
  email: string;

  @ApiProperty({
    description: 'Contraseña verificada con Argon2id',
    example: 'ConsultorioDev2026!',
    format: 'password',
    maxLength: 256,
  })
  password: string;
}

export class RefreshTokenSwaggerDto {
  @ApiProperty({
    description: 'Refresh token opaco de un solo uso (43 caracteres base64url)',
    example: 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-AbCdE',
  })
  refreshToken: string;
}

export class ChangePasswordSwaggerDto {
  @ApiProperty({
    description: 'Contraseña actual del usuario autenticado',
    example: 'ConsultorioDev2026!',
    format: 'password',
  })
  currentPassword: string;

  @ApiProperty({
    description: 'Nueva contraseña distinta de la actual (mínimo 15 caracteres)',
    example: 'NuevaClaveSegura_2026!',
    format: 'password',
    minLength: 15,
    maxLength: 256,
  })
  newPassword: string;
}
