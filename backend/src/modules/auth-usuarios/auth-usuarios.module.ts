import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Header,
  HttpCode,
  Injectable,
  Module,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Request } from 'express';
import { PUBLIC_ROUTE, PublicRoute } from '../../platform/http/public-route';
import { PrismaModule } from '../../platform/prisma/prisma.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { AuthRepository } from './auth.repository';
import { AuthService, StaffSession } from './auth.service';
import {
  ChangePasswordSwaggerDto,
  LoginSwaggerDto,
  RefreshTokenSwaggerDto,
} from './dto/auth.dto';
import { UsersController } from './users.controller';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';

type AuthenticatedRequest = Request & { user: StaffSession };

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    request.user = await this.auth.authenticate(request.headers.authorization);
    return true;
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Inicia sesión con email y contraseña Argon2id' })
  @ApiBody({ type: LoginSwaggerDto })
  login(@Body('email') email: unknown, @Body('password') password: unknown) {
    return this.auth.login(email, password);
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Rota refresh token de un solo uso y emite nuevo par de tokens' })
  @ApiBody({ type: RefreshTokenSwaggerDto })
  refresh(@Body('refreshToken') token: unknown) {
    return this.auth.refresh(token);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cierra la sesión actual revocando el refresh token' })
  logout(@Req() request: AuthenticatedRequest) {
    return this.auth.logout(request.user);
  }

  @Patch('password')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cambia la contraseña propia y revoca sesiones previas' })
  @ApiBody({ type: ChangePasswordSwaggerDto })
  changePassword(
    @Req() request: AuthenticatedRequest,
    @Body('currentPassword') current: unknown,
    @Body('newPassword') replacement: unknown,
  ) {
    return this.auth.changePassword(request.user, current, replacement);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Devuelve el perfil del usuario autenticado, sus permisos y capacidades de odontograma',
  })
  me(@Req() request: AuthenticatedRequest) {
    return this.users.getMyProfile(request.user);
  }
}

@Module({
  imports: [
    PrismaModule,
    AuditoriaModule,
    JwtModule.register({}),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 30 }]),
  ],
  controllers: [AuthController, UsersController],
  providers: [AuthService, AuthRepository, UsersService, UsersRepository, StaffAuthGuard],
  exports: [AuthService, UsersService, StaffAuthGuard],
})
export class AuthModule {}

export { AuthModule as AuthUsuariosModule };
