import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BudgetStatus, PaymentMethod, PaymentStatus, Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { PacientesService } from '../pacientes/pacientes.module';
import {
  BudgetWithDetailsRecord,
  CajaRepository,
  CreateBudgetPersistenceInput,
  PaymentRecord,
  PaymentWithBudgetRecord,
  RecordPaymentAtomicInput,
  VoidPaymentAtomicInput,
} from './caja.repository';
import { CAJA_CURRENCY, CAJA_TIMEZONE, CajaActor, CajaService, NON_FISCAL_RECEIPT_TYPE } from './caja.service';
import { addCentavos, formatBob, fromCentavos, multiplyCentavos, toCentavos, toPrismaDecimal } from './money.util';

class InMemoryCajaRepository {
  readonly budgets = new Map<string, BudgetWithDetailsRecord>();
  readonly payments = new Map<string, PaymentRecord>();

  async findBudgetsByPatientId(patientId: string): Promise<BudgetWithDetailsRecord[]> {
    return Array.from(this.budgets.values())
      .filter((b) => b.patientId === patientId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((b) => this.hydrateBudget(b.id)!);
  }

  async findBudgetById(budgetId: string): Promise<BudgetWithDetailsRecord | null> {
    return this.hydrateBudget(budgetId);
  }

  async findPaymentWithBudgetById(paymentId: string): Promise<PaymentWithBudgetRecord | null> {
    const payment = this.payments.get(paymentId);
    if (!payment) return null;
    const budget = this.budgets.get(payment.budgetId);
    if (!budget) return null;
    return {
      ...payment,
      budget: {
        id: budget.id,
        patientId: budget.patientId,
        treatmentPlanId: budget.treatmentPlanId,
        status: budget.status,
        subtotalBob: budget.subtotalBob,
        discountBob: budget.discountBob,
        totalBob: budget.totalBob,
        paidTotalBob: budget.paidTotalBob,
        balanceBob: budget.balanceBob,
        createdById: budget.createdById,
        createdAt: budget.createdAt,
        updatedAt: budget.updatedAt,
      },
    };
  }

  async findPaymentsInWindow(startUtc: Date, endUtc: Date): Promise<PaymentRecord[]> {
    return Array.from(this.payments.values())
      .filter((p) => p.paidAt >= startUtc && p.paidAt < endUtc)
      .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  }

  async createBudget(input: CreateBudgetPersistenceInput): Promise<BudgetWithDetailsRecord> {
    const now = new Date();
    const id = randomUUID();
    const budget: BudgetWithDetailsRecord = {
      id,
      patientId: input.patientId,
      treatmentPlanId: input.treatmentPlanId,
      status: input.status,
      subtotalBob: toPrismaDecimal(input.subtotalCentavos),
      discountBob: toPrismaDecimal(input.discountCentavos),
      totalBob: toPrismaDecimal(input.totalCentavos),
      paidTotalBob: toPrismaDecimal(0),
      balanceBob: toPrismaDecimal(input.totalCentavos),
      createdById: input.createdById,
      createdAt: now,
      updatedAt: now,
      items: input.items.map((item) => ({
        id: randomUUID(),
        budgetId: id,
        treatmentPlanItemId: item.treatmentPlanItemId,
        description: item.description,
        quantity: item.quantity,
        unitPriceBob: toPrismaDecimal(item.unitPriceCentavos),
        totalBob: toPrismaDecimal(item.totalCentavos),
      })),
      payments: [],
    };
    this.budgets.set(id, budget);
    return this.hydrateBudget(id)!;
  }

  async updateBudgetStatus(budgetId: string, status: BudgetStatus): Promise<BudgetWithDetailsRecord> {
    const existing = this.budgets.get(budgetId);
    if (!existing) throw new NotFoundException('Presupuesto no encontrado');
    existing.status = status;
    existing.updatedAt = new Date();
    return this.hydrateBudget(budgetId)!;
  }

  async recordPaymentAtomic(
    input: RecordPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    const budget = this.budgets.get(input.budgetId);
    if (!budget) throw new NotFoundException('Presupuesto no encontrado');
    if (
      budget.status !== BudgetStatus.APROBADO &&
      budget.status !== BudgetStatus.PARCIALMENTE_PAGADO
    ) {
      throw new BadRequestException('Estado de presupuesto inválido para registrar pago');
    }

    const totalCentavos = toCentavos(budget.totalBob);
    const paidCentavos = toCentavos(budget.paidTotalBob);
    const balanceCentavos = toCentavos(budget.balanceBob);
    if (input.amountCentavos <= 0 || input.amountCentavos > balanceCentavos) {
      throw new BadRequestException('Monto inválido o superior al saldo');
    }

    const newPaidCentavos = paidCentavos + input.amountCentavos;
    const newBalanceCentavos = totalCentavos - newPaidCentavos;

    const payment: PaymentRecord = {
      id: randomUUID(),
      budgetId: budget.id,
      patientId: budget.patientId,
      receiptNumber: input.receiptNumber,
      amountBob: toPrismaDecimal(input.amountCentavos),
      method: input.method,
      reference: input.reference,
      status: PaymentStatus.REGISTRADO,
      voidReason: null,
      voidedById: null,
      voidedAt: null,
      receivedById: input.receivedById,
      paidAt: input.paidAt,
      createdAt: new Date(),
    };
    this.payments.set(payment.id, payment);

    budget.paidTotalBob = toPrismaDecimal(newPaidCentavos);
    budget.balanceBob = toPrismaDecimal(newBalanceCentavos);
    budget.status =
      newBalanceCentavos === 0 ? BudgetStatus.PAGADO : BudgetStatus.PARCIALMENTE_PAGADO;
    budget.updatedAt = new Date();

    return { payment, budget: this.hydrateBudget(budget.id)! };
  }

  async voidPaymentAtomic(
    input: VoidPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (payment.status === PaymentStatus.ANULADO) {
      throw new BadRequestException('El pago ya fue anulado previamente');
    }

    const budget = this.budgets.get(payment.budgetId)!;
    const paymentCentavos = toCentavos(payment.amountBob);
    const totalCentavos = toCentavos(budget.totalBob);
    const paidCentavos = toCentavos(budget.paidTotalBob);
    const newPaidCentavos = paidCentavos - paymentCentavos;
    const newBalanceCentavos = totalCentavos - newPaidCentavos;

    payment.status = PaymentStatus.ANULADO;
    payment.voidReason = input.voidReason;
    payment.voidedById = input.voidedById;
    payment.voidedAt = input.voidedAt;

    budget.paidTotalBob = toPrismaDecimal(newPaidCentavos);
    budget.balanceBob = toPrismaDecimal(newBalanceCentavos);
    budget.status =
      newPaidCentavos === 0 ? BudgetStatus.APROBADO : BudgetStatus.PARCIALMENTE_PAGADO;
    budget.updatedAt = new Date();

    return { payment, budget: this.hydrateBudget(budget.id)! };
  }

  private hydrateBudget(id: string): BudgetWithDetailsRecord | null {
    const budget = this.budgets.get(id);
    if (!budget) return null;
    const payments = Array.from(this.payments.values())
      .filter((p) => p.budgetId === id)
      .sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime());
    return {
      ...budget,
      items: [...budget.items],
      payments,
    };
  }
}

describe('CajaService & money.util (Fase 7 — datos 100% ficticios)', () => {
  let repo: InMemoryCajaRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarEvento: jest.Mock };
  let service: CajaService;

  const patientId = '20000000-0000-4000-8000-000000000101';
  const treatmentPlanId = '20000000-0000-4000-8000-000000000201';
  const treatmentPlanItemId = '20000000-0000-4000-8000-000000000301';

  const adminActor: CajaActor = {
    id: '10000000-0000-4000-8000-000000000001',
    role: Role.ADMIN,
  };
  const recepcionActor: CajaActor = {
    id: '10000000-0000-4000-8000-000000000004',
    role: Role.RECEPCION,
  };
  const odontologoActor: CajaActor = {
    id: '10000000-0000-4000-8000-000000000002',
    role: Role.ODONTOLOGO,
  };
  const medicoActor: CajaActor = {
    id: '10000000-0000-4000-8000-000000000003',
    role: Role.MEDICO,
  };

  beforeEach(() => {
    repo = new InMemoryCajaRepository();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    };
    service = new CajaService(
      repo as unknown as CajaRepository,
      pacientesMock as unknown as PacientesService,
      auditMock as unknown as AuditoriaService,
    );
  });

  describe('money.util — aritmética exacta en centavos BOB (sin float drift)', () => {
    it('suma 0.10 + 0.20 = 0.30 sin deriva de punto flotante y formatea BOB', () => {
      const sum = addCentavos(toCentavos(0.1), toCentavos(0.2));
      expect(sum).toBe(30);
      expect(fromCentavos(sum)).toBe('0.30');
      expect(formatBob(sum)).toBe('BOB 0.30');
    });

    it('multiplica 19.99 x 3 = 59.97 exacto y convierte Prisma.Decimal', () => {
      const unit = toCentavos(new Prisma.Decimal('19.99'));
      const total = multiplyCentavos(unit, 3);
      expect(total).toBe(5997);
      expect(fromCentavos(total)).toBe('59.97');
      expect(formatBob(100000)).toBe('BOB 1000.00');
    });

    it('rechaza valores con más de 2 decimales, NaN, Infinity o fuera de DECIMAL(12,2)', () => {
      expect(() => toCentavos(12.345)).toThrow(BadRequestException);
      expect(() => toCentavos('10.999')).toThrow(BadRequestException);
      expect(() => toCentavos(Number.NaN)).toThrow(BadRequestException);
      expect(() => toCentavos(Number.POSITIVE_INFINITY)).toThrow(BadRequestException);
      expect(() => toCentavos('10000000000.00')).toThrow(BadRequestException);
    });
  });

  describe('Presupuestos (RF-24)', () => {
    it('crea presupuesto aprobado con totales exactos en BOB, referencia opcional a plan y auditoría', async () => {
      const budget = await service.createBudget(odontologoActor, {
        patientId,
        treatmentPlanId,
        items: [
          {
            treatmentPlanItemId,
            description: 'Endodoncia ficticia pieza 16',
            quantity: 1,
            unitPriceBob: 750.5,
          },
          {
            description: 'Restauración resina compuesta ficticia',
            quantity: 2,
            unitPriceBob: 149.75,
          },
        ],
        discountBob: 50,
      });

      expect(pacientesMock.requireActive).toHaveBeenCalledWith(patientId);
      expect(budget.status).toBe(BudgetStatus.APROBADO);
      expect(budget.currency).toBe(CAJA_CURRENCY);
      expect(budget.subtotalBob).toBe('1050.00');
      expect(budget.discountBob).toBe('50.00');
      expect(budget.totalBob).toBe('1000.00');
      expect(budget.paidTotalBob).toBe('0.00');
      expect(budget.balanceBob).toBe('1000.00');
      expect(budget.treatmentPlanId).toBe(treatmentPlanId);
      expect(budget.items[0].treatmentPlanItemId).toBe(treatmentPlanItemId);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PRESUPUESTO_CREADO',
          module: 'caja',
          patientId,
          resourceId: budget.id,
        }),
      );
    });

    it('rechaza descuento mayor al subtotal o ítems con cantidad inválida', async () => {
      await expect(
        service.createBudget(recepcionActor, {
          patientId,
          items: [{ description: 'Limpieza ficticia', quantity: 1, unitPriceBob: 200 }],
          discountBob: 250,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createBudget(recepcionActor, {
          patientId,
          items: [{ description: 'Limpieza ficticia', quantity: 0, unitPriceBob: 200 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('permite crear BORRADOR, aprobarlo (BORRADOR -> APROBADO) y anularlo solo por ADMIN si paidTotalBob === 0', async () => {
      const draft = await service.createBudget(medicoActor, {
        patientId,
        asDraft: true,
        items: [{ description: 'Consulta especialidad ficticia', quantity: 1, unitPriceBob: 300 }],
      });
      expect(draft.status).toBe(BudgetStatus.BORRADOR);

      // No se puede pagar un BORRADOR
      await expect(
        service.recordPayment(recepcionActor, draft.id, {
          amountBob: 100,
          method: PaymentMethod.EFECTIVO,
        }),
      ).rejects.toThrow(BadRequestException);

      const approved = await service.approveBudget(recepcionActor, draft.id);
      expect(approved.status).toBe(BudgetStatus.APROBADO);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PRESUPUESTO_APROBADO', resourceId: draft.id }),
      );

      // RECEPCION no puede anular presupuesto
      await expect(service.voidBudget(recepcionActor, draft.id)).rejects.toThrow(
        ForbiddenException,
      );

      // ADMIN sí puede anular presupuesto sin pagos
      const voided = await service.voidBudget(adminActor, draft.id, {
        reason: 'Paciente canceló procedimiento ficticio',
      });
      expect(voided.status).toBe(BudgetStatus.ANULADO);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PRESUPUESTO_ANULADO', resourceId: draft.id }),
      );
    });
  });

  describe('Pagos parciales/totales, comprobante interno y anulación auditada (RF-25, RF-26, CU-07)', () => {
    it('registra pago parcial 400 BOB en QR sobre 1000 BOB -> saldo 600 BOB y PARCIALMENTE_PAGADO, rechaza sobrepago y completa con 600 -> PAGADO', async () => {
      const budget = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Tratamiento dental ficticio', quantity: 1, unitPriceBob: 1000 }],
      });

      const partial = await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 400,
        method: PaymentMethod.QR,
        reference: 'QR-FICTICIO-001',
        paidAt: '2026-05-10T15:00:00.000Z',
      });

      expect(partial.payment.amountBob).toBe('400.00');
      expect(partial.payment.method).toBe(PaymentMethod.QR);
      expect(partial.payment.receiptNumber).toMatch(/^REC-20260510-[0-9A-F]{6}$/);
      expect(partial.budget.paidTotalBob).toBe('400.00');
      expect(partial.budget.balanceBob).toBe('600.00');
      expect(partial.budget.status).toBe(BudgetStatus.PARCIALMENTE_PAGADO);
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PAGO_REGISTRADO', resourceId: partial.payment.id }),
      );

      // Sobrepago rechazado con 400 BadRequestException
      await expect(
        service.recordPayment(recepcionActor, budget.id, {
          amountBob: 600.01,
          method: PaymentMethod.EFECTIVO,
        }),
      ).rejects.toThrow(BadRequestException);

      // Monto <= 0 rechazado con 400
      await expect(
        service.recordPayment(recepcionActor, budget.id, {
          amountBob: 0,
          method: PaymentMethod.EFECTIVO,
        }),
      ).rejects.toThrow(BadRequestException);

      // Comprobante interno no fiscal SIAT
      const receipt = await service.getInternalReceipt(odontologoActor, partial.payment.id);
      expect(receipt.fiscalType).toBe(NON_FISCAL_RECEIPT_TYPE);
      expect(receipt.currency).toBe(CAJA_CURRENCY);
      expect(receipt.timeZone).toBe(CAJA_TIMEZONE);
      expect(receipt.amountBob).toBe('400.00');
      expect(receipt.formattedAmount).toBe('BOB 400.00');
      expect(receipt.paidAtLocal).toContain('2026-05-10T11:00:00.000-04:00');
      expect(receipt.budgetSummary.balanceBob).toBe('600.00');

      // Pago restante -> PAGADO
      const finalPayment = await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 600,
        method: PaymentMethod.TRANSFERENCIA,
        reference: 'TRF-FICTICIA-002',
      });

      expect(finalPayment.budget.paidTotalBob).toBe('1000.00');
      expect(finalPayment.budget.balanceBob).toBe('0.00');
      expect(finalPayment.budget.status).toBe(BudgetStatus.PAGADO);

      // No se puede anular presupuesto con pagos registrados
      await expect(service.voidBudget(adminActor, budget.id)).rejects.toThrow(BadRequestException);
    });

    it('anula pago solo por ADMIN sin borrar fila, restaura saldo y estado del presupuesto', async () => {
      const budget = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Procedimiento integral ficticio', quantity: 1, unitPriceBob: 1000 }],
      });

      const p1 = await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 400,
        method: PaymentMethod.QR,
      });
      const p2 = await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 600,
        method: PaymentMethod.TARJETA,
      });
      expect(p2.budget.status).toBe(BudgetStatus.PAGADO);

      // RECEPCION, ODONTOLOGO y MEDICO bloqueados con 403
      for (const nonAdmin of [recepcionActor, odontologoActor, medicoActor]) {
        await expect(
          service.voidPayment(nonAdmin, p2.payment.id, { voidReason: 'Error de prueba' }),
        ).rejects.toThrow(ForbiddenException);
      }

      // Motivo vacío rechazado con 400
      await expect(
        service.voidPayment(adminActor, p2.payment.id, { voidReason: '   ' }),
      ).rejects.toThrow(BadRequestException);

      // ADMIN anula p2 -> vuelve a PARCIALMENTE_PAGADO con saldo 600.00
      const voided2 = await service.voidPayment(adminActor, p2.payment.id, {
        voidReason: 'Cobro duplicado en terminal ficticia',
      });
      expect(voided2.payment.status).toBe(PaymentStatus.ANULADO);
      expect(voided2.payment.voidReason).toBe('Cobro duplicado en terminal ficticia');
      expect(voided2.payment.voidedById).toBe(adminActor.id);
      expect(voided2.payment.voidedAt).toBeInstanceOf(Date);
      expect(voided2.budget.paidTotalBob).toBe('400.00');
      expect(voided2.budget.balanceBob).toBe('600.00');
      expect(voided2.budget.status).toBe(BudgetStatus.PARCIALMENTE_PAGADO);
      expect(repo.payments.has(p2.payment.id)).toBe(true); // Nunca se borra físicamente
      expect(auditMock.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PAGO_ANULADO', resourceId: p2.payment.id }),
      );

      // Doble anulación rechazada
      await expect(
        service.voidPayment(adminActor, p2.payment.id, { voidReason: 'Reintento' }),
      ).rejects.toThrow(BadRequestException);

      // ADMIN anula p1 -> vuelve a APROBADO con saldo 1000.00
      const voided1 = await service.voidPayment(adminActor, p1.payment.id, {
        voidReason: 'Reversión total por reprogramación ficticia',
      });
      expect(voided1.budget.paidTotalBob).toBe('0.00');
      expect(voided1.budget.balanceBob).toBe('1000.00');
      expect(voided1.budget.status).toBe(BudgetStatus.APROBADO);
      expect(repo.payments.size).toBe(2);
    });

    it('calcula saldo pendiente agregado del paciente excluyendo BORRADOR, ANULADO y PAGADO', async () => {
      const bApproved = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Item A ficticio', quantity: 1, unitPriceBob: 500 }],
      });
      const bPartial = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Item B ficticio', quantity: 1, unitPriceBob: 300 }],
      });
      await service.recordPayment(recepcionActor, bPartial.id, {
        amountBob: 100,
        method: PaymentMethod.EFECTIVO,
      });
      await service.createBudget(recepcionActor, {
        patientId,
        asDraft: true,
        items: [{ description: 'Borrador ficticio', quantity: 1, unitPriceBob: 900 }],
      });
      const bVoided = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Anulado ficticio', quantity: 1, unitPriceBob: 400 }],
      });
      await service.voidBudget(adminActor, bVoided.id);

      const summary = await service.getPatientBudgets(odontologoActor, patientId);
      expect(summary.totalPendingBalanceBob).toBe('700.00'); // 500 + (300 - 100)
      expect(summary.budgets).toHaveLength(4);
      expect(bApproved.status).toBe(BudgetStatus.APROBADO);
    });
  });

  describe('Cierre diario en America/La_Paz (RF-27)', () => {
    it('agrupa por método de pago en ventana America/La_Paz y excluye pagos anulados del total', async () => {
      const budget = await service.createBudget(recepcionActor, {
        patientId,
        items: [{ description: 'Paquete clínico ficticio', quantity: 1, unitPriceBob: 2000 }],
      });

      // 2026-05-10 08:30 America/La_Paz = 2026-05-10T12:30:00Z (incluido)
      await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 250.5,
        method: PaymentMethod.EFECTIVO,
        paidAt: '2026-05-10T12:30:00.000Z',
      });
      // 2026-05-10 23:30 America/La_Paz = 2026-05-11T03:30:00Z (incluido en 2026-05-10 La Paz)
      await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 400.25,
        method: PaymentMethod.QR,
        paidAt: '2026-05-11T03:30:00.000Z',
      });
      // Pago que luego se anula (excluido de grandTotalBob, contado en voided*)
      const toVoid = await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 150,
        method: PaymentMethod.TARJETA,
        paidAt: '2026-05-10T18:00:00.000Z',
      });
      await service.voidPayment(adminActor, toVoid.payment.id, {
        voidReason: 'Anulación prueba cierre diario',
      });
      // 2026-05-11 00:00 America/La_Paz = 2026-05-11T04:00:00Z (día siguiente, excluido)
      await service.recordPayment(recepcionActor, budget.id, {
        amountBob: 300,
        method: PaymentMethod.TRANSFERENCIA,
        paidAt: '2026-05-11T04:00:00.000Z',
      });

      const closing = await service.getDailyClosing(recepcionActor, { date: '2026-05-10' });

      expect(closing.date).toBe('2026-05-10');
      expect(closing.timeZone).toBe(CAJA_TIMEZONE);
      expect(closing.windowStartUtc).toBe('2026-05-10T04:00:00.000Z');
      expect(closing.windowEndUtc).toBe('2026-05-11T04:00:00.000Z');
      expect(closing.grandTotalBob).toBe('650.75');
      expect(closing.registeredCount).toBe(2);
      expect(closing.voidedCount).toBe(1);
      expect(closing.voidedTotalBob).toBe('150.00');
      expect(closing.byMethod).toEqual([
        { method: PaymentMethod.EFECTIVO, count: 1, totalBob: '250.50' },
        { method: PaymentMethod.QR, count: 1, totalBob: '400.25' },
        { method: PaymentMethod.TRANSFERENCIA, count: 0, totalBob: '0.00' },
        { method: PaymentMethod.TARJETA, count: 0, totalBob: '0.00' },
      ]);
    });

    it('rechaza fechas inválidas en cierre diario y bloquea roles clínicos (403)', async () => {
      await expect(
        service.getDailyClosing(recepcionActor, { date: '2026-02-31' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.getDailyClosing(odontologoActor, { date: '2026-05-10' }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getDailyClosing(medicoActor, { date: '2026-05-10' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Invariante append-only / sin borrado físico en CajaRepository', () => {
    it('CajaRepository no expone ningún método de borrado físico (delete/remove)', () => {
      const methods = Object.getOwnPropertyNames(CajaRepository.prototype);
      const deleteMethods = methods.filter((name) => /delete|remove|purge|drop/i.test(name));
      expect(deleteMethods).toEqual([]);
    });
  });
});
