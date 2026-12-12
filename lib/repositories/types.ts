import type { Period } from "@/lib/budget/periods";
import type {
  Budget,
  BudgetDetail,
  BudgetTotals,
  BudgetItem,
  BudgetStatus,
  Category,
  Cents,
  IncomeItem,
  IncomeKind,
  Profile,
  SpendingGroup,
} from "@/lib/domain/types";

/**
 * Contratos de acceso a datos. La app depende SOLO de estas interfaces.
 *
 * Hoy se implementan con Supabase (`lib/repositories/supabase/*`). Para migrar a
 * AWS (RDS/Aurora + Cognito) basta con escribir otra implementación de estas
 * interfaces (p. ej. con Drizzle/pg) y cambiar la fábrica en `index.ts`.
 *
 * Reglas para TODAS las implementaciones (control de acceso, OWASP A01):
 *  - Reciben el id del usuario ya autenticado y DEBEN filtrar por él en cada
 *    consulta (además de RLS en Supabase, o del WHERE explícito en RDS).
 *  - Antes de operar sobre un id que manda el cliente (budgetId, categoryId,
 *    itemId) comprueban que pertenece al usuario; si no, lanzan `not_found`
 *    (no se revela si el id existe para otra persona).
 *  - Nunca aceptan user_id como parámetro de entrada.
 */

export interface ProfileUpdate {
  fullName?: string | null;
  currency?: string;
}

export interface ProfileRepository {
  /** Perfil del usuario autenticado (null si aún no existe). */
  getCurrent(): Promise<Profile | null>;
  update(input: ProfileUpdate): Promise<Profile>;
}

export interface CreateBudgetInput {
  year: number;
  month: number;
  /** Mes del que se copian categorías, partidas y montos previstos (null = plantilla). */
  sourceBudgetId: string | null;
}

/** Un mes importado de Excel, con las categorías ya resueltas por nombre. */
export interface ImportMonthInput {
  year: number;
  month: number;
  /** Si el mes ya existe: true = reemplazar su contenido; false = conflicto. */
  replace: boolean;
  income: {
    planned: { name: string; amount: Cents | null }[];
    actual: { name: string; amount: Cents | null }[];
  };
  categories: {
    /** Categoría existente del usuario, o null para crearla (por nombre). */
    categoryId: string | null;
    name: string;
    items: { name: string; planned: Cents | null; actual: Cents | null }[];
  }[];
}

export interface BudgetRepository {
  /** Meses del usuario (sin los borrados), del más reciente al más antiguo. */
  list(): Promise<Budget[]>;
  /** Mes completo para el editor, o null si no existe. */
  getByPeriod(year: number, month: number): Promise<BudgetDetail | null>;
  /** El mes más reciente ANTERIOR al periodo dado (para "crear a partir del anterior"). */
  findLatestBefore(year: number, month: number): Promise<Budget | null>;
  /** Crea el mes y devuelve su id. `conflict` si ya existe. */
  create(input: CreateBudgetInput): Promise<string>;
  setStatus(budgetId: string, status: BudgetStatus): Promise<Budget>;
  updateNotes(budgetId: string, notes: string | null): Promise<void>;
  /** Borrado lógico. */
  softDelete(budgetId: string): Promise<Budget>;
  /**
   * Varios meses completos (para exportar), en el orden de `budgetIds`. Los ids
   * que no son del usuario o están borrados se ignoran. Máximo 120.
   */
  getDetails(budgetIds: string[]): Promise<BudgetDetail[]>;
  /** Importa un mes de forma atómica y devuelve su id. */
  importMonth(input: ImportMonthInput): Promise<string>;
}

export interface IncomeItemPatch {
  name?: string;
  amount?: Cents | null;
}

export interface IncomeItemRepository {
  add(input: { budgetId: string; kind: IncomeKind; name: string }): Promise<IncomeItem>;
  update(id: string, patch: IncomeItemPatch): Promise<IncomeItem>;
  softDelete(id: string): Promise<void>;
  /** `ids` debe contener exactamente las líneas vivas de ese tipo en ese mes. */
  reorder(budgetId: string, kind: IncomeKind, ids: string[]): Promise<void>;
}

export interface BudgetItemPatch {
  name?: string;
  planned?: Cents | null;
  actual?: Cents | null;
}

export interface BudgetItemRepository {
  add(input: { budgetId: string; categoryId: string; name: string }): Promise<BudgetItem>;
  update(id: string, patch: BudgetItemPatch): Promise<BudgetItem>;
  softDelete(id: string): Promise<void>;
  /** `ids` debe contener exactamente las partidas vivas de esa categoría en ese mes. */
  reorder(budgetId: string, categoryId: string, ids: string[]): Promise<void>;
}

export interface CategoryRepository {
  /** Categorías vivas, en orden. */
  list(): Promise<Category[]>;
  add(input: { name: string }): Promise<Category>;
  rename(id: string, name: string): Promise<Category>;
  /** Grupo de la regla 50/30/20 (necesidad, deseo o ahorro). */
  setGroup(id: string, group: SpendingGroup): Promise<Category>;
  /** Borrado lógico (se quita de la plantilla y de los meses abiertos). */
  softDelete(id: string): Promise<void>;
  /** `ids` debe contener exactamente las categorías vivas del usuario. */
  reorder(ids: string[]): Promise<void>;
}

export interface ReportRepository {
  /**
   * Totales sumados de los meses del usuario entre `from` y `to` (inclusive),
   * de lo más antiguo a lo más reciente. Máximo 24 meses.
   */
  totalsBetween(from: Period, to: Period): Promise<BudgetTotals[]>;
}

export interface Repositories {
  userId: string;
  profiles: ProfileRepository;
  budgets: BudgetRepository;
  incomeItems: IncomeItemRepository;
  budgetItems: BudgetItemRepository;
  categories: CategoryRepository;
  reports: ReportRepository;
}
