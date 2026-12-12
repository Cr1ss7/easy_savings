import type { BudgetDetail, Cents } from "@/lib/domain/types";

/**
 * Lógica de cálculo del presupuesto (igual que la plantilla de Excel).
 *
 * Módulo PURO: sin red, sin base de datos, sin estado. Todo el dinero se maneja
 * en centavos enteros, así que las sumas y restas son exactas (nunca se usa
 * coma flotante para dinero). Los campos vacíos (null) cuentan como 0.
 *
 * Convenciones de signo (como en el Excel):
 *  - Diferencia de una partida / categoría / costo total = PREVISTO − REAL
 *    (positivo = gasté menos de lo previsto).
 *  - Diferencia de saldo = SALDO REAL − SALDO PREVISTO
 *    (positivo = me fue mejor de lo previsto).
 *  - "Ahorros o inversiones" cuenta como salida de dinero en los totales, pero
 *    también se reporta aparte como "dinero que pagué a mi yo futuro".
 */

// ---------------------------------------------------------------------------
// Tipos de entrada y salida
// ---------------------------------------------------------------------------

export interface ItemInput {
  planned: Cents | null;
  actual: Cents | null;
}

export interface CategoryInput {
  id: string;
  name: string;
  /** Categoría de ahorro/inversión ("pagarme a mi yo futuro"). */
  isSavings: boolean;
  items: ItemInput[];
}

export interface BudgetInput {
  plannedIncome: (Cents | null)[];
  actualIncome: (Cents | null)[];
  categories: CategoryInput[];
}

/** Par previsto / real con su diferencia según la convención del bloque. */
export interface PlannedActual {
  planned: Cents;
  actual: Cents;
  difference: Cents;
}

export interface CategorySummary extends PlannedActual {
  id: string;
  name: string;
  isSavings: boolean;
  /** Cuánto se pasó del previsto (0 si no se pasó). */
  overspend: Cents;
  /**
   * Sobregasto relativo al previsto (0.27 = 27% más). null si el previsto es 0
   * (no hay base para un porcentaje).
   */
  overspendRatio: number | null;
}

export interface BudgetSummary {
  /** Ingresos. difference = real − previsto (positivo = gané más). */
  income: PlannedActual;
  /** Costos de las 12 categorías (incluye ahorros). difference = previsto − real. */
  costs: PlannedActual;
  /** Saldo = ingresos − costos. difference = real − previsto. */
  balance: PlannedActual;
  categories: CategorySummary[];
  /** "Dinero que pagué a mi yo futuro": categorías de ahorro. difference = previsto − real. */
  futureSelf: PlannedActual;
  /** Gasto de consumo = costos sin ahorros. difference = previsto − real. */
  spending: PlannedActual;
}

// ---------------------------------------------------------------------------
// Primitivas
// ---------------------------------------------------------------------------

function assertCents(value: Cents): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`Se esperaban centavos enteros y se recibió ${value}`);
  }
  return value;
}

/** Un campo vacío cuenta como 0. */
export function orZero(value: Cents | null | undefined): Cents {
  return value === null || value === undefined ? 0 : assertCents(value);
}

/** Suma exacta de montos en centavos (los vacíos cuentan como 0). */
export function sumCents(values: readonly (Cents | null | undefined)[]): Cents {
  let total = 0;
  for (const value of values) total += orZero(value);
  return assertCents(total);
}

/** Diferencia por partida = costo previsto − costo real. */
export function itemDifference(item: ItemInput): Cents {
  return orZero(item.planned) - orZero(item.actual);
}

/** Proporción a / b, o null si b no es positivo (evita dividir entre 0). */
export function ratio(numerator: Cents, denominator: Cents): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

// ---------------------------------------------------------------------------
// Categorías y presupuesto completo
// ---------------------------------------------------------------------------

/** Subtotal por categoría = suma de previstos, de reales y de diferencias. */
export function summarizeCategory(category: CategoryInput): CategorySummary {
  const planned = sumCents(category.items.map((item) => item.planned));
  const actual = sumCents(category.items.map((item) => item.actual));
  // Suma de las diferencias de cada partida (idéntica a previsto − real).
  const difference = category.items.reduce((acc, item) => acc + itemDifference(item), 0);
  const overspend = Math.max(0, actual - planned);

  return {
    id: category.id,
    name: category.name,
    isSavings: category.isSavings,
    planned,
    actual,
    difference,
    overspend,
    overspendRatio: overspend > 0 ? ratio(overspend, planned) : 0,
  };
}

/** Calcula todos los totales del mes (fórmulas del Excel). */
export function calculateBudget(input: BudgetInput): BudgetSummary {
  const categories = input.categories.map(summarizeCategory);

  const plannedIncome = sumCents(input.plannedIncome);
  const actualIncome = sumCents(input.actualIncome);

  const plannedCost = sumCents(categories.map((c) => c.planned));
  const actualCost = sumCents(categories.map((c) => c.actual));

  const plannedBalance = plannedIncome - plannedCost;
  const actualBalance = actualIncome - actualCost;

  const savings = categories.filter((c) => c.isSavings);
  const savingsPlanned = sumCents(savings.map((c) => c.planned));
  const savingsActual = sumCents(savings.map((c) => c.actual));

  return {
    income: {
      planned: plannedIncome,
      actual: actualIncome,
      difference: actualIncome - plannedIncome,
    },
    costs: {
      planned: plannedCost,
      actual: actualCost,
      difference: plannedCost - actualCost,
    },
    balance: {
      planned: plannedBalance,
      actual: actualBalance,
      difference: actualBalance - plannedBalance,
    },
    categories,
    futureSelf: {
      planned: savingsPlanned,
      actual: savingsActual,
      difference: savingsPlanned - savingsActual,
    },
    spending: {
      planned: plannedCost - savingsPlanned,
      actual: actualCost - savingsActual,
      difference: plannedCost - savingsPlanned - (actualCost - savingsActual),
    },
  };
}

// ---------------------------------------------------------------------------
// Derivados para dashboard y reportes
// ---------------------------------------------------------------------------

/**
 * Las N categorías con mayor sobregasto (real > previsto), de mayor a menor.
 * Solo incluye categorías que realmente se pasaron. Las de ahorro se excluyen:
 * ahorrar más de lo previsto no es un "sobregasto".
 */
export function topOverspentCategories(summary: BudgetSummary, limit = 3): CategorySummary[] {
  return summary.categories
    .filter((c) => c.overspend > 0 && !c.isSavings)
    .sort((a, b) => b.overspend - a.overspend || a.name.localeCompare(b.name, "es"))
    .slice(0, limit);
}

export interface DistributionSlice {
  id: string;
  name: string;
  isSavings: boolean;
  amount: Cents;
  /** Parte del total real (0–1). */
  share: number;
}

/** Distribución del gasto REAL por categoría (para la gráfica de dona). */
export function actualSpendingDistribution(summary: BudgetSummary): DistributionSlice[] {
  const slices = summary.categories.filter((c) => c.actual > 0);
  const total = sumCents(slices.map((c) => c.actual));
  return slices
    .map((c) => ({
      id: c.id,
      name: c.name,
      isSavings: c.isSavings,
      amount: c.actual,
      share: total > 0 ? c.actual / total : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
}

/** Tasa de ahorro del mes = ahorros reales / ingresos reales (null sin ingresos). */
export function savingsRate(summary: BudgetSummary): number | null {
  return ratio(summary.futureSelf.actual, summary.income.actual);
}

// ---------------------------------------------------------------------------
// Adaptador desde el modelo de dominio
// ---------------------------------------------------------------------------

/**
 * Convierte un mes completo (BudgetDetail) en la entrada de los cálculos:
 * agrupa partidas por categoría y respeta el orden de categorías y partidas.
 * Incluye categorías borradas solo si el mes todavía tiene partidas en ellas
 * (así los meses antiguos no cambian al borrar una categoría).
 */
export function budgetInputFromDetail(detail: BudgetDetail): BudgetInput {
  const byCategory = new Map<string, ItemInput[]>();
  const items = [...detail.items].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const item of items) {
    const list = byCategory.get(item.categoryId) ?? [];
    list.push({ planned: item.planned, actual: item.actual });
    byCategory.set(item.categoryId, list);
  }

  const categories = [...detail.categories]
    .filter((c) => c.deletedAt === null || byCategory.has(c.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => ({
      id: c.id,
      name: c.name,
      isSavings: c.isSavings,
      items: byCategory.get(c.id) ?? [],
    }));

  const income = (kind: "planned" | "actual") =>
    detail.incomeItems
      .filter((line) => line.kind === kind)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((line) => line.amount);

  return {
    plannedIncome: income("planned"),
    actualIncome: income("actual"),
    categories,
  };
}
