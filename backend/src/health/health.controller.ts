import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../platform/prisma/prisma.service';
import { PublicRoute } from '../platform/http/public-route';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  timestampUtc: string;
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @PublicRoute()
  @ApiOperation({ summary: 'Verifica estado de la API y conexión a PostgreSQL' })
  @ApiOkResponse({ description: 'Estado del servicio y base de datos' })
  async check(): Promise<HealthResponse> {
    let database: 'up' | 'down' = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }

    return {
      status: database === 'up' ? 'ok' : 'degraded',
      database,
      timestampUtc: new Date().toISOString(),
    };
  }
}
