import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { centsToDbAmount, dbAmountToCents } from "@/lib/budget/money";
import type { Database, Tables } from "@/lib/db/database.types";
import type {
  Budget,
  BudgetDetail,
  BudgetItem,
  BudgetStatus,
  Category,
  Cents,
  IncomeItem,
  IncomeKind,
  SpendingGroup,
} from "@/lib/domain/types";
import { fromPostgresError, RepositoryError } from "@/lib/repositories/errors";
import type {
  BudgetItemPatch,
  BudgetItemRepository,
  BudgetRepository,
  CategoryRepository,
  CreateBudgetInput,
  ImportMonthInput,
  IncomeItemPatch,
  IncomeItemRepository,
} from "@/lib/repositories/types";

/**
 * Implementación Supabase de presupuestos, categorías, ingresos y partidas.
 *
 * Control de acceso en 3 capas:
 *  1. Cada consulta filtra por `user_id = this.userId` (que viene de la sesión).
 *  2. RLS en Postgres (user_id = auth.uid() y sesión AAL2).
 *  3. FKs compuestas (padre_id, user_id) y triggers de reglas de negocio.
 *
 * Las escrituras sobre un id del cliente se hacen con UPDATE ... WHERE id AND
 * user_id ... RETURNING: si no devuelve fila, el id no es del usuario (o no
 * existe) y se lanza `not_found`. La comprobación y la escritura son la MISMA
 * sentencia, así que no hay carrera entre "verificar" y "operar" (TOCTOU).
 */

type Db = SupabaseClient<Database>;

const BUDGET_COLS = "id, year, month, status, notes, closed_at, created_at, updated_at" as const;
const CATEGORY_COLS =
  "id, name, sort_order, group_503020, is_savings, is_default, deleted_at" as const;
const INCOME_COLS = "id, budget_id, kind, name, amount, sort_order" as const;
const ITEM_COLS =
  "id, budget_id, category_id, name, planned_amount, actual_amount, sort_order" as const;

/** Límite defensivo de filas por consulta de listado. */
const MAX_LIST = 600;

// ---------------------------------------------------------------------------
// Mapeo fila → dominio
// ---------------------------------------------------------------------------

function toBudget(
  row: Pick<
    Tables<"budgets">,
    "id" | "year" | "month" | "status" | "notes" | "closed_at" | "created_at" | "updated_at"
  >,
): Budget {
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    status: row.status,
    notes: row.notes,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCategory(
  row: Pick<
    Tables<"categories">,
    "id" | "name" | "sort_order" | "group_503020" | "is_savings" | "is_default" | "deleted_at"
  >,
): Category {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    group: row.group_503020,
    isSavings: row.is_savings,
    isDefault: row.is_default,
    deletedAt: row.deleted_at,
  };
}

function toIncomeItem(
  row: Pick<Tables<"income_items">, "id" | "budget_id" | "kind" | "name" | "amount" | "sort_order">,
): IncomeItem {
  return {
    id: row.id,
    budgetId: row.budget_id,
    kind: row.kind,
    name: row.name,
    amount: dbAmountToCents(row.amount),
    sortOrder: row.sort_order,
  };
}

function toBudgetItem(
  row: Pick<
    Tables<"budget_items">,
    "id" | "budget_id" | "category_id" | "name" | "planned_amount" | "actual_amount" | "sort_order"
  >,
): BudgetItem {
  return {
    id: row.id,
    budgetId: row.budget_id,
    categoryId: row.category_id,
    name: row.name,
    planned: dbAmountToCents(row.planned_amount),
    actual: dbAmountToCents(row.actual_amount),
    sortOrder: row.sort_order,
  };
}

/**
 * Centavos → NUMERIC exacto. Se envía como TEXTO decimal ("63.57"), que
 * Postgres convierte a NUMERIC sin pasar por coma flotante. Los tipos generados
 * declaran `number`, por eso el cast (el valor en tiempo de ejecución es string).
 */
function toNumeric(cents: Cents | null): number | null {
  return centsToDbAmount(cents) as unknown as number | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Comprobaciones de pertenencia
// ---------------------------------------------------------------------------

/** El mes existe, es del usuario, no está borrado y está abierto. */
async function assertOpenBudget(db: Db, userId: string, budgetId: string): Promise<void> {
  const { data, error } = await db
    .from("budgets")
    .select("status")
    .eq("id", budgetId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw fromPostgresError(error);
  if (!data) throw new RepositoryError("not_found");
  if (data.status === "closed") throw new RepositoryError("budget_closed");
}

/** La categoría existe, es del usuario y no está borrada. */
async function assertLiveCategory(db: Db, userId: string, categoryId: string): Promise<void> {
  const { data, error } = await db
    .from("categories")
    .select("id")
    .eq("id", categoryId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw fromPostgresError(error);
  if (!data) throw new RepositoryError("not_found");
}

function nextSortOrder(rows: { sort_order: number }[] | null): number {
  return rows && rows.length > 0 ? rows[0].sort_order + 1 : 0;
}

/** Meses máximos por exportación (10 años). */
const MAX_DETAIL_MONTHS = 120;
/** Ids por filtro `in (...)` (mantiene la URL de PostgREST corta). */
const ID_CHUNK = 40;
/**
 * Filas por página. Menor que `max_rows` de PostgREST (1000): así una página
 * incompleta significa de verdad "no hay más" y nunca se trunca en silencio.
 */
const PAGE_SIZE = 500;
const MAX_PAGES = 200;

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function fetchAllPages<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let n = 0; n < MAX_PAGES; n++) {
    const { data, error } = await page(n * PAGE_SIZE, (n + 1) * PAGE_SIZE - 1);
    if (error) throw fromPostgresError(error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
  throw new RepositoryError("limit_reached");
}

// ---------------------------------------------------------------------------
// Meses
// ---------------------------------------------------------------------------

export class SupabaseBudgetRepository implements BudgetRepository {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
  ) {}

  async list(): Promise<Budget[]> {
    const { data, error } = await this.db
      .from("budgets")
      .select(BUDGET_COLS)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("year", { ascending: false })
      .order("month", { ascending: false })
      .limit(MAX_LIST);
    if (error) throw fromPostgresError(error);
    return data.map(toBudget);
  }

  async getByPeriod(year: number, month: number): Promise<BudgetDetail | null> {
    const { data: budgetRow, error } = await this.db
      .from("budgets")
      .select(BUDGET_COLS)
      .eq("user_id", this.userId)
      .eq("year", year)
      .eq("month", month)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!budgetRow) return null;

    const [categories, income, items] = await Promise.all([
      this.db
        .from("categories")
        .select(CATEGORY_COLS)
        .eq("user_id", this.userId)
        .is("deleted_at", null)
        .order("sort_order")
        .order("id") // desempate: orden estable entre filas con el mismo sort_order
        .limit(MAX_LIST),
      this.db
        .from("income_items")
        .select(INCOME_COLS)
        .eq("budget_id", budgetRow.id)
        .eq("user_id", this.userId)
        .is("deleted_at", null)
        .order("sort_order")
        .order("id") // desempate: orden estable entre filas con el mismo sort_order
        .limit(MAX_LIST),
      this.db
        .from("budget_items")
        .select(ITEM_COLS)
        .eq("budget_id", budgetRow.id)
        .eq("user_id", this.userId)
        .is("deleted_at", null)
        .order("sort_order")
        .order("id") // desempate: orden estable entre filas con el mismo sort_order
        .limit(MAX_LIST),
    ]);
    if (categories.error) throw fromPostgresError(categories.error);
    if (income.error) throw fromPostgresError(income.error);
    if (items.error) throw fromPostgresError(items.error);

    // Categorías ya borradas que este mes (p. ej. uno cerrado) todavía usa:
    // se cargan para que el historial no cambie.
    const live = new Set(categories.data.map((c) => c.id));
    const missing = [
      ...new Set(items.data.map((i) => i.category_id).filter((id) => !live.has(id))),
    ];
    let archived: typeof categories.data = [];
    if (missing.length > 0) {
      const res = await this.db
        .from("categories")
        .select(CATEGORY_COLS)
        .eq("user_id", this.userId)
        .in("id", missing);
      if (res.error) throw fromPostgresError(res.error);
      archived = res.data;
    }

    return {
      budget: toBudget(budgetRow),
      categories: [...categories.data, ...archived].map(toCategory),
      incomeItems: income.data.map(toIncomeItem),
      items: items.data.map(toBudgetItem),
    };
  }

  async findLatestBefore(year: number, month: number): Promise<Budget | null> {
    const { data, error } = await this.db
      .from("budgets")
      .select(BUDGET_COLS)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      // (year < Y) o (year = Y y month < M). Valores numéricos ya validados.
      .or(
        `year.lt.${Math.trunc(year)},and(year.eq.${Math.trunc(year)},month.lt.${Math.trunc(month)})`,
      )
      .order("year", { ascending: false })
      .order("month", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    return data ? toBudget(data) : null;
  }

  async create(input: CreateBudgetInput): Promise<string> {
    const { data, error } = await this.db.rpc("create_budget", {
      p_year: input.year,
      p_month: input.month,
      ...(input.sourceBudgetId ? { p_source_budget_id: input.sourceBudgetId } : {}),
    });
    if (error) throw fromPostgresError(error);
    return data;
  }

  async setStatus(budgetId: string, status: BudgetStatus): Promise<Budget> {
    const { data, error } = await this.db
      .from("budgets")
      .update({ status })
      .eq("id", budgetId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(BUDGET_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toBudget(data);
  }

  async updateNotes(budgetId: string, notes: string | null): Promise<void> {
    const { data, error } = await this.db
      .from("budgets")
      .update({ notes })
      .eq("id", budgetId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
  }

  async softDelete(budgetId: string): Promise<Budget> {
    const { data, error } = await this.db
      .from("budgets")
      .update({ deleted_at: nowIso() })
      .eq("id", budgetId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(BUDGET_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toBudget(data);
  }

  async getDetails(budgetIds: string[]): Promise<BudgetDetail[]> {
    const ids = [...new Set(budgetIds)];
    if (ids.length === 0) return [];
    if (ids.length > MAX_DETAIL_MONTHS) throw new RepositoryError("validation");

    const budgetRows = [];
    for (const chunk of chunks(ids, ID_CHUNK)) {
      const { data, error } = await this.db
        .from("budgets")
        .select(BUDGET_COLS)
        .eq("user_id", this.userId)
        .is("deleted_at", null)
        .in("id", chunk);
      if (error) throw fromPostgresError(error);
      budgetRows.push(...data);
    }
    if (budgetRows.length === 0) return [];
    const liveIds = budgetRows.map((b) => b.id);

    // Todas las categorías del usuario, también las borradas (meses antiguos
    // pueden tener partidas en ellas). Se pagina: nunca se trunca en silencio.
    const categoryRows = await fetchAllPages((from, to) =>
      this.db
        .from("categories")
        .select(CATEGORY_COLS)
        .eq("user_id", this.userId)
        .order("sort_order")
        .order("id")
        .range(from, to),
    );
    const incomeRows = [];
    const itemRows = [];
    for (const chunk of chunks(liveIds, ID_CHUNK)) {
      incomeRows.push(
        ...(await fetchAllPages((from, to) =>
          this.db
            .from("income_items")
            .select(INCOME_COLS)
            .eq("user_id", this.userId)
            .is("deleted_at", null)
            .in("budget_id", chunk)
            .order("budget_id")
            .order("sort_order")
            .order("id")
            .range(from, to),
        )),
      );
      itemRows.push(
        ...(await fetchAllPages((from, to) =>
          this.db
            .from("budget_items")
            .select(ITEM_COLS)
            .eq("user_id", this.userId)
            .is("deleted_at", null)
            .in("budget_id", chunk)
            .order("budget_id")
            .order("sort_order")
            .order("id")
            .range(from, to),
        )),
      );
    }

    const categories = categoryRows.map(toCategory);
    const live = categories.filter((c) => c.deletedAt === null);
    const byId = new Map(budgetRows.map((row) => [row.id, toBudget(row)]));
    const details: BudgetDetail[] = [];
    for (const id of ids) {
      const budget = byId.get(id);
      if (!budget) continue;
      const items = itemRows.filter((i) => i.budget_id === id).map(toBudgetItem);
      const used = new Set(items.map((i) => i.categoryId));
      details.push({
        budget,
        categories: [...live, ...categories.filter((c) => c.deletedAt !== null && used.has(c.id))],
        incomeItems: incomeRows.filter((i) => i.budget_id === id).map(toIncomeItem),
        items,
      });
    }
    return details;
  }

  async importMonth(input: ImportMonthInput): Promise<string> {
    const line = (l: { name: string; amount: Cents | null }) => ({
      name: l.name,
      amount: centsToDbAmount(l.amount),
    });
    const { data, error } = await this.db.rpc("import_budget_month", {
      p_year: input.year,
      p_month: input.month,
      p_replace: input.replace,
      p_income: {
        planned: input.income.planned.map(line),
        actual: input.income.actual.map(line),
      },
      // Montos como texto decimal exacto ("63.57"): sin coma flotante.
      p_categories: input.categories.map((category) => ({
        id: category.categoryId,
        name: category.name,
        items: category.items.map((item) => ({
          name: item.name,
          planned: centsToDbAmount(item.planned),
          actual: centsToDbAmount(item.actual),
        })),
      })),
    });
    if (error) throw fromPostgresError(error);
    return data;
  }
}

// ---------------------------------------------------------------------------
// Líneas de ingreso
// ---------------------------------------------------------------------------

export class SupabaseIncomeItemRepository implements IncomeItemRepository {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
  ) {}

  async add(input: { budgetId: string; kind: IncomeKind; name: string }): Promise<IncomeItem> {
    await assertOpenBudget(this.db, this.userId, input.budgetId);

    const { data: last, error: lastError } = await this.db
      .from("income_items")
      .select("sort_order")
      .eq("budget_id", input.budgetId)
      .eq("user_id", this.userId)
      .eq("kind", input.kind)
      .is("deleted_at", null)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (lastError) throw fromPostgresError(lastError);

    const { data, error } = await this.db
      .from("income_items")
      .insert({
        budget_id: input.budgetId,
        user_id: this.userId,
        kind: input.kind,
        name: input.name,
        sort_order: nextSortOrder(last),
      })
      .select(INCOME_COLS)
      .single();
    if (error) throw fromPostgresError(error);
    return toIncomeItem(data);
  }

  async update(id: string, patch: IncomeItemPatch): Promise<IncomeItem> {
    const row: { name?: string; amount?: number | null } = {};
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.amount !== undefined) row.amount = toNumeric(patch.amount);
    if (Object.keys(row).length === 0) throw new RepositoryError("validation");

    const { data, error } = await this.db
      .from("income_items")
      .update(row)
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(INCOME_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toIncomeItem(data);
  }

  async softDelete(id: string): Promise<void> {
    const { data, error } = await this.db
      .from("income_items")
      .update({ deleted_at: nowIso() })
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
  }

  async reorder(budgetId: string, kind: IncomeKind, ids: string[]): Promise<void> {
    const { error } = await this.db.rpc("reorder_income_items", {
      p_budget_id: budgetId,
      p_kind: kind,
      p_item_ids: ids,
    });
    if (error) throw fromPostgresError(error);
  }
}

// ---------------------------------------------------------------------------
// Partidas de gasto
// ---------------------------------------------------------------------------

export class SupabaseBudgetItemRepository implements BudgetItemRepository {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
  ) {}

  async add(input: { budgetId: string; categoryId: string; name: string }): Promise<BudgetItem> {
    await Promise.all([
      assertOpenBudget(this.db, this.userId, input.budgetId),
      assertLiveCategory(this.db, this.userId, input.categoryId),
    ]);

    const { data: last, error: lastError } = await this.db
      .from("budget_items")
      .select("sort_order")
      .eq("budget_id", input.budgetId)
      .eq("category_id", input.categoryId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (lastError) throw fromPostgresError(lastError);

    const { data, error } = await this.db
      .from("budget_items")
      .insert({
        budget_id: input.budgetId,
        category_id: input.categoryId,
        user_id: this.userId,
        name: input.name,
        sort_order: nextSortOrder(last),
      })
      .select(ITEM_COLS)
      .single();
    if (error) throw fromPostgresError(error);
    return toBudgetItem(data);
  }

  async update(id: string, patch: BudgetItemPatch): Promise<BudgetItem> {
    const row: { name?: string; planned_amount?: number | null; actual_amount?: number | null } =
      {};
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.planned !== undefined) row.planned_amount = toNumeric(patch.planned);
    if (patch.actual !== undefined) row.actual_amount = toNumeric(patch.actual);
    if (Object.keys(row).length === 0) throw new RepositoryError("validation");

    const { data, error } = await this.db
      .from("budget_items")
      .update(row)
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(ITEM_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toBudgetItem(data);
  }

  async softDelete(id: string): Promise<void> {
    const { data, error } = await this.db
      .from("budget_items")
      .update({ deleted_at: nowIso() })
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
  }

  async reorder(budgetId: string, categoryId: string, ids: string[]): Promise<void> {
    const { error } = await this.db.rpc("reorder_budget_items", {
      p_budget_id: budgetId,
      p_category_id: categoryId,
      p_item_ids: ids,
    });
    if (error) throw fromPostgresError(error);
  }
}

// ---------------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------------

export class SupabaseCategoryRepository implements CategoryRepository {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
  ) {}

  async list(): Promise<Category[]> {
    const { data, error } = await this.db
      .from("categories")
      .select(CATEGORY_COLS)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("sort_order")
      .limit(MAX_LIST);
    if (error) throw fromPostgresError(error);
    return data.map(toCategory);
  }

  async add(input: { name: string }): Promise<Category> {
    const { data: last, error: lastError } = await this.db
      .from("categories")
      .select("sort_order")
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (lastError) throw fromPostgresError(lastError);

    const { data, error } = await this.db
      .from("categories")
      .insert({ user_id: this.userId, name: input.name, sort_order: nextSortOrder(last) })
      .select(CATEGORY_COLS)
      .single();
    if (error) throw fromPostgresError(error);
    return toCategory(data);
  }

  async rename(id: string, name: string): Promise<Category> {
    const { data, error } = await this.db
      .from("categories")
      .update({ name })
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(CATEGORY_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toCategory(data);
  }

  async setGroup(id: string, group: SpendingGroup): Promise<Category> {
    const { data, error } = await this.db
      .from("categories")
      .update({ group_503020: group })
      .eq("id", id)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select(CATEGORY_COLS)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    if (!data) throw new RepositoryError("not_found");
    return toCategory(data);
  }

  async softDelete(id: string): Promise<void> {
    const { error } = await this.db.rpc("delete_category", { p_category_id: id });
    if (error) throw fromPostgresError(error);
  }

  async reorder(ids: string[]): Promise<void> {
    const { error } = await this.db.rpc("reorder_categories", { p_category_ids: ids });
    if (error) throw fromPostgresError(error);
  }
}
