import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BudgetStatus, PaymentMethod, PaymentStatus, Prisma, Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import { DateTime } from 'luxon';
import { randomBytes } from 'node:crypto';
import { hasPermission, Permission } from '../../platform/auth/permissions';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { AuditRequestContext } from '../auditoria/auditoria.service';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  BudgetItemRecord,
  BudgetWithDetailsRecord,
  CajaRepository,
  CreateBudgetItemPersistenceInput,
  PaymentRecord,
} from './caja.repository';
import {
  BudgetItemResponseDto,
  BudgetResponseDto,
  CreateBudgetDto,
  DailyClosingResponseDto,
  InternalReceiptResponseDto,
  PatientBudgetsSummaryResponseDto,
  PaymentMutationResponseDto,
  PaymentResponseDto,
  QueryDailyClosingDto,
  RecordPaymentDto,
  VoidBudgetDto,
  VoidPaymentDto,
} from './dto/caja.dto';
import { addCentavos, formatBob, fromCentavos, multiplyCentavos, toCentavos } from './money.util';

export const CAJA_TIMEZONE = 'America/La_Paz' as const;
export const CAJA_CURRENCY = 'BOB' as const;
export const NON_FISCAL_RECEIPT_TYPE = 'COMPROBANTE_INTERNO_NO_SIAT' as const;

const ALL_PAYMENT_METHODS: readonly PaymentMethod[] = Object.freeze([
  PaymentMethod.EFECTIVO,
  PaymentMethod.QR,
  PaymentMethod.TRANSFERENCIA,
  PaymentMethod.TARJETA,
]);

const PAYMENT_OPERATOR_ROLES: readonly Role[] = Object.freeze([Role.ADMIN, Role.RECEPCION]);

export interface CajaActor {
  id: string;
  role: Role;
  sessionId?: string;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function assertUuid(value: string, fieldName: string): void {
  if (!isUUID(value)) {
    throw new BadRequestException(`${fieldName} debe ser un UUID válido`);
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function generateReceiptNumber(paidAt: Date): string {
  const localDate = DateTime.fromJSDate(paidAt, { zone: 'utc' })
    .setZone(CAJA_TIMEZONE)
    .toFormat('yyyyLLdd');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `REC-${localDate}-${suffix}`;
}

function toBudgetItemDto(record: BudgetItemRecord): BudgetItemResponseDto {
  return {
    id: record.id,
    budgetId: record.budgetId,
    treatmentPlanItemId: record.treatmentPlanItemId,
    description: record.description,
    quantity: record.quantity,
    unitPriceBob: fromCentavos(toCentavos(record.unitPriceBob, 'unitPriceBob')),
    totalBob: fromCentavos(toCentavos(record.totalBob, 'totalBob')),
  };
}

function toPaymentDto(record: PaymentRecord): PaymentResponseDto {
  return {
    id: record.id,
    budgetId: record.budgetId,
    patientId: record.patientId,
    receiptNumber: record.receiptNumber,
    amountBob: fromCentavos(toCentavos(record.amountBob, 'amountBob')),
    method: record.method,
    reference: record.reference,
    status: record.status,
    voidReason: record.voidReason,
    voidedById: record.voidedById,
    voidedAt: record.voidedAt,
    receivedById: record.receivedById,
    paidAt: record.paidAt,
    createdAt: record.createdAt,
  };
}

function toBudgetDto(record: BudgetWithDetailsRecord): BudgetResponseDto {
  return {
    id: record.id,
    patientId: record.patientId,
    treatmentPlanId: record.treatmentPlanId,
    status: record.status,
    currency: CAJA_CURRENCY,
    subtotalBob: fromCentavos(toCentavos(record.subtotalBob, 'subtotalBob')),
    discountBob: fromCentavos(toCentavos(record.discountBob, 'discountBob')),
    totalBob: fromCentavos(toCentavos(record.totalBob, 'totalBob')),
    paidTotalBob: fromCentavos(toCentavos(record.paidTotalBob, 'paidTotalBob')),
    balanceBob: fromCentavos(toCentavos(record.balanceBob, 'balanceBob')),
    createdById: record.createdById,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    items: record.items.map(toBudgetItemDto),
    payments: record.payments.map(toPaymentDto),
  };
}

@Injectable()
export class CajaService {
  constructor(
    private readonly repository: CajaRepository,
    private readonly pacientes: PacientesService,
    private readonly audit: AuditoriaService,
  ) {}

  private assertPermission(actor: CajaActor | undefined, permission: Permission): asserts actor is CajaActor {
    if (!actor?.id || !actor?.role || !hasPermission(actor.role, permission)) {
      throw new ForbiddenException('No tienes permisos suficientes para esta operación en caja');
    }
  }

  private assertRole(
    actor: CajaActor | undefined,
    allowedRoles: readonly Role[],
    permission: Permission,
  ): asserts actor is CajaActor {
    this.assertPermission(actor, permission);
    if (!allowedRoles.includes(actor.role)) {
      throw new ForbiddenException('Tu rol no está autorizado para esta operación en caja');
    }
  }

  async getPatientBudgets(
    actor: CajaActor,
    patientId: string,
  ): Promise<PatientBudgetsSummaryResponseDto> {
    this.assertPermission(actor, Permission.CAJA_READ);
    assertUuid(patientId, 'patientId');

    const budgets = await this.repository.findBudgetsByPatientId(patientId);

    let pendingBalanceCentavos = 0;
    for (const budget of budgets) {
      if (
        budget.status === BudgetStatus.APROBADO ||
        budget.status === BudgetStatus.PARCIALMENTE_PAGADO
      ) {
        pendingBalanceCentavos = addCentavos(
          pendingBalanceCentavos,
          toCentavos(budget.balanceBob, 'balanceBob'),
        );
      }
    }

    return {
      patientId,
      currency: CAJA_CURRENCY,
      totalPendingBalanceBob: fromCentavos(pendingBalanceCentavos),
      budgets: budgets.map(toBudgetDto),
    };
  }

  async getBudgetById(actor: CajaActor, budgetId: string): Promise<BudgetResponseDto> {
    this.assertPermission(actor, Permission.CAJA_READ);
    assertUuid(budgetId, 'budgetId');

    const budget = await this.repository.findBudgetById(budgetId);
    if (!budget) {
      throw new NotFoundException('Presupuesto no encontrado');
    }

    return toBudgetDto(budget);
  }

  async createBudget(
    actor: CajaActor,
    dto: CreateBudgetDto,
    context?: AuditRequestContext,
  ): Promise<BudgetResponseDto> {
    this.assertPermission(actor, Permission.CAJA_WRITE);
    assertUuid(dto.patientId, 'patientId');

    if (dto.treatmentPlanId !== undefined) {
      assertUuid(dto.treatmentPlanId, 'treatmentPlanId');
    }

    await this.pacientes.requireActive(dto.patientId);

    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('El presupuesto debe incluir al menos un ítem');
    }

    let subtotalCentavos = 0;
    const persistenceItems: CreateBudgetItemPersistenceInput[] = dto.items.map((item, idx) => {
      const description = item.description?.trim() ?? '';
      if (description.length < 2) {
        throw new BadRequestException(
          `La descripción del ítem #${idx + 1} debe tener al menos 2 caracteres`,
        );
      }

      if (item.treatmentPlanItemId !== undefined) {
        assertUuid(item.treatmentPlanItemId, `items[${idx}].treatmentPlanItemId`);
      }

      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        throw new BadRequestException(
          `La cantidad del ítem #${idx + 1} debe ser un entero mayor o igual a 1`,
        );
      }

      const unitPriceCentavos = toCentavos(item.unitPriceBob, `items[${idx}].unitPriceBob`);
      if (unitPriceCentavos < 0) {
        throw new BadRequestException(
          `El precio unitario del ítem #${idx + 1} debe ser mayor o igual a 0`,
        );
      }

      const totalCentavos = multiplyCentavos(unitPriceCentavos, item.quantity);
      subtotalCentavos = addCentavos(subtotalCentavos, totalCentavos);

      return {
        treatmentPlanItemId: item.treatmentPlanItemId ?? null,
        description,
        quantity: item.quantity,
        unitPriceCentavos,
        totalCentavos,
      };
    });

    const discountCentavos =
      dto.discountBob !== undefined ? toCentavos(dto.discountBob, 'discountBob') : 0;
    if (discountCentavos < 0 || discountCentavos > subtotalCentavos) {
      throw new BadRequestException(
        'El descuento debe ser mayor o igual a 0 y no puede superar el subtotal del presupuesto',
      );
    }

    const totalCentavos = subtotalCentavos - discountCentavos;
    const status = dto.asDraft ? BudgetStatus.BORRADOR : BudgetStatus.APROBADO;

    const created = await this.repository.createBudget({
      patientId: dto.patientId,
      treatmentPlanId: dto.treatmentPlanId ?? null,
      status,
      subtotalCentavos,
      discountCentavos,
      totalCentavos,
      createdById: actor.id,
      items: persistenceItems,
    });

    await this.audit.registrarEvento({
      action: 'PRESUPUESTO_CREADO',
      module: 'caja',
      resourceType: 'BUDGET',
      resourceId: created.id,
      patientId: created.patientId,
      actor,
      context,
      metadata: {
        status: created.status,
        itemCount: created.items.length,
        subtotalBob: fromCentavos(subtotalCentavos),
        discountBob: fromCentavos(discountCentavos),
        totalBob: fromCentavos(totalCentavos),
        treatmentPlanId: created.treatmentPlanId,
      },
    });

    return toBudgetDto(created);
  }

  async approveBudget(
    actor: CajaActor,
    budgetId: string,
    context?: AuditRequestContext,
  ): Promise<BudgetResponseDto> {
    this.assertPermission(actor, Permission.CAJA_WRITE);
    assertUuid(budgetId, 'budgetId');

    const budget = await this.repository.findBudgetById(budgetId);
    if (!budget) {
      throw new NotFoundException('Presupuesto no encontrado');
    }

    if (budget.status !== BudgetStatus.BORRADOR) {
      throw new BadRequestException('Solo se puede aprobar un presupuesto en estado BORRADOR');
    }

    const updated = await this.repository.updateBudgetStatus(budgetId, BudgetStatus.APROBADO);

    await this.audit.registrarEvento({
      action: 'PRESUPUESTO_APROBADO',
      module: 'caja',
      resourceType: 'BUDGET',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        previousStatus: BudgetStatus.BORRADOR,
        newStatus: BudgetStatus.APROBADO,
        totalBob: fromCentavos(toCentavos(updated.totalBob, 'totalBob')),
      },
    });

    return toBudgetDto(updated);
  }

  async voidBudget(
    actor: CajaActor,
    budgetId: string,
    dto?: VoidBudgetDto,
    context?: AuditRequestContext,
  ): Promise<BudgetResponseDto> {
    this.assertRole(actor, [Role.ADMIN], Permission.CAJA_VOID);
    assertUuid(budgetId, 'budgetId');

    const budget = await this.repository.findBudgetById(budgetId);
    if (!budget) {
      throw new NotFoundException('Presupuesto no encontrado');
    }

    if (budget.status !== BudgetStatus.BORRADOR && budget.status !== BudgetStatus.APROBADO) {
      throw new BadRequestException(
        'Solo se pueden anular presupuestos en estado BORRADOR o APROBADO sin pagos registrados',
      );
    }

    const paidCentavos = toCentavos(budget.paidTotalBob, 'paidTotalBob');
    if (paidCentavos !== 0) {
      throw new BadRequestException(
        'No se puede anular un presupuesto con pagos registrados; anule primero los pagos',
      );
    }

    const updated = await this.repository.updateBudgetStatus(budgetId, BudgetStatus.ANULADO);
    const reason = normalizeOptionalString(dto?.reason);

    await this.audit.registrarEvento({
      action: 'PRESUPUESTO_ANULADO',
      module: 'caja',
      resourceType: 'BUDGET',
      resourceId: updated.id,
      patientId: updated.patientId,
      actor,
      context,
      metadata: {
        previousStatus: budget.status,
        newStatus: BudgetStatus.ANULADO,
        reason,
      },
    });

    return toBudgetDto(updated);
  }

  async recordPayment(
    actor: CajaActor,
    budgetId: string,
    dto: RecordPaymentDto,
    context?: AuditRequestContext,
  ): Promise<PaymentMutationResponseDto> {
    this.assertRole(actor, PAYMENT_OPERATOR_ROLES, Permission.CAJA_WRITE);
    assertUuid(budgetId, 'budgetId');

    if (!Object.values(PaymentMethod).includes(dto.method)) {
      throw new BadRequestException('Método de pago inválido');
    }

    const amountCentavos = toCentavos(dto.amountBob, 'amountBob');
    if (amountCentavos <= 0) {
      throw new BadRequestException('El monto del pago debe ser mayor a 0.00 BOB');
    }

    const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(paidAt.getTime())) {
      throw new BadRequestException('Fecha de pago (paidAt) inválida');
    }

    const existingBudget = await this.repository.findBudgetById(budgetId);
    if (!existingBudget) {
      throw new NotFoundException('Presupuesto no encontrado');
    }

    if (
      existingBudget.status !== BudgetStatus.APROBADO &&
      existingBudget.status !== BudgetStatus.PARCIALMENTE_PAGADO
    ) {
      throw new BadRequestException(
        'Solo se pueden registrar pagos sobre presupuestos en estado APROBADO o PARCIALMENTE_PAGADO',
      );
    }

    const currentBalanceCentavos = toCentavos(existingBudget.balanceBob, 'balanceBob');
    if (amountCentavos > currentBalanceCentavos) {
      throw new BadRequestException(
        `El monto del pago (${fromCentavos(amountCentavos)} BOB) excede el saldo pendiente (${fromCentavos(currentBalanceCentavos)} BOB)`,
      );
    }

    const reference = normalizeOptionalString(dto.reference);

    let result: { payment: PaymentRecord; budget: BudgetWithDetailsRecord } | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const receiptNumber = generateReceiptNumber(paidAt);
      try {
        result = await this.repository.recordPaymentAtomic({
          budgetId,
          receiptNumber,
          amountCentavos,
          method: dto.method,
          reference,
          receivedById: actor.id,
          paidAt,
        });
        break;
      } catch (error) {
        if (isUniqueConstraintError(error) && attempt < 2) {
          continue;
        }
        throw error;
      }
    }

    if (!result) {
      throw new BadRequestException('No fue posible generar un número de comprobante único');
    }

    await this.audit.registrarEvento({
      action: 'PAGO_REGISTRADO',
      module: 'caja',
      resourceType: 'PAYMENT',
      resourceId: result.payment.id,
      patientId: result.payment.patientId,
      actor,
      context,
      metadata: {
        budgetId: result.budget.id,
        receiptNumber: result.payment.receiptNumber,
        amountBob: fromCentavos(amountCentavos),
        method: result.payment.method,
        newBalanceBob: fromCentavos(toCentavos(result.budget.balanceBob, 'balanceBob')),
        newBudgetStatus: result.budget.status,
      },
    });

    return {
      payment: toPaymentDto(result.payment),
      budget: toBudgetDto(result.budget),
    };
  }

  async getInternalReceipt(
    actor: CajaActor,
    paymentId: string,
  ): Promise<InternalReceiptResponseDto> {
    this.assertPermission(actor, Permission.CAJA_READ);
    assertUuid(paymentId, 'paymentId');

    const payment = await this.repository.findPaymentWithBudgetById(paymentId);
    if (!payment) {
      throw new NotFoundException('Pago no encontrado');
    }

    const amountCentavos = toCentavos(payment.amountBob, 'amountBob');
    const paidAtLocal = DateTime.fromJSDate(payment.paidAt, { zone: 'utc' })
      .setZone(CAJA_TIMEZONE)
      .toISO();

    return {
      fiscalType: NON_FISCAL_RECEIPT_TYPE,
      disclaimer: 'Comprobante interno de caja sin validez fiscal SIAT.',
      currency: CAJA_CURRENCY,
      timeZone: CAJA_TIMEZONE,
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      budgetId: payment.budgetId,
      patientId: payment.patientId,
      method: payment.method,
      reference: payment.reference,
      status: payment.status,
      amountBob: fromCentavos(amountCentavos),
      formattedAmount: formatBob(amountCentavos),
      receivedById: payment.receivedById,
      paidAtUtc: payment.paidAt.toISOString(),
      paidAtLocal: paidAtLocal ?? payment.paidAt.toISOString(),
      voidReason: payment.voidReason,
      voidedById: payment.voidedById,
      voidedAtUtc: payment.voidedAt ? payment.voidedAt.toISOString() : null,
      budgetSummary: {
        status: payment.budget.status,
        totalBob: fromCentavos(toCentavos(payment.budget.totalBob, 'totalBob')),
        paidTotalBob: fromCentavos(toCentavos(payment.budget.paidTotalBob, 'paidTotalBob')),
        balanceBob: fromCentavos(toCentavos(payment.budget.balanceBob, 'balanceBob')),
      },
    };
  }

  async voidPayment(
    actor: CajaActor,
    paymentId: string,
    dto: VoidPaymentDto,
    context?: AuditRequestContext,
  ): Promise<PaymentMutationResponseDto> {
    this.assertRole(actor, [Role.ADMIN], Permission.CAJA_VOID);
    assertUuid(paymentId, 'paymentId');

    const voidReason = dto.voidReason?.trim() ?? '';
    if (voidReason.length < 3) {
      throw new BadRequestException(
        'Debe especificar un motivo válido de anulación (mínimo 3 caracteres)',
      );
    }

    const existingPayment = await this.repository.findPaymentWithBudgetById(paymentId);
    if (!existingPayment) {
      throw new NotFoundException('Pago no encontrado');
    }

    if (existingPayment.status === PaymentStatus.ANULADO) {
      throw new BadRequestException('El pago ya fue anulado previamente');
    }

    const result = await this.repository.voidPaymentAtomic({
      paymentId,
      voidReason,
      voidedById: actor.id,
      voidedAt: new Date(),
    });

    await this.audit.registrarEvento({
      action: 'PAGO_ANULADO',
      module: 'caja',
      resourceType: 'PAYMENT',
      resourceId: result.payment.id,
      patientId: result.payment.patientId,
      actor,
      context,
      metadata: {
        budgetId: result.budget.id,
        receiptNumber: result.payment.receiptNumber,
        amountBob: fromCentavos(toCentavos(result.payment.amountBob, 'amountBob')),
        voidReason,
        restoredBalanceBob: fromCentavos(toCentavos(result.budget.balanceBob, 'balanceBob')),
        newBudgetStatus: result.budget.status,
      },
    });

    return {
      payment: toPaymentDto(result.payment),
      budget: toBudgetDto(result.budget),
    };
  }

  async getDailyClosing(
    actor: CajaActor,
    query?: QueryDailyClosingDto,
  ): Promise<DailyClosingResponseDto> {
    this.assertRole(actor, PAYMENT_OPERATOR_ROLES, Permission.CAJA_READ);

    let localDay: DateTime;
    if (query?.date !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)) {
        throw new BadRequestException('date debe tener formato YYYY-MM-DD');
      }
      localDay = DateTime.fromISO(query.date, { zone: CAJA_TIMEZONE });
      if (!localDay.isValid || localDay.toISODate() !== query.date) {
        throw new BadRequestException('La fecha solicitada para el cierre diario es inválida');
      }
      localDay = localDay.startOf('day');
    } else {
      localDay = DateTime.now().setZone(CAJA_TIMEZONE).startOf('day');
    }

    const windowStartUtc = localDay.toUTC().toJSDate();
    const windowEndUtc = localDay.plus({ days: 1 }).toUTC().toJSDate();

    const payments = await this.repository.findPaymentsInWindow(windowStartUtc, windowEndUtc);

    const methodBuckets: Record<PaymentMethod, { count: number; totalCentavos: number }> = {
      [PaymentMethod.EFECTIVO]: { count: 0, totalCentavos: 0 },
      [PaymentMethod.QR]: { count: 0, totalCentavos: 0 },
      [PaymentMethod.TRANSFERENCIA]: { count: 0, totalCentavos: 0 },
      [PaymentMethod.TARJETA]: { count: 0, totalCentavos: 0 },
    };

    let grandTotalCentavos = 0;
    let registeredCount = 0;
    let voidedCount = 0;
    let voidedTotalCentavos = 0;

    for (const payment of payments) {
      const centavos = toCentavos(payment.amountBob, 'amountBob');
      if (payment.status === PaymentStatus.REGISTRADO) {
        methodBuckets[payment.method].count += 1;
        methodBuckets[payment.method].totalCentavos = addCentavos(
          methodBuckets[payment.method].totalCentavos,
          centavos,
        );
        registeredCount += 1;
        grandTotalCentavos = addCentavos(grandTotalCentavos, centavos);
      } else if (payment.status === PaymentStatus.ANULADO) {
        voidedCount += 1;
        voidedTotalCentavos = addCentavos(voidedTotalCentavos, centavos);
      }
    }

    return {
      date: localDay.toISODate()!,
      timeZone: CAJA_TIMEZONE,
      currency: CAJA_CURRENCY,
      windowStartUtc: windowStartUtc.toISOString(),
      windowEndUtc: windowEndUtc.toISOString(),
      grandTotalBob: fromCentavos(grandTotalCentavos),
      registeredCount,
      voidedCount,
      voidedTotalBob: fromCentavos(voidedTotalCentavos),
      byMethod: ALL_PAYMENT_METHODS.map((method) => ({
        method,
        count: methodBuckets[method].count,
        totalBob: fromCentavos(methodBuckets[method].totalCentavos),
      })),
    };
  }
}
