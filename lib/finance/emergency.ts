import type { Cents } from "@/lib/domain/types";

/**
 * Calculadora de fondo de emergencia. Módulo PURO, montos en centavos.
 *
 *  - Meses cubiertos = ahorro disponible / gasto mensual.
 *  - Meta = gasto mensual × meses de meta (lo habitual: 3 a 6).
 *  - Meses para llegar a la meta = faltante / aporte mensual (redondeado hacia arriba).
 */

export interface EmergencyInput {
  saved: Cents;
  monthlyExpenses: Cents;
  targetMonths: number;
  monthlyContribution: Cents;
}

export interface EmergencyResult {
  /** null si el gasto mensual es 0 (no hay base para calcular). */
  monthsCovered: number | null;
  target: Cents;
  missing: Cents;
  /** 0 si ya llegó a la meta; null si falta y no hay aporte mensual. */
  monthsToGoal: number | null;
}

export const MIN_TARGET_MONTHS = 1;
export const MAX_TARGET_MONTHS = 24;

export function emergencyFund({
  saved,
  monthlyExpenses,
  targetMonths,
  monthlyContribution,
}: EmergencyInput): EmergencyResult {
  const months = Math.min(
    MAX_TARGET_MONTHS,
    Math.max(MIN_TARGET_MONTHS, Math.trunc(targetMonths) || MIN_TARGET_MONTHS),
  );
  const safeSaved = Math.max(0, saved);
  const safeExpenses = Math.max(0, monthlyExpenses);
  const target = safeExpenses * months;
  const missing = Math.max(0, target - safeSaved);
  return {
    monthsCovered: safeExpenses > 0 ? safeSaved / safeExpenses : null,
    target,
    missing,
    monthsToGoal:
      missing === 0 ? 0 : monthlyContribution > 0 ? Math.ceil(missing / monthlyContribution) : null,
  };
}
