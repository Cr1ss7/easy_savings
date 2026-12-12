"use server";

import type { ActionResult } from "@/lib/action-result";
import type { Period } from "@/lib/budget/periods";
import { runAction } from "@/lib/server/run-action";
import { importMonthSchema } from "@/lib/validation/import";
import { nameKey } from "@/lib/validation/text";

/**
 * Importa UN mes leído del Excel (en el navegador). Mismo envoltorio que el
 * resto de acciones: sesión + MFA, Zod estricto, limitador por usuario y
 * repositorio atado a la sesión. La escritura es atómica (una función SQL
 * SECURITY INVOKER: RLS y reglas de negocio aplican igual que en el editor).
 *
 * Cuerpo máximo: `serverActions.bodySizeLimit` (next.config.ts). Un mes cabe de
 * sobra; por eso el navegador envía los meses de uno en uno.
 */
export async function importBudgetMonthAction(input: unknown): Promise<ActionResult<Period>> {
  return runAction(
    "datos",
    "importar mes",
    importMonthSchema,
    input,
    async (repos, data) => {
      // Mapeo de categorías por nombre (sin distinguir mayúsculas ni tildes).
      const existing = new Map<string, string>();
      for (const category of await repos.categories.list()) {
        const key = nameKey(category.name);
        if (!existing.has(key)) existing.set(key, category.id);
      }
      await repos.budgets.importMonth({
        year: data.year,
        month: data.month,
        replace: data.replace,
        income: data.income,
        categories: data.categories.map((category) => ({
          categoryId: existing.get(nameKey(category.name)) ?? null,
          name: category.name,
          items: category.items,
        })),
      });
      return { year: data.year, month: data.month };
    },
    "budgetImport",
  );
}
