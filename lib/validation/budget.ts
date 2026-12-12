import { z } from "zod";

import { parseMoneyInput } from "@/lib/budget/money";
import { MAX_YEAR, MIN_YEAR } from "@/lib/budget/periods";
import { hasControlChars } from "@/lib/validation/text";

/**
 * Esquemas de validación del editor de presupuesto. Se aplican SIEMPRE en el
 * servidor (Server Actions): todo lo que llega del cliente es no confiable.
 *
 * Nunca se acepta `user_id` del cliente: no aparece en ningún esquema.
 * Los montos llegan como TEXTO y se convierten a centavos en el servidor con el
 * mismo parser exacto que usa la UI (sin coma flotante).
 */

export const idSchema = z.uuid({ error: "Identificador inválido." });

/** Nombre de categoría, partida o línea de ingreso (igual que el CHECK de la BD). */
export const nameSchema = z
  .string({ error: "Escribe un nombre." })
  .max(200, "El nombre no puede tener más de 80 caracteres.")
  .transform((value) => value.normalize("NFC").replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, "Escribe un nombre.")
      .max(80, "El nombre no puede tener más de 80 caracteres.")
      .refine((value) => !hasControlChars(value), "El nombre tiene caracteres no permitidos."),
  );

/** Monto escrito por el usuario → centavos (null = campo en blanco). */
export const amountSchema = z
  .string({ error: "Monto inválido." })
  .max(24, "El monto es demasiado grande.")
  .transform((raw, ctx) => {
    const parsed = parseMoneyInput(raw);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.error });
      return z.NEVER;
    }
    return parsed.value;
  });

const YEAR_ERROR = `El año debe estar entre ${MIN_YEAR} y ${MAX_YEAR}.`;
const MONTH_ERROR = "Elige un mes válido.";

export const periodSchema = z.object({
  year: z.coerce
    .number({ error: YEAR_ERROR })
    .int(YEAR_ERROR)
    .min(MIN_YEAR, YEAR_ERROR)
    .max(MAX_YEAR, YEAR_ERROR),
  month: z.coerce
    .number({ error: MONTH_ERROR })
    .int(MONTH_ERROR)
    .min(1, MONTH_ERROR)
    .max(12, MONTH_ERROR),
});

export const incomeKindSchema = z.enum(["planned", "actual"]);
export const budgetStatusSchema = z.enum(["open", "closed"]);

export const createBudgetSchema = periodSchema.extend({
  source: z.enum(["previous", "template"], { error: "Elige cómo quieres empezar el mes." }),
});

export const notesSchema = z
  .string()
  .max(2000, "Las notas no pueden tener más de 2000 caracteres.")
  .transform((value) => value.replace(/\r\n/g, "\n").trim() || null);

const idListSchema = (max: number) =>
  z
    .array(idSchema)
    .min(1)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, "Lista con elementos repetidos.");

// ---------------------------------------------------------------------------
// Entradas de las Server Actions
// ---------------------------------------------------------------------------

export const budgetRefSchema = z.object({ budgetId: idSchema });

export const setStatusSchema = z.object({ budgetId: idSchema, status: budgetStatusSchema });

export const updateNotesSchema = z.object({ budgetId: idSchema, notes: notesSchema });

export const deleteBudgetSchema = z.object({
  budgetId: idSchema,
  // Confirmación explícita escrita por el usuario (operación destructiva).
  confirm: z.literal("ELIMINAR", { error: "Escribe ELIMINAR para confirmar." }),
});

export const addIncomeItemSchema = z.object({
  budgetId: idSchema,
  kind: incomeKindSchema,
  name: nameSchema,
});

export const updateIncomeItemSchema = z.discriminatedUnion("field", [
  z.object({ id: idSchema, field: z.literal("name"), value: nameSchema }),
  z.object({ id: idSchema, field: z.literal("amount"), value: amountSchema }),
]);

export const reorderIncomeItemsSchema = z.object({
  budgetId: idSchema,
  kind: incomeKindSchema,
  ids: idListSchema(30),
});

export const addBudgetItemSchema = z.object({
  budgetId: idSchema,
  categoryId: idSchema,
  name: nameSchema,
});

export const updateBudgetItemSchema = z.discriminatedUnion("field", [
  z.object({ id: idSchema, field: z.literal("name"), value: nameSchema }),
  z.object({ id: idSchema, field: z.literal("planned"), value: amountSchema }),
  z.object({ id: idSchema, field: z.literal("actual"), value: amountSchema }),
]);

export const reorderBudgetItemsSchema = z.object({
  budgetId: idSchema,
  categoryId: idSchema,
  ids: idListSchema(300),
});

export const itemRefSchema = z.object({ id: idSchema });

export const addCategorySchema = z.object({ name: nameSchema });

export const renameCategorySchema = z.object({ id: idSchema, name: nameSchema });

export const reorderCategoriesSchema = z.object({ ids: idListSchema(50) });

export const spendingGroupSchema = z.enum(["need", "want", "saving"], {
  error: "Elige necesidad, deseo o ahorro.",
});

export const setCategoryGroupSchema = z.object({ id: idSchema, group: spendingGroupSchema });

/** Primer mensaje de error legible de un ZodError. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Algunos datos no son válidos.";
}
