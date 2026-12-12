import { ratio, type BudgetSummary } from "@/lib/budget/calculations";
import type { Cents, SpendingGroup } from "@/lib/domain/types";

/**
 * Análisis 50/30/20. Módulo PURO.
 *
 * Regla de referencia: de los ingresos, ~50% a necesidades, ~30% a deseos y
 * ~20% a ahorro (incluye pagos extra a deudas si el usuario lo mapea así). Cada
 * categoría pertenece a un grupo que el usuario puede cambiar (group_503020).
 * La base es el ingreso (real o previsto); los porcentajes son sobre ese ingreso.
 */

export const GROUP_TARGETS: Record<SpendingGroup, number> = {
  need: 0.5,
  want: 0.3,
  saving: 0.2,
};

export const GROUP_LABELS: Record<SpendingGroup, string> = {
  need: "Necesidades",
  want: "Deseos",
  saving: "Ahorro",
};

export const GROUP_ORDER: SpendingGroup[] = ["need", "want", "saving"];

export interface BucketResult {
  group: SpendingGroup;
  label: string;
  target: number;
  amount: Cents;
  /** Parte del ingreso (0.42 = 42%). null si no hay ingreso. */
  share: number | null;
  /** over: necesidades/deseos por encima de la meta; under: ahorro por debajo. */
  status: "ok" | "over" | "under" | "unknown";
  categories: { id: string; name: string; amount: Cents }[];
}

export interface Analysis503020 {
  basis: "actual" | "planned";
  income: Cents;
  buckets: BucketResult[];
  /** Ingreso que no se asignó a ningún gasto (puede ser negativo si se gastó de más). */
  unallocated: Cents;
  unallocatedShare: number | null;
}

export function analyze503020(
  summary: BudgetSummary,
  groups: ReadonlyMap<string, SpendingGroup>,
  basis: "actual" | "planned" = "actual",
): Analysis503020 {
  const income = summary.income[basis];
  const buckets = GROUP_ORDER.map((group): BucketResult => {
    const categories = summary.categories
      .filter((c) => (groups.get(c.id) ?? "need") === group)
      .map((c) => ({ id: c.id, name: c.name, amount: c[basis] }));
    const amount = categories.reduce((acc, c) => acc + c.amount, 0);
    const share = ratio(amount, income);
    const target = GROUP_TARGETS[group];
    const status =
      share === null
        ? "unknown"
        : group === "saving"
          ? share < target
            ? "under"
            : "ok"
          : share > target
            ? "over"
            : "ok";
    return { group, label: GROUP_LABELS[group], target, amount, share, status, categories };
  });
  const allocated = buckets.reduce((acc, b) => acc + b.amount, 0);
  const unallocated = income - allocated;
  return {
    basis,
    income,
    buckets,
    unallocated,
    unallocatedShare: ratio(unallocated, income),
  };
}
