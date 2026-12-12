/**
 * Tipos de dominio de la app. Son independientes del proveedor de base de datos:
 * la UI y la lógica de negocio solo conocen estos tipos, nunca filas de Supabase.
 *
 * Dinero: SIEMPRE en centavos enteros (`Cents`). `null` = campo en blanco
 * (cuenta como 0 en los cálculos, pero se distingue de un 0 escrito).
 */
export type Cents = number;

export type BudgetStatus = "open" | "closed";
export type IncomeKind = "planned" | "actual";
export type SpendingGroup = "need" | "want" | "saving";

export interface Profile {
  id: string;
  fullName: string | null;
  currency: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  group: SpendingGroup;
  isSavings: boolean;
  isDefault: boolean;
  deletedAt: string | null;
}

export interface Budget {
  id: string;
  year: number;
  month: number;
  status: BudgetStatus;
  notes: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncomeItem {
  id: string;
  budgetId: string;
  kind: IncomeKind;
  name: string;
  amount: Cents | null;
  sortOrder: number;
}

export interface BudgetItem {
  id: string;
  budgetId: string;
  categoryId: string;
  name: string;
  planned: Cents | null;
  actual: Cents | null;
  sortOrder: number;
}

export interface TemplateItem {
  id: string;
  categoryId: string;
  name: string;
  planned: Cents | null;
  sortOrder: number;
}

/** Suma prevista/real de una categoría en un mes (para reportes). */
export interface CategoryTotal {
  categoryId: string;
  name: string;
  sortOrder: number;
  isSavings: boolean;
  planned: Cents;
  actual: Cents;
}

/** Totales de un mes, ya sumados (para el historial). */
export interface BudgetTotals {
  budget: Budget;
  plannedIncome: Cents;
  actualIncome: Cents;
  categories: CategoryTotal[];
}

/** Un mes completo, listo para el editor y el dashboard. */
export interface BudgetDetail {
  budget: Budget;
  categories: Category[];
  incomeItems: IncomeItem[];
  items: BudgetItem[];
}
