import { HttpException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthModule } from './auth-usuarios.module';
import { AuthService } from './auth.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AuthModule, { logger: ['error'] });
  try {
    await app.get(AuthService).provisionInitialAdmin(
      process.env.BOOTSTRAP_ADMIN_EMAIL,
      process.env.BOOTSTRAP_ADMIN_NAME,
      process.env.BOOTSTRAP_ADMIN_PASSWORD,
    );
    console.info('Cuenta ADMIN inicial creada.');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof HttpException ? error.message : 'No se pudo crear la cuenta ADMIN inicial.');
  process.exitCode = 1;
});
