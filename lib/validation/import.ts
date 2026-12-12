import { z } from "zod";

import { MAX_AMOUNT_CENTS } from "@/lib/budget/money";
import { MAX_YEAR, MIN_YEAR } from "@/lib/budget/periods";
import { DATA_LIMITS } from "@/lib/excel/layout";
import { nameSchema } from "@/lib/validation/budget";
import { nameKey } from "@/lib/validation/text";

/**
 * Entrada de la importación de UN mes (Server Action). El navegador lee el
 * Excel y envía solo estos datos; aquí se validan como cualquier entrada no
 * confiable: tipos estrictos (sin campos extra, así que un `user_id` o un id
 * de categoría inventado se rechazan), nombres con las mismas reglas que el
 * editor, montos en centavos enteros acotados y los mismos límites de la BD.
 */

const amount = z
  .number({ error: "Monto inválido." })
  .int("Monto inválido.")
  .min(-MAX_AMOUNT_CENTS, "Monto fuera de rango.")
  .max(MAX_AMOUNT_CENTS, "Monto fuera de rango.")
  .nullable();

const incomeLine = z.strictObject({ name: nameSchema, amount });

const YEAR_ERROR = `El año debe estar entre ${MIN_YEAR} y ${MAX_YEAR}.`;
const MONTH_ERROR = "Elige un mes válido.";

const item = z.strictObject({ name: nameSchema, planned: amount, actual: amount });

const category = z.strictObject({
  name: nameSchema,
  items: z.array(item).max(DATA_LIMITS.itemsPerMonth, "Demasiadas partidas."),
});

export const importMonthSchema = z
  .strictObject({
    // Sin coerción (a diferencia de periodSchema, que lee la URL): el JSON
    // debe traer números de verdad, no "2026", [2026] ni booleanos.
    year: z
      .number({ error: YEAR_ERROR })
      .int(YEAR_ERROR)
      .min(MIN_YEAR, YEAR_ERROR)
      .max(MAX_YEAR, YEAR_ERROR),
    month: z
      .number({ error: MONTH_ERROR })
      .int(MONTH_ERROR)
      .min(1, MONTH_ERROR)
      .max(12, MONTH_ERROR),
    replace: z.boolean(),
    income: z.strictObject({
      planned: z.array(incomeLine).max(DATA_LIMITS.incomeLinesPerKind, "Demasiadas líneas."),
      actual: z.array(incomeLine).max(DATA_LIMITS.incomeLinesPerKind, "Demasiadas líneas."),
    }),
    categories: z.array(category).max(DATA_LIMITS.categories, "Demasiadas categorías."),
  })
  .superRefine((data, ctx) => {
    const items = data.categories.reduce((sum, c) => sum + c.items.length, 0);
    if (items > DATA_LIMITS.itemsPerMonth) {
      ctx.addIssue({
        code: "custom",
        message: `Un mes no puede tener más de ${DATA_LIMITS.itemsPerMonth} partidas.`,
      });
    }
    const keys = data.categories.map((c) => nameKey(c.name));
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", message: "Hay categorías repetidas en el mes." });
    }
  });

export type ImportMonthData = z.output<typeof importMonthSchema>;
