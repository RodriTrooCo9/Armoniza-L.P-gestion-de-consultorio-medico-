import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BudgetStatus, PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { addCentavos, toCentavos, toPrismaDecimal } from './money.util';

export const BUDGET_WITH_DETAILS_INCLUDE = {
  items: {
    orderBy: { id: 'asc' as const },
  },
  payments: {
    orderBy: { paidAt: 'desc' as const },
  },
} satisfies Prisma.BudgetInclude;

export type BudgetItemRecord = Prisma.BudgetItemGetPayload<Record<string, never>>;
export type PaymentRecord = Prisma.PaymentGetPayload<Record<string, never>>;
export type BudgetWithDetailsRecord = Prisma.BudgetGetPayload<{
  include: typeof BUDGET_WITH_DETAILS_INCLUDE;
}>;
export type PaymentWithBudgetRecord = Prisma.PaymentGetPayload<{
  include: { budget: true };
}>;

export interface CreateBudgetItemPersistenceInput {
  treatmentPlanItemId: string | null;
  description: string;
  quantity: number;
  unitPriceCentavos: number;
  totalCentavos: number;
}

export interface CreateBudgetPersistenceInput {
  patientId: string;
  treatmentPlanId: string | null;
  status: BudgetStatus;
  subtotalCentavos: number;
  discountCentavos: number;
  totalCentavos: number;
  createdById: string;
  items: CreateBudgetItemPersistenceInput[];
}

export interface RecordPaymentAtomicInput {
  budgetId: string;
  receiptNumber: string;
  amountCentavos: number;
  method: PaymentMethod;
  reference: string | null;
  receivedById: string;
  paidAt: Date;
}

export interface VoidPaymentAtomicInput {
  paymentId: string;
  voidReason: string;
  voidedById: string;
  voidedAt: Date;
}

/**
 * Repositorio exclusivo del módulo `caja` (Single Writer sobre budgets, budget_items y payments).
 * Prohibido exponer borrado físico sobre presupuestos o pagos (invariante RF-26).
 */
@Injectable()
export class CajaRepository {
  constructor(private readonly db: PrismaService) {}

  findBudgetsByPatientId(patientId: string): Promise<BudgetWithDetailsRecord[]> {
    return this.db.budget.findMany({
      where: { patientId },
      include: BUDGET_WITH_DETAILS_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  findBudgetById(budgetId: string): Promise<BudgetWithDetailsRecord | null> {
    return this.db.budget.findUnique({
      where: { id: budgetId },
      include: BUDGET_WITH_DETAILS_INCLUDE,
    });
  }

  findPaymentWithBudgetById(paymentId: string): Promise<PaymentWithBudgetRecord | null> {
    return this.db.payment.findUnique({
      where: { id: paymentId },
      include: { budget: true },
    });
  }

  findPaymentsInWindow(startUtc: Date, endUtc: Date): Promise<PaymentRecord[]> {
    return this.db.payment.findMany({
      where: {
        paidAt: {
          gte: startUtc,
          lt: endUtc,
        },
      },
      orderBy: { paidAt: 'asc' },
    });
  }

  createBudget(input: CreateBudgetPersistenceInput): Promise<BudgetWithDetailsRecord> {
    return this.db.budget.create({
      data: {
        patientId: input.patientId,
        treatmentPlanId: input.treatmentPlanId,
        status: input.status,
        subtotalBob: toPrismaDecimal(input.subtotalCentavos),
        discountBob: toPrismaDecimal(input.discountCentavos),
        totalBob: toPrismaDecimal(input.totalCentavos),
        paidTotalBob: toPrismaDecimal(0),
        balanceBob: toPrismaDecimal(input.totalCentavos),
        createdById: input.createdById,
        items: {
          create: input.items.map((item) => ({
            treatmentPlanItemId: item.treatmentPlanItemId,
            description: item.description,
            quantity: item.quantity,
            unitPriceBob: toPrismaDecimal(item.unitPriceCentavos),
            totalBob: toPrismaDecimal(item.totalCentavos),
          })),
        },
      },
      include: BUDGET_WITH_DETAILS_INCLUDE,
    });
  }

  updateBudgetStatus(budgetId: string, status: BudgetStatus): Promise<BudgetWithDetailsRecord> {
    return this.db.budget.update({
      where: { id: budgetId },
      data: { status },
      include: BUDGET_WITH_DETAILS_INCLUDE,
    });
  }

  /**
   * Registra un pago y actualiza saldo/estado del presupuesto dentro de una transacción atómica.
   */
  recordPaymentAtomic(
    input: RecordPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    return this.db.$transaction(async (tx) => {
      const budget = await tx.budget.findUnique({
        where: { id: input.budgetId },
      });

      if (!budget) {
        throw new NotFoundException('Presupuesto no encontrado');
      }

      if (
        budget.status !== BudgetStatus.APROBADO &&
        budget.status !== BudgetStatus.PARCIALMENTE_PAGADO
      ) {
        throw new BadRequestException(
          'Solo se pueden registrar pagos sobre presupuestos en estado APROBADO o PARCIALMENTE_PAGADO',
        );
      }

      const totalCentavos = toCentavos(budget.totalBob, 'totalBob');
      const paidCentavos = toCentavos(budget.paidTotalBob, 'paidTotalBob');
      const balanceCentavos = toCentavos(budget.balanceBob, 'balanceBob');

      if (input.amountCentavos <= 0) {
        throw new BadRequestException('El monto del pago debe ser mayor a 0.00 BOB');
      }

      if (input.amountCentavos > balanceCentavos) {
        throw new BadRequestException(
          'El monto del pago excede el saldo pendiente del presupuesto',
        );
      }

      const newPaidCentavos = addCentavos(paidCentavos, input.amountCentavos);
      const newBalanceCentavos = totalCentavos - newPaidCentavos;
      const newStatus =
        newBalanceCentavos === 0 ? BudgetStatus.PAGADO : BudgetStatus.PARCIALMENTE_PAGADO;

      const payment = await tx.payment.create({
        data: {
          budgetId: budget.id,
          patientId: budget.patientId,
          receiptNumber: input.receiptNumber,
          amountBob: toPrismaDecimal(input.amountCentavos),
          method: input.method,
          reference: input.reference,
          status: PaymentStatus.REGISTRADO,
          receivedById: input.receivedById,
          paidAt: input.paidAt,
        },
      });

      const updatedBudget = await tx.budget.update({
        where: { id: budget.id },
        data: {
          paidTotalBob: toPrismaDecimal(newPaidCentavos),
          balanceBob: toPrismaDecimal(newBalanceCentavos),
          status: newStatus,
        },
        include: BUDGET_WITH_DETAILS_INCLUDE,
      });

      return { payment, budget: updatedBudget };
    });
  }

  /**
   * Anula un pago sin borrarlo físicamente y revierte saldo/estado del presupuesto atómicamente.
   */
  voidPaymentAtomic(
    input: VoidPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    return this.db.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: input.paymentId },
        include: { budget: true },
      });

      if (!payment) {
        throw new NotFoundException('Pago no encontrado');
      }

      if (payment.status === PaymentStatus.ANULADO) {
        throw new BadRequestException('El pago ya fue anulado previamente');
      }

      const paymentCentavos = toCentavos(payment.amountBob, 'amountBob');
      const totalCentavos = toCentavos(payment.budget.totalBob, 'totalBob');
      const paidCentavos = toCentavos(payment.budget.paidTotalBob, 'paidTotalBob');

      const newPaidCentavos = paidCentavos - paymentCentavos;
      if (newPaidCentavos < 0) {
        throw new BadRequestException(
          'Inconsistencia financiera: el monto anulado supera el total pagado del presupuesto',
        );
      }

      const newBalanceCentavos = totalCentavos - newPaidCentavos;
      const newBudgetStatus =
        newPaidCentavos === 0 ? BudgetStatus.APROBADO : BudgetStatus.PARCIALMENTE_PAGADO;

      const voidedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.ANULADO,
          voidReason: input.voidReason,
          voidedById: input.voidedById,
          voidedAt: input.voidedAt,
        },
      });

      const updatedBudget = await tx.budget.update({
        where: { id: payment.budgetId },
        data: {
          paidTotalBob: toPrismaDecimal(newPaidCentavos),
          balanceBob: toPrismaDecimal(newBalanceCentavos),
          status: newBudgetStatus,
        },
        include: BUDGET_WITH_DETAILS_INCLUDE,
      });

      return { payment: voidedPayment, budget: updatedBudget };
    });
  }
}
