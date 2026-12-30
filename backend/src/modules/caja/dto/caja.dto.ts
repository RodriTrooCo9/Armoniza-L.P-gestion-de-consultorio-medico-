import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BudgetStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateBudgetItemDto {
  @ApiPropertyOptional({
    description: 'UUID opcional del ítem del plan de tratamiento odontológico asociado',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  treatmentPlanItemId?: string;

  @ApiProperty({
    description: 'Descripción del procedimiento o concepto presupuestado',
    example: 'Restauración con resina pieza 16 cara oclusal',
    minLength: 2,
    maxLength: 250,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(250)
  description: string;

  @ApiProperty({
    description: 'Cantidad entera del ítem (>= 1)',
    example: 1,
    minimum: 1,
    maximum: 10000,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;

  @ApiProperty({
    description: 'Precio unitario en Bolivianos (BOB), DECIMAL(12,2) >= 0',
    example: 250.5,
    minimum: 0,
  })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  unitPriceBob: number;
}

export class CreateBudgetDto {
  @ApiProperty({
    description: 'UUID del paciente activo',
    format: 'uuid',
  })
  @IsUUID()
  patientId: string;

  @ApiPropertyOptional({
    description: 'UUID opcional del plan de tratamiento de origen',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  treatmentPlanId?: string;

  @ApiProperty({
    description: 'Lista de ítems del presupuesto (mínimo 1)',
    type: [CreateBudgetItemDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateBudgetItemDto)
  items: CreateBudgetItemDto[];

  @ApiPropertyOptional({
    description: 'Descuento opcional en BOB (0 <= discountBob <= subtotalBob)',
    example: 50,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  discountBob?: number;

  @ApiPropertyOptional({
    description: 'Si es true crea el presupuesto en estado BORRADOR; por defecto APROBADO',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  asDraft?: boolean;
}

export class VoidBudgetDto {
  @ApiPropertyOptional({
    description: 'Motivo opcional de anulación del presupuesto',
    example: 'Paciente desistió del presupuesto antes de realizar pagos',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class RecordPaymentDto {
  @ApiProperty({
    description: 'Monto del pago en BOB (> 0 y <= saldo pendiente)',
    example: 400,
    minimum: 0.01,
  })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  amountBob: number;

  @ApiProperty({
    description: 'Método de pago aceptado en Bolivia',
    enum: PaymentMethod,
    example: PaymentMethod.QR,
  })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional({
    description: 'Referencia bancaria, número de operación QR o voucher',
    example: 'QR-TEST-987654',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @ApiPropertyOptional({
    description: 'Fecha y hora del pago en formato ISO-8601 (UTC). Por defecto momento actual',
    example: '2026-05-10T15:30:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  paidAt?: string;
}

export class VoidPaymentDto {
  @ApiProperty({
    description: 'Motivo obligatorio de anulación del pago (nunca se elimina físicamente)',
    example: 'Duplicado por error de registro en caja',
    minLength: 3,
    maxLength: 300,
  })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  voidReason: string;
}

export class QueryDailyClosingDto {
  @ApiPropertyOptional({
    description: 'Fecha de cierre diario en zona America/La_Paz (YYYY-MM-DD). Por defecto hoy',
    example: '2026-05-10',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'date debe tener formato YYYY-MM-DD',
  })
  date?: string;
}

// ============================================================================
// Response DTOs (Swagger / OpenAPI)
// ============================================================================

export class BudgetItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  budgetId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  treatmentPlanItemId: string | null;

  @ApiProperty()
  description: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ example: '250.00' })
  unitPriceBob: string;

  @ApiProperty({ example: '250.00' })
  totalBob: string;
}

export class PaymentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  budgetId: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ example: 'REC-20260510-A1B2C3' })
  receiptNumber: string;

  @ApiProperty({ example: '400.00' })
  amountBob: string;

  @ApiProperty({ enum: PaymentMethod })
  method: PaymentMethod;

  @ApiPropertyOptional({ nullable: true })
  reference: string | null;

  @ApiProperty({ enum: PaymentStatus })
  status: PaymentStatus;

  @ApiPropertyOptional({ nullable: true })
  voidReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  voidedById: string | null;

  @ApiPropertyOptional({ nullable: true })
  voidedAt: Date | null;

  @ApiProperty({ format: 'uuid' })
  receivedById: string;

  @ApiProperty()
  paidAt: Date;

  @ApiProperty()
  createdAt: Date;
}

export class BudgetResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  treatmentPlanId: string | null;

  @ApiProperty({ enum: BudgetStatus })
  status: BudgetStatus;

  @ApiProperty({ example: 'BOB' })
  currency: 'BOB';

  @ApiProperty({ example: '1000.00' })
  subtotalBob: string;

  @ApiProperty({ example: '0.00' })
  discountBob: string;

  @ApiProperty({ example: '1000.00' })
  totalBob: string;

  @ApiProperty({ example: '400.00' })
  paidTotalBob: string;

  @ApiProperty({ example: '600.00' })
  balanceBob: string;

  @ApiProperty({ format: 'uuid' })
  createdById: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty({ type: [BudgetItemResponseDto] })
  items: BudgetItemResponseDto[];

  @ApiProperty({ type: [PaymentResponseDto] })
  payments: PaymentResponseDto[];
}

export class PatientBudgetsSummaryResponseDto {
  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ example: 'BOB' })
  currency: 'BOB';

  @ApiProperty({ example: '600.00' })
  totalPendingBalanceBob: string;

  @ApiProperty({ type: [BudgetResponseDto] })
  budgets: BudgetResponseDto[];
}

export class PaymentMutationResponseDto {
  @ApiProperty({ type: PaymentResponseDto })
  payment: PaymentResponseDto;

  @ApiProperty({ type: BudgetResponseDto })
  budget: BudgetResponseDto;
}

export class InternalReceiptBudgetSummaryDto {
  @ApiProperty({ enum: BudgetStatus })
  status: BudgetStatus;

  @ApiProperty({ example: '1000.00' })
  totalBob: string;

  @ApiProperty({ example: '400.00' })
  paidTotalBob: string;

  @ApiProperty({ example: '600.00' })
  balanceBob: string;
}

export class InternalReceiptResponseDto {
  @ApiProperty({ example: 'COMPROBANTE_INTERNO_NO_SIAT' })
  fiscalType: 'COMPROBANTE_INTERNO_NO_SIAT';

  @ApiProperty({
    example: 'Comprobante interno de caja sin validez fiscal SIAT.',
  })
  disclaimer: string;

  @ApiProperty({ example: 'BOB' })
  currency: 'BOB';

  @ApiProperty({ example: 'America/La_Paz' })
  timeZone: 'America/La_Paz';

  @ApiProperty({ format: 'uuid' })
  paymentId: string;

  @ApiProperty({ example: 'REC-20260510-A1B2C3' })
  receiptNumber: string;

  @ApiProperty({ format: 'uuid' })
  budgetId: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ enum: PaymentMethod })
  method: PaymentMethod;

  @ApiPropertyOptional({ nullable: true })
  reference: string | null;

  @ApiProperty({ enum: PaymentStatus })
  status: PaymentStatus;

  @ApiProperty({ example: '400.00' })
  amountBob: string;

  @ApiProperty({ example: 'BOB 400.00' })
  formattedAmount: string;

  @ApiProperty({ format: 'uuid' })
  receivedById: string;

  @ApiProperty({ example: '2026-05-10T15:30:00.000Z' })
  paidAtUtc: string;

  @ApiProperty({ example: '2026-05-10T11:30:00.000-04:00' })
  paidAtLocal: string;

  @ApiPropertyOptional({ nullable: true })
  voidReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  voidedById: string | null;

  @ApiPropertyOptional({ nullable: true })
  voidedAtUtc: string | null;

  @ApiProperty({ type: InternalReceiptBudgetSummaryDto })
  budgetSummary: InternalReceiptBudgetSummaryDto;
}

export class DailyClosingMethodBreakdownDto {
  @ApiProperty({ enum: PaymentMethod })
  method: PaymentMethod;

  @ApiProperty({ example: 2 })
  count: number;

  @ApiProperty({ example: '650.00' })
  totalBob: string;
}

export class DailyClosingResponseDto {
  @ApiProperty({ example: '2026-05-10' })
  date: string;

  @ApiProperty({ example: 'America/La_Paz' })
  timeZone: 'America/La_Paz';

  @ApiProperty({ example: 'BOB' })
  currency: 'BOB';

  @ApiProperty({ example: '2026-05-10T04:00:00.000Z' })
  windowStartUtc: string;

  @ApiProperty({ example: '2026-05-11T04:00:00.000Z' })
  windowEndUtc: string;

  @ApiProperty({ example: '1250.00' })
  grandTotalBob: string;

  @ApiProperty({ example: 3 })
  registeredCount: number;

  @ApiProperty({ example: 1 })
  voidedCount: number;

  @ApiProperty({ example: '200.00' })
  voidedTotalBob: string;

  @ApiProperty({ type: [DailyClosingMethodBreakdownDto] })
  byMethod: DailyClosingMethodBreakdownDto[];
}
