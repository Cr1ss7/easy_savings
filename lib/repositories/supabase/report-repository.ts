import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { dbAmountToCents } from "@/lib/budget/money";
import { comparePeriods, isValidPeriod, type Period } from "@/lib/budget/periods";
import type { Database } from "@/lib/db/database.types";
import type { BudgetTotals, CategoryTotal } from "@/lib/domain/types";
import { fromPostgresError, RepositoryError } from "@/lib/repositories/errors";
import type { ReportRepository } from "@/lib/repositories/types";

/**
 * Reportes (dashboard/historial). Solo LEE y SUMA; las fórmulas se aplican en
 * lib/budget (módulo puro). Control de acceso: filtro por user_id de la sesión +
 * RLS + funciones SQL SECURITY INVOKER que vuelven a filtrar por auth.uid().
 */

type Db = SupabaseClient<Database>;

/** Máximo de meses por consulta (igual que el límite de las funciones SQL). */
export const MAX_REPORT_MONTHS = 24;

export class SupabaseReportRepository implements ReportRepository {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
  ) {}

  async totalsBetween(from: Period, to: Period): Promise<BudgetTotals[]> {
    const months = (to.year - from.year) * 12 + (to.month - from.month) + 1;
    if (
      !isValidPeriod(from) ||
      !isValidPeriod(to) ||
      comparePeriods(from, to) > 0 ||
      months > MAX_REPORT_MONTHS
    ) {
      // Un rango demasiado amplio se rechaza (no se recorta en silencio).
      throw new RepositoryError("validation");
    }

    const { data: rows, error } = await this.db
      .from("budgets")
      .select("id, year, month, status, notes, closed_at, created_at, updated_at")
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .gte("year", from.year)
      .lte("year", to.year)
      .order("year")
      .order("month")
      // El rango abarca como máximo 3 años calendario (36 meses posibles).
      .limit(36);
    if (error) throw fromPostgresError(error);

    const budgets = rows.filter((b) => comparePeriods(b, from) >= 0 && comparePeriods(b, to) <= 0);
    if (budgets.length === 0) return [];

    const ids = budgets.map((b) => b.id);
    const [categoryTotals, incomeTotals] = await Promise.all([
      this.db.rpc("budget_category_totals", { p_budget_ids: ids }),
      this.db.rpc("budget_income_totals", { p_budget_ids: ids }),
    ]);
    if (categoryTotals.error) throw fromPostgresError(categoryTotals.error);
    if (incomeTotals.error) throw fromPostgresError(incomeTotals.error);

    // Nombre, orden y marca de ahorro de las categorías usadas (incluye las ya
    // borradas: un mes antiguo conserva su historial).
    const categoryIds = [...new Set(categoryTotals.data.map((r) => r.category_id))];
    const meta = new Map<string, { name: string; sortOrder: number; isSavings: boolean }>();
    if (categoryIds.length > 0) {
      const { data: cats, error: catError } = await this.db
        .from("categories")
        .select("id, name, sort_order, is_savings")
        .eq("user_id", this.userId)
        .in("id", categoryIds);
      if (catError) throw fromPostgresError(catError);
      for (const c of cats) {
        meta.set(c.id, { name: c.name, sortOrder: c.sort_order, isSavings: c.is_savings });
      }
    }

    return budgets.map((b) => {
      const income = incomeTotals.data.filter((r) => r.budget_id === b.id);
      const sumKind = (kind: "planned" | "actual") =>
        income
          .filter((r) => r.kind === kind)
          .reduce((acc, r) => acc + (dbAmountToCents(r.total) ?? 0), 0);

      const categories: CategoryTotal[] = categoryTotals.data
        .filter((r) => r.budget_id === b.id && meta.has(r.category_id))
        .map((r) => {
          const m = meta.get(r.category_id)!;
          return {
            categoryId: r.category_id,
            name: m.name,
            sortOrder: m.sortOrder,
            isSavings: m.isSavings,
            planned: dbAmountToCents(r.planned) ?? 0,
            actual: dbAmountToCents(r.actual) ?? 0,
          };
        })
        .sort((x, y) => x.sortOrder - y.sortOrder);

      return {
        budget: {
          id: b.id,
          year: b.year,
          month: b.month,
          status: b.status,
          notes: b.notes,
          closedAt: b.closed_at,
          createdAt: b.created_at,
          updatedAt: b.updated_at,
        },
        plannedIncome: sumKind("planned"),
        actualIncome: sumKind("actual"),
        categories,
      };
    });
  }
}
