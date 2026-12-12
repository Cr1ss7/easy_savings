import {
  actualSpendingDistribution,
  calculateBudget,
  type BudgetSummary,
  type PlannedActual,
} from "@/lib/budget/calculations";
import { MONTH_NAMES, previousPeriod, type Period } from "@/lib/budget/periods";
import type { BudgetStatus, BudgetTotals, Cents } from "@/lib/domain/types";

/**
 * Datos para el dashboard y el historial. Módulo PURO (sin red ni BD).
 * Todas las cifras salen de calculateBudget: aquí no se define ninguna fórmula
 * nueva, solo se dan forma a los datos para las gráficas.
 */

export const MONTH_SHORT = MONTH_NAMES.map((name) => name.slice(0, 3));

/** "Dic 26" (eje) */
export function shortPeriodLabel({ year, month }: Period): string {
  return `${MONTH_SHORT[month - 1]} ${String(year).slice(-2)}`;
}

/** Los `count` periodos que terminan en `end` (inclusive), del más antiguo al más reciente. */
export function lastPeriods(end: Period, count: number): Period[] {
  const out: Period[] = [];
  let p = end;
  for (let i = 0; i < count; i++) {
    out.unshift(p);
    p = previousPeriod(p);
  }
  return out;
}

/**
 * Totales ya sumados de un mes → resumen con las fórmulas del Excel. Cada
 * categoría entra como una sola "partida" con su suma prevista y real: el
 * subtotal y la diferencia son idénticos a sumar partida por partida.
 */
export function summaryFromTotals(totals: BudgetTotals): BudgetSummary {
  return calculateBudget({
    plannedIncome: [totals.plannedIncome],
    actualIncome: [totals.actualIncome],
    categories: totals.categories.map((c) => ({
      id: c.categoryId,
      name: c.name,
      isSavings: c.isSavings,
      items: [{ planned: c.planned, actual: c.actual }],
    })),
  });
}

// ---------------------------------------------------------------------------
// Historial
// ---------------------------------------------------------------------------

export interface HistoryPoint {
  year: number;
  month: number;
  label: string;
  /** false si ese mes no tiene presupuesto (hueco en la gráfica, no un 0). */
  hasData: boolean;
  status: BudgetStatus | null;
  income: PlannedActual | null;
  costs: PlannedActual | null;
  balance: PlannedActual | null;
  futureSelf: PlannedActual | null;
}

/** Serie de la ventana de meses dada; los meses sin presupuesto quedan vacíos. */
export function buildHistory(window: Period[], totals: BudgetTotals[]): HistoryPoint[] {
  const byPeriod = new Map(totals.map((t) => [`${t.budget.year}-${t.budget.month}`, t]));
  return window.map((period) => {
    const t = byPeriod.get(`${period.year}-${period.month}`);
    if (!t) {
      return {
        ...period,
        label: shortPeriodLabel(period),
        hasData: false,
        status: null,
        income: null,
        costs: null,
        balance: null,
        futureSelf: null,
      };
    }
    const s = summaryFromTotals(t);
    return {
      ...period,
      label: shortPeriodLabel(period),
      hasData: true,
      status: t.budget.status,
      income: s.income,
      costs: s.costs,
      balance: s.balance,
      futureSelf: s.futureSelf,
    };
  });
}

// ---------------------------------------------------------------------------
// Dashboard del mes
// ---------------------------------------------------------------------------

export interface CategoryComparison {
  id: string;
  name: string;
  planned: Cents;
  actual: Cents;
  isSavings: boolean;
  overspent: boolean;
}

/** Previsto vs real por categoría (solo las que tienen algún monto), en su orden. */
export function categoryComparison(summary: BudgetSummary): CategoryComparison[] {
  return summary.categories
    .filter((c) => c.planned !== 0 || c.actual !== 0)
    .map((c) => ({
      id: c.id,
      name: c.name,
      planned: c.planned,
      actual: c.actual,
      isSavings: c.isSavings,
      overspent: c.overspend > 0 && !c.isSavings,
    }));
}

export interface DonutSlice {
  key: string;
  name: string;
  amount: Cents;
  share: number;
  isSavings: boolean;
  isOther: boolean;
}

/**
 * Distribución del gasto real para la dona: las `maxSlices` categorías más
 * grandes y el resto agrupado en "Otras" (nunca más colores que la paleta).
 */
export function donutSlices(summary: BudgetSummary, maxSlices = 5): DonutSlice[] {
  const all = actualSpendingDistribution(summary);
  const head = all.slice(0, maxSlices).map((s) => ({
    key: s.id,
    name: s.name,
    amount: s.amount,
    share: s.share,
    isSavings: s.isSavings,
    isOther: false,
  }));
  const tail = all.slice(maxSlices);
  if (tail.length === 0) return head;
  const amount = tail.reduce((acc, s) => acc + s.amount, 0);
  const share = tail.reduce((acc, s) => acc + s.share, 0);
  return [
    ...head,
    {
      key: "otras",
      name: `Otras (${tail.length})`,
      amount,
      share,
      isSavings: false,
      isOther: true,
    },
  ];
}
