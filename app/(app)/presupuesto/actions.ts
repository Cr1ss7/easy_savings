"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";

import type { ActionResult } from "@/lib/action-result";
import type { RateLimitName } from "@/lib/auth/rate-limit";
import { periodPath } from "@/lib/budget/periods";
import type { BudgetItem, Category, IncomeItem } from "@/lib/domain/types";
import { formString, type FormState } from "@/lib/forms";
import type { Repositories } from "@/lib/repositories/types";
import { runAction } from "@/lib/server/run-action";
import {
  addBudgetItemSchema,
  addCategorySchema,
  addIncomeItemSchema,
  createBudgetSchema,
  deleteBudgetSchema,
  itemRefSchema,
  renameCategorySchema,
  reorderBudgetItemsSchema,
  reorderCategoriesSchema,
  reorderIncomeItemsSchema,
  setCategoryGroupSchema,
  setStatusSchema,
  updateBudgetItemSchema,
  updateIncomeItemSchema,
  updateNotesSchema,
} from "@/lib/validation/budget";

/**
 * Server Actions del editor de presupuesto.
 *
 * Todas pasan por `runAction` (lib/server/run-action.ts): sesión con getUser()
 * + MFA, validación Zod, limitador por usuario, repositorios atados a la sesión
 * y errores genéricos sin datos financieros en los logs.
 */

function run<S extends z.ZodType, T>(
  action: string,
  schema: S,
  input: unknown,
  fn: (repos: Repositories, data: z.output<S>) => Promise<T>,
  limit: RateLimitName = "budgetWrite",
): Promise<ActionResult<T>> {
  return runAction("presupuesto", action, schema, input, fn, limit);
}

// ---------------------------------------------------------------------------
// Meses
// ---------------------------------------------------------------------------

/** Formulario "Crear mes" (useActionState). Redirige al editor del mes creado. */
export async function createBudgetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = {
    year: formString(formData, "year"),
    month: formString(formData, "month"),
    source: formString(formData, "source"),
  };
  const result = await run(
    "crear mes",
    createBudgetSchema,
    values,
    async (repos, data) => {
      const source =
        data.source === "previous"
          ? await repos.budgets.findLatestBefore(data.year, data.month)
          : null;
      await repos.budgets.create({
        year: data.year,
        month: data.month,
        sourceBudgetId: source?.id ?? null,
      });
      return { year: data.year, month: data.month };
    },
    "budgetCreate",
  );

  if (!result.ok) {
    const message =
      result.code === "conflict" ? "Ese mes ya existe. Ábrelo desde la lista." : result.error;
    return { status: "error", message, values };
  }
  redirect(periodPath(result.data));
}

export async function setBudgetStatusAction(input: unknown): Promise<ActionResult> {
  const result = await run("cambiar estado", setStatusSchema, input, async (repos, data) => {
    await repos.budgets.setStatus(data.budgetId, data.status);
    return null;
  });
  // El mes cambia a/desde solo lectura: se vuelve a renderizar en el servidor.
  if (result.ok) refresh();
  return result;
}

export async function updateBudgetNotesAction(input: unknown): Promise<ActionResult> {
  return run("notas", updateNotesSchema, input, async (repos, data) => {
    await repos.budgets.updateNotes(data.budgetId, data.notes);
    return null;
  });
}

/** Formulario "Eliminar mes": exige escribir ELIMINAR. Borrado lógico. */
export async function deleteBudgetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await run(
    "eliminar mes",
    deleteBudgetSchema,
    { budgetId: formString(formData, "budgetId"), confirm: formString(formData, "confirm").trim() },
    async (repos, data) => {
      await repos.budgets.softDelete(data.budgetId);
      return null;
    },
    "budgetCreate",
  );
  if (!result.ok) return { status: "error", message: result.error };
  redirect("/presupuesto?aviso=eliminado");
}

// ---------------------------------------------------------------------------
// Ingresos
// ---------------------------------------------------------------------------

export async function addIncomeItemAction(input: unknown): Promise<ActionResult<IncomeItem>> {
  return run("agregar ingreso", addIncomeItemSchema, input, (repos, data) =>
    repos.incomeItems.add(data),
  );
}

export async function updateIncomeItemAction(input: unknown): Promise<ActionResult<IncomeItem>> {
  return run("editar ingreso", updateIncomeItemSchema, input, (repos, data) =>
    repos.incomeItems.update(
      data.id,
      data.field === "name" ? { name: data.value } : { amount: data.value },
    ),
  );
}

export async function deleteIncomeItemAction(input: unknown): Promise<ActionResult> {
  return run("eliminar ingreso", itemRefSchema, input, async (repos, data) => {
    await repos.incomeItems.softDelete(data.id);
    return null;
  });
}

export async function reorderIncomeItemsAction(input: unknown): Promise<ActionResult> {
  return run("ordenar ingresos", reorderIncomeItemsSchema, input, async (repos, data) => {
    await repos.incomeItems.reorder(data.budgetId, data.kind, data.ids);
    return null;
  });
}

// ---------------------------------------------------------------------------
// Partidas
// ---------------------------------------------------------------------------

export async function addBudgetItemAction(input: unknown): Promise<ActionResult<BudgetItem>> {
  return run("agregar partida", addBudgetItemSchema, input, (repos, data) =>
    repos.budgetItems.add(data),
  );
}

export async function updateBudgetItemAction(input: unknown): Promise<ActionResult<BudgetItem>> {
  return run("editar partida", updateBudgetItemSchema, input, (repos, data) =>
    repos.budgetItems.update(
      data.id,
      data.field === "name"
        ? { name: data.value }
        : data.field === "planned"
          ? { planned: data.value }
          : { actual: data.value },
    ),
  );
}

export async function deleteBudgetItemAction(input: unknown): Promise<ActionResult> {
  return run("eliminar partida", itemRefSchema, input, async (repos, data) => {
    await repos.budgetItems.softDelete(data.id);
    return null;
  });
}

export async function reorderBudgetItemsAction(input: unknown): Promise<ActionResult> {
  return run("ordenar partidas", reorderBudgetItemsSchema, input, async (repos, data) => {
    await repos.budgetItems.reorder(data.budgetId, data.categoryId, data.ids);
    return null;
  });
}

// ---------------------------------------------------------------------------
// Categorías (compartidas por todos los meses del usuario)
// ---------------------------------------------------------------------------

export async function addCategoryAction(input: unknown): Promise<ActionResult<Category>> {
  return run("agregar categoría", addCategorySchema, input, (repos, data) =>
    repos.categories.add(data),
  );
}

export async function renameCategoryAction(input: unknown): Promise<ActionResult<Category>> {
  return run("renombrar categoría", renameCategorySchema, input, (repos, data) =>
    repos.categories.rename(data.id, data.name),
  );
}

export async function deleteCategoryAction(input: unknown): Promise<ActionResult> {
  return run("eliminar categoría", itemRefSchema, input, async (repos, data) => {
    await repos.categories.softDelete(data.id);
    return null;
  });
}

export async function reorderCategoriesAction(input: unknown): Promise<ActionResult> {
  return run("ordenar categorías", reorderCategoriesSchema, input, async (repos, data) => {
    await repos.categories.reorder(data.ids);
    return null;
  });
}

/** Mapeo 50/30/20 de una categoría. Vuelve a renderizar el análisis en el servidor. */
export async function setCategoryGroupAction(input: unknown): Promise<ActionResult> {
  const result = await run("grupo 50/30/20", setCategoryGroupSchema, input, async (repos, data) => {
    await repos.categories.setGroup(data.id, data.group);
    return null;
  });
  if (result.ok) refresh();
  return result;
}
