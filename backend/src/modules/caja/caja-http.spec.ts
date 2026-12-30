import { BadRequestException, INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { BudgetStatus, PaymentMethod, PaymentStatus, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request = require('supertest');
import { PermissionsGuard, RolesGuard } from '../../platform/auth/rbac.guards';
import { AuditoriaService } from '../auditoria/auditoria.module';
import { PacientesService } from '../pacientes/pacientes.module';
import { CajaController } from './caja.controller';
import {
  BudgetWithDetailsRecord,
  CajaRepository,
  CreateBudgetPersistenceInput,
  PaymentRecord,
  PaymentWithBudgetRecord,
  RecordPaymentAtomicInput,
  VoidPaymentAtomicInput,
} from './caja.repository';
import { CajaService, NON_FISCAL_RECEIPT_TYPE } from './caja.service';
import { toCentavos, toPrismaDecimal } from './money.util';

class InMemoryCajaHttpRepository {
  readonly budgets = new Map<string, BudgetWithDetailsRecord>();
  readonly payments = new Map<string, PaymentRecord>();

  async findBudgetsByPatientId(patientId: string): Promise<BudgetWithDetailsRecord[]> {
    return Array.from(this.budgets.values())
      .filter((b) => b.patientId === patientId)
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
    return Array.from(this.payments.values()).filter(
      (p) => p.paidAt >= startUtc && p.paidAt < endUtc,
    );
  }

  async createBudget(input: CreateBudgetPersistenceInput): Promise<BudgetWithDetailsRecord> {
    const now = new Date();
    const id = randomUUID();
    const record: BudgetWithDetailsRecord = {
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
    this.budgets.set(id, record);
    return this.hydrateBudget(id)!;
  }

  async updateBudgetStatus(budgetId: string, status: BudgetStatus): Promise<BudgetWithDetailsRecord> {
    const budget = this.budgets.get(budgetId);
    if (!budget) throw new NotFoundException('Presupuesto no encontrado');
    budget.status = status;
    budget.updatedAt = new Date();
    return this.hydrateBudget(budgetId)!;
  }

  async recordPaymentAtomic(
    input: RecordPaymentAtomicInput,
  ): Promise<{ payment: PaymentRecord; budget: BudgetWithDetailsRecord }> {
    const budget = this.budgets.get(input.budgetId);
    if (!budget) throw new NotFoundException('Presupuesto no encontrado');

    const totalCentavos = toCentavos(budget.totalBob);
    const paidCentavos = toCentavos(budget.paidTotalBob);
    const balanceCentavos = toCentavos(budget.balanceBob);
    if (input.amountCentavos <= 0 || input.amountCentavos > balanceCentavos) {
      throw new BadRequestException('Monto inválido');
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
    const payments = Array.from(this.payments.values()).filter((p) => p.budgetId === id);
    return { ...budget, items: [...budget.items], payments };
  }
}

describe('Caja HTTP + RBAC Guards + ValidationPipe (Fase 7)', () => {
  let app: INestApplication;
  let repo: InMemoryCajaHttpRepository;
  let pacientesMock: { requireActive: jest.Mock };
  let auditMock: { registrarEvento: jest.Mock };

  const patientId = '30000000-0000-4000-8000-000000000101';

  const actors: Record<Role, { id: string; role: Role }> = {
    [Role.ADMIN]: { id: '10000000-0000-4000-8000-000000000001', role: Role.ADMIN },
    [Role.ODONTOLOGO]: { id: '10000000-0000-4000-8000-000000000002', role: Role.ODONTOLOGO },
    [Role.MEDICO]: { id: '10000000-0000-4000-8000-000000000003', role: Role.MEDICO },
    [Role.RECEPCION]: { id: '10000000-0000-4000-8000-000000000004', role: Role.RECEPCION },
  };

  const api = () => request(app.getHttpServer());
  const asRole = (req: request.Test, role: Role) => req.set('x-test-role', role);

  beforeAll(async () => {
    repo = new InMemoryCajaHttpRepository();
    pacientesMock = {
      requireActive: jest.fn().mockResolvedValue(undefined),
    };
    auditMock = {
      registrarEvento: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [CajaController],
      providers: [
        CajaService,
        { provide: CajaRepository, useValue: repo },
        { provide: PacientesService, useValue: pacientesMock },
        { provide: AuditoriaService, useValue: auditMock },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(
      (
        req: { headers: Record<string, string | undefined>; user?: { id: string; role: Role } },
        _res: unknown,
        next: () => void,
      ) => {
        const headerRole = req.headers['x-test-role'] as Role | undefined;
        if (headerRole && actors[headerRole]) {
          req.user = actors[headerRole];
        }
        next();
      },
    );
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    repo.budgets.clear();
    repo.payments.clear();
    auditMock.registrarEvento.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('ODONTOLOGO y MEDICO crean presupuestos (201) y consultan saldos (200), pero reciben 403 en pagos, anulaciones y cierre diario', async () => {
    const odontoBudget = await asRole(api().post('/api/v1/caja/presupuestos'), Role.ODONTOLOGO)
      .send({
        patientId,
        items: [{ description: 'Corona cerámica ficticia pieza 21', quantity: 1, unitPriceBob: 1000 }],
      })
      .expect(201);

    expect(odontoBudget.body.totalBob).toBe('1000.00');
    expect(odontoBudget.body.status).toBe(BudgetStatus.APROBADO);

    const medicoBudget = await asRole(api().post('/api/v1/caja/presupuestos'), Role.MEDICO)
      .send({
        patientId,
        asDraft: true,
        items: [{ description: 'Evaluación médica ficticia', quantity: 1, unitPriceBob: 250 }],
      })
      .expect(201);

    expect(medicoBudget.body.status).toBe(BudgetStatus.BORRADOR);

    // Lectura de presupuestos y saldos -> 200
    const summaryRes = await asRole(
      api().get(`/api/v1/caja/paciente/${patientId}/presupuestos`),
      Role.MEDICO,
    ).expect(200);
    expect(summaryRes.body.totalPendingBalanceBob).toBe('1000.00');

    await asRole(api().get(`/api/v1/caja/presupuestos/${odontoBudget.body.id}`), Role.ODONTOLOGO).expect(
      200,
    );

    // ODONTOLOGO y MEDICO -> 403 en registrar pago y cierre diario
    for (const clinicalRole of [Role.ODONTOLOGO, Role.MEDICO]) {
      await asRole(
        api().post(`/api/v1/caja/presupuestos/${odontoBudget.body.id}/pagos`),
        clinicalRole,
      )
        .send({ amountBob: 400, method: PaymentMethod.QR })
        .expect(403);

      await asRole(api().get('/api/v1/caja/cierre-diario?date=2026-05-10'), clinicalRole).expect(
        403,
      );

      await asRole(
        api().patch(`/api/v1/caja/presupuestos/${odontoBudget.body.id}/anular`),
        clinicalRole,
      )
        .send({ reason: 'Intento no autorizado' })
        .expect(403);
    }
  });

  it('RECEPCION registra pagos (201), ve comprobante y cierre diario (200), pero recibe 403 al anular; ADMIN anula pago (200)', async () => {
    const budgetRes = await asRole(api().post('/api/v1/caja/presupuestos'), Role.RECEPCION)
      .send({
        patientId,
        items: [{ description: 'Ortodoncia cuota ficticia', quantity: 1, unitPriceBob: 1000 }],
      })
      .expect(201);
    const budgetId = budgetRes.body.id as string;

    // Sobrepago -> 400 Bad Request
    await asRole(api().post(`/api/v1/caja/presupuestos/${budgetId}/pagos`), Role.RECEPCION)
      .send({ amountBob: 1200, method: PaymentMethod.QR })
      .expect(400);

    // Pago válido 400 BOB en QR -> 201
    const payRes = await asRole(
      api().post(`/api/v1/caja/presupuestos/${budgetId}/pagos`),
      Role.RECEPCION,
    )
      .send({
        amountBob: 400,
        method: PaymentMethod.QR,
        reference: 'QR-HTTP-TEST-01',
        paidAt: '2026-05-10T16:00:00.000Z',
      })
      .expect(201);

    const paymentId = payRes.body.payment.id as string;
    expect(payRes.body.budget.balanceBob).toBe('600.00');
    expect(payRes.body.budget.status).toBe(BudgetStatus.PARCIALMENTE_PAGADO);

    // Comprobante interno no SIAT -> 200
    const receiptRes = await asRole(
      api().get(`/api/v1/caja/pagos/${paymentId}/comprobante`),
      Role.RECEPCION,
    ).expect(200);
    expect(receiptRes.body.fiscalType).toBe(NON_FISCAL_RECEIPT_TYPE);
    expect(receiptRes.body.currency).toBe('BOB');
    expect(receiptRes.body.timeZone).toBe('America/La_Paz');

    // Cierre diario por RECEPCION -> 200
    const closingBefore = await asRole(
      api().get('/api/v1/caja/cierre-diario?date=2026-05-10'),
      Role.RECEPCION,
    ).expect(200);
    expect(closingBefore.body.grandTotalBob).toBe('400.00');
    expect(closingBefore.body.registeredCount).toBe(1);

    // RECEPCION intenta anular pago -> 403 Forbidden
    await asRole(api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`), Role.RECEPCION)
      .send({ voidReason: 'Intento desde recepción' })
      .expect(403);

    // ODONTOLOGO y MEDICO intentan anular pago -> 403 Forbidden
    await asRole(api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`), Role.ODONTOLOGO)
      .send({ voidReason: 'Intento desde odontología' })
      .expect(403);

    await asRole(api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`), Role.MEDICO)
      .send({ voidReason: 'Intento desde medicina' })
      .expect(403);

    // ADMIN anula pago -> 200 OK y restaura saldo
    const voidRes = await asRole(
      api().post(`/api/v1/caja/pagos/${paymentId}/anulacion`),
      Role.ADMIN,
    )
      .send({ voidReason: 'Reversión administrativa auditada de prueba' })
      .expect(200);

    expect(voidRes.body.payment.status).toBe(PaymentStatus.ANULADO);
    expect(voidRes.body.budget.paidTotalBob).toBe('0.00');
    expect(voidRes.body.budget.balanceBob).toBe('1000.00');
    expect(voidRes.body.budget.status).toBe(BudgetStatus.APROBADO);

    // Cierre diario ahora excluye el pago anulado del grandTotalBob
    const closingAfter = await asRole(
      api().get('/api/v1/caja/cierre-diario?date=2026-05-10'),
      Role.ADMIN,
    ).expect(200);
    expect(closingAfter.body.grandTotalBob).toBe('0.00');
    expect(closingAfter.body.registeredCount).toBe(0);
    expect(closingAfter.body.voidedCount).toBe(1);
    expect(closingAfter.body.voidedTotalBob).toBe('400.00');

    // DELETE físico no existe -> 404 Not Found
    await asRole(api().delete(`/api/v1/caja/pagos/${paymentId}`), Role.ADMIN).expect(404);
  });

  it('rechaza campos no permitidos (forbidNonWhitelisted -> 400) y valida aprobación/anulación de presupuesto', async () => {
    await asRole(api().post('/api/v1/caja/presupuestos'), Role.RECEPCION)
      .send({
        patientId,
        items: [{ description: 'Item válido ficticio', quantity: 1, unitPriceBob: 100 }],
        campoDesconocido: true,
      })
      .expect(400);

    const draftRes = await asRole(api().post('/api/v1/caja/presupuestos'), Role.RECEPCION)
      .send({
        patientId,
        asDraft: true,
        items: [{ description: 'Presupuesto borrador ficticio', quantity: 1, unitPriceBob: 150 }],
      })
      .expect(201);

    await asRole(
      api().patch(`/api/v1/caja/presupuestos/${draftRes.body.id}/aprobar`),
      Role.RECEPCION,
    ).expect(200);

    await asRole(api().patch(`/api/v1/caja/presupuestos/${draftRes.body.id}/anular`), Role.ADMIN)
      .send({ reason: 'Anulación sin pagos registrados' })
      .expect(200);
  });
});
