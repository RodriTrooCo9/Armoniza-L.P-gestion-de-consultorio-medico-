import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import { CajaActor, CajaService } from './caja.service';
import {
  BudgetResponseDto,
  CreateBudgetDto,
  DailyClosingResponseDto,
  InternalReceiptResponseDto,
  PatientBudgetsSummaryResponseDto,
  PaymentMutationResponseDto,
  QueryDailyClosingDto,
  RecordPaymentDto,
  VoidBudgetDto,
  VoidPaymentDto,
} from './dto/caja.dto';

type AuthenticatedRequest = Request & { user: CajaActor };

function extractContext(req: AuthenticatedRequest) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

@ApiTags('caja')
@ApiBearerAuth()
@Controller('caja')
export class CajaController {
  constructor(private readonly service: CajaService) {}

  @Get('paciente/:patientId/presupuestos')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_READ)
  @ApiOperation({
    summary:
      'Lista los presupuestos del paciente con ítems, pagos y saldo pendiente acumulado en BOB',
  })
  @ApiOkResponse({ type: PatientBudgetsSummaryResponseDto })
  getPatientBudgets(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ) {
    return this.service.getPatientBudgets(req.user, patientId);
  }

  @Get('presupuestos/:budgetId')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_READ)
  @ApiOperation({
    summary: 'Obtiene el detalle de un presupuesto específico con sus ítems y pagos',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  getBudgetById(@Req() req: AuthenticatedRequest, @Param('budgetId') budgetId: string) {
    return this.service.getBudgetById(req.user, budgetId);
  }

  @Post('presupuestos')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_WRITE)
  @ApiOperation({
    summary:
      'Crea un presupuesto en BOB (exacto en centavos) para un paciente activo, opcionalmente vinculado a un plan de tratamiento',
  })
  @ApiCreatedResponse({ type: BudgetResponseDto })
  createBudget(@Req() req: AuthenticatedRequest, @Body() dto: CreateBudgetDto) {
    return this.service.createBudget(req.user, dto, extractContext(req));
  }

  @Patch('presupuestos/:budgetId/aprobar')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_WRITE)
  @ApiOperation({
    summary: 'Aprueba un presupuesto en estado BORRADOR (BORRADOR -> APROBADO)',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  approveBudget(@Req() req: AuthenticatedRequest, @Param('budgetId') budgetId: string) {
    return this.service.approveBudget(req.user, budgetId, extractContext(req));
  }

  @Patch('presupuestos/:budgetId/anular')
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.CAJA_VOID)
  @ApiOperation({
    summary:
      'Anula un presupuesto en estado BORRADOR o APROBADO sin pagos registrados (exclusivo ADMIN)',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  voidBudget(
    @Req() req: AuthenticatedRequest,
    @Param('budgetId') budgetId: string,
    @Body() dto: VoidBudgetDto,
  ) {
    return this.service.voidBudget(req.user, budgetId, dto, extractContext(req));
  }

  @Post('presupuestos/:budgetId/pagos')
  @Roles(Role.ADMIN, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_WRITE)
  @ApiOperation({
    summary:
      'Registra un pago parcial o total en BOB (EFECTIVO, QR, TRANSFERENCIA, TARJETA) y actualiza saldo atómicamente',
  })
  @ApiCreatedResponse({ type: PaymentMutationResponseDto })
  recordPayment(
    @Req() req: AuthenticatedRequest,
    @Param('budgetId') budgetId: string,
    @Body() dto: RecordPaymentDto,
  ) {
    return this.service.recordPayment(req.user, budgetId, dto, extractContext(req));
  }

  @Get('pagos/:paymentId/comprobante')
  @Roles(Role.ADMIN, Role.ODONTOLOGO, Role.MEDICO, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_READ)
  @ApiOperation({
    summary:
      'Emite comprobante interno de pago en BOB (no fiscal SIAT) con horario America/La_Paz',
  })
  @ApiOkResponse({ type: InternalReceiptResponseDto })
  getInternalReceipt(@Req() req: AuthenticatedRequest, @Param('paymentId') paymentId: string) {
    return this.service.getInternalReceipt(req.user, paymentId);
  }

  @Post('pagos/:paymentId/anulacion')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN)
  @RequirePermissions(Permission.CAJA_VOID)
  @ApiOperation({
    summary:
      'Anula un pago de forma auditada sin borrado físico y restaura el saldo del presupuesto (exclusivo ADMIN)',
  })
  @ApiOkResponse({ type: PaymentMutationResponseDto })
  voidPayment(
    @Req() req: AuthenticatedRequest,
    @Param('paymentId') paymentId: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.service.voidPayment(req.user, paymentId, dto, extractContext(req));
  }

  @Get('cierre-diario')
  @Roles(Role.ADMIN, Role.RECEPCION)
  @RequirePermissions(Permission.CAJA_READ)
  @ApiOperation({
    summary:
      'Emite el cierre diario de caja en America/La_Paz agrupado por método de pago (excluye pagos anulados del total)',
  })
  @ApiOkResponse({ type: DailyClosingResponseDto })
  getDailyClosing(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueryDailyClosingDto,
  ) {
    return this.service.getDailyClosing(req.user, query);
  }
}
