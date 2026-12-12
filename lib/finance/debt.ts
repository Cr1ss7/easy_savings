import type { Cents } from "@/lib/domain/types";

/**
 * Calculadora simple de deuda (préstamo o tarjeta). Módulo PURO.
 *
 * Modelo: interés mensual = tasa anual nominal / 12, cobrado sobre el saldo al
 * inicio de cada mes; luego se aplica el pago. Todo en enteros: el saldo en
 * centavos y la tasa en puntos básicos (34.99% = 3499 pb), con redondeo del
 * interés al centavo (mitad hacia arriba). Así no hay errores de coma flotante.
 *
 * Es una estimación educativa: los bancos pueden usar otros métodos (saldo
 * diario promedio, comisiones, seguros), así que el resultado real puede variar.
 */

/** Máximo de deuda aceptado: $10,000,000.00 (mantiene la aritmética exacta). */
export const MAX_DEBT_CENTS = 1_000_000_000;
/** Tasa anual máxima aceptada: 100% (10,000 puntos básicos). */
export const MAX_RATE_BP = 10_000;
/** Simulamos como máximo 50 años. */
export const MAX_MONTHS = 600;

export type ParsedRate = { ok: true; bp: number } | { ok: false; error: string };

/** "34.99" / "34.99%" / "5" → puntos básicos (3499 / 500). Vacío o inválido → error. */
export function parseRateInput(raw: string): ParsedRate {
  const text = raw.replace(/\s+/g, "").replace(/%$/, "");
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return { ok: false, error: "Escribe la tasa anual, por ejemplo 34.99" };
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (bp > MAX_RATE_BP) return { ok: false, error: "La tasa no puede ser mayor que 100%." };
  return { ok: true, bp };
}

/** Interés de un mes, redondeado al centavo: saldo × pb / (12 × 10,000). */
export function monthlyInterest(balance: Cents, annualRateBp: number): Cents {
  const denominator = 120_000;
  return Math.floor((balance * annualRateBp + denominator / 2) / denominator);
}

export interface DebtInput {
  balance: Cents;
  annualRateBp: number;
  monthlyPayment: Cents;
}

export type DebtResult =
  | {
      ok: true;
      months: number;
      totalInterest: Cents;
      totalPaid: Cents;
      /** El último pago suele ser menor que la cuota. */
      lastPayment: Cents;
    }
  | {
      ok: false;
      /** payment_too_low: la cuota no cubre ni el interés. too_long: más de 50 años. */
      reason: "payment_too_low" | "too_long" | "invalid";
      /** Cuota mínima para que el saldo baje (interés del primer mes + 1 centavo). */
      minimumPayment?: Cents;
    };

export function simulateDebt({ balance, annualRateBp, monthlyPayment }: DebtInput): DebtResult {
  const valid =
    Number.isSafeInteger(balance) &&
    balance > 0 &&
    balance <= MAX_DEBT_CENTS &&
    Number.isInteger(annualRateBp) &&
    annualRateBp >= 0 &&
    annualRateBp <= MAX_RATE_BP &&
    Number.isSafeInteger(monthlyPayment) &&
    monthlyPayment > 0;
  if (!valid) return { ok: false, reason: "invalid" };

  const firstInterest = monthlyInterest(balance, annualRateBp);
  if (monthlyPayment <= firstInterest) {
    return { ok: false, reason: "payment_too_low", minimumPayment: firstInterest + 1 };
  }

  let remaining = balance;
  let totalInterest = 0;
  let totalPaid = 0;
  let lastPayment = 0;
  let months = 0;
  while (remaining > 0) {
    if (months >= MAX_MONTHS) return { ok: false, reason: "too_long" };
    const interest = monthlyInterest(remaining, annualRateBp);
    const due = remaining + interest;
    const payment = Math.min(monthlyPayment, due);
    remaining = due - payment;
    totalInterest += interest;
    totalPaid += payment;
    lastPayment = payment;
    months += 1;
  }
  return { ok: true, months, totalInterest, totalPaid, lastPayment };
}

/** 27 → "2 años y 3 meses"; 1 → "1 mes"; 12 → "1 año". */
export function formatDuration(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const y = years === 0 ? "" : years === 1 ? "1 año" : `${years} años`;
  const m = rest === 0 ? "" : rest === 1 ? "1 mes" : `${rest} meses`;
  return [y, m].filter(Boolean).join(" y ") || "0 meses";
}
