import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Límite máximo representable en PostgreSQL DECIMAL(12, 2): 9,999,999,999.99 BOB.
 */
export const MAX_BOB_CENTAVOS = 999_999_999_999;

export type MoneyInput = number | string | Prisma.Decimal;

const BOB_DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Convierte un monto en Bolivianos (BOB) a centavos enteros exactos sin aritmética flotante.
 * Acepta hasta 2 decimales y rechaza NaN, Infinity, notación científica o >2 decimales.
 */
export function toCentavos(value: MoneyInput, fieldName = 'monto'): number {
  let normalized: string;

  if (value instanceof Prisma.Decimal) {
    if (!value.isFinite()) {
      throw new BadRequestException(`${fieldName} en BOB debe ser un número finito válido`);
    }
    if (value.decimalPlaces() > 2) {
      throw new BadRequestException(`${fieldName} en BOB admite como máximo 2 decimales`);
    }
    normalized = value.toFixed(2);
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new BadRequestException(`${fieldName} en BOB debe ser un número finito válido`);
    }
    normalized = String(value);
    if (/[eE]/.test(normalized)) {
      throw new BadRequestException(
        `${fieldName} en BOB no puede usar notación científica ni exceder el rango válido`,
      );
    }
  } else if (typeof value === 'string') {
    normalized = value.trim();
  } else {
    throw new BadRequestException(`${fieldName} en BOB inválido`);
  }

  const match = BOB_DECIMAL_PATTERN.exec(normalized);
  if (!match) {
    throw new BadRequestException(
      `${fieldName} en BOB inválido; use un valor decimal con máximo 2 decimales`,
    );
  }

  const isNegative = Boolean(match[1]);
  const wholePart = Number(match[2]);
  const fractionalPart = Number((match[3] ?? '').padEnd(2, '0'));
  const absoluteCentavos = wholePart * 100 + fractionalPart;

  if (!Number.isSafeInteger(absoluteCentavos) || absoluteCentavos > MAX_BOB_CENTAVOS) {
    throw new BadRequestException(`${fieldName} en BOB excede el límite permitido DECIMAL(12,2)`);
  }

  if (absoluteCentavos === 0) {
    return 0;
  }

  return isNegative ? -absoluteCentavos : absoluteCentavos;
}

/**
 * Convierte centavos enteros exactos a cadena decimal canónica de 2 decimales (ej. "1000.00").
 */
export function fromCentavos(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) {
    throw new BadRequestException('Valor interno en centavos inválido');
  }
  const isNegative = centavos < 0;
  const absolute = Math.abs(centavos);
  const whole = Math.floor(absolute / 100);
  const frac = absolute % 100;
  return `${isNegative ? '-' : ''}${whole}.${String(frac).padStart(2, '0')}`;
}

/**
 * Formatea centavos enteros con prefijo de moneda oficial de Bolivia (ej. "BOB 1000.00").
 */
export function formatBob(centavos: number): string {
  return `BOB ${fromCentavos(centavos)}`;
}

/**
 * Convierte centavos enteros exactos a Prisma.Decimal para persistencia DECIMAL(12,2).
 */
export function toPrismaDecimal(centavos: number): Prisma.Decimal {
  return new Prisma.Decimal(fromCentavos(centavos));
}

/**
 * Multiplica precio unitario en centavos por una cantidad entera positiva con validación de rango.
 */
export function multiplyCentavos(unitPriceCentavos: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceCentavos) || unitPriceCentavos < 0) {
    throw new BadRequestException('El precio unitario en BOB debe ser mayor o igual a 0');
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new BadRequestException('La cantidad del ítem debe ser un entero mayor o igual a 1');
  }
  const total = unitPriceCentavos * quantity;
  if (!Number.isSafeInteger(total) || total > MAX_BOB_CENTAVOS) {
    throw new BadRequestException('El total del ítem excede el límite DECIMAL(12,2)');
  }
  return total;
}

/**
 * Suma segura de centavos enteros dentro del límite DECIMAL(12,2).
 */
export function addCentavos(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    throw new BadRequestException('Operación monetaria inválida');
  }
  const sum = a + b;
  if (!Number.isSafeInteger(sum) || Math.abs(sum) > MAX_BOB_CENTAVOS) {
    throw new BadRequestException('La suma monetaria excede el límite DECIMAL(12,2)');
  }
  return sum;
}
