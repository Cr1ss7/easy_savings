"use client";

import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Lock,
  LockOpen,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useId, useMemo, useReducer, useState, useTransition } from "react";

import {
  addBudgetItemAction,
  addCategoryAction,
  addIncomeItemAction,
  deleteBudgetItemAction,
  deleteCategoryAction,
  deleteIncomeItemAction,
  renameCategoryAction,
  reorderBudgetItemsAction,
  reorderCategoriesAction,
  reorderIncomeItemsAction,
  setBudgetStatusAction,
  updateBudgetItemAction,
  updateBudgetNotesAction,
  updateIncomeItemAction,
} from "@/app/(app)/presupuesto/actions";
import { AmountInput, NameInput } from "@/components/budget/fields";
import {
  SaveIndicator,
  SaveTrackerProvider,
  useAutosave,
  useSaveTracker,
} from "@/components/budget/save-tracker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  budgetInputFromDetail,
  calculateBudget,
  itemDifference,
  type CategorySummary,
} from "@/lib/budget/calculations";
import { formatMoney, formatSignedMoney } from "@/lib/budget/money";
import type {
  BudgetDetail,
  BudgetItem,
  Category,
  Cents,
  IncomeItem,
  IncomeKind,
} from "@/lib/domain/types";

// ---------------------------------------------------------------------------
// Estado local del editor (fuente de verdad visual; el servidor valida todo)
// ---------------------------------------------------------------------------

interface EditorState {
  categories: Category[];
  incomeItems: IncomeItem[];
  items: BudgetItem[];
}

type EditorAction =
  | { type: "item/patch"; id: string; patch: Partial<BudgetItem> }
  | { type: "item/add"; item: BudgetItem }
  | { type: "item/remove"; id: string }
  | { type: "item/order"; ids: string[] }
  | { type: "income/patch"; id: string; patch: Partial<IncomeItem> }
  | { type: "income/add"; item: IncomeItem }
  | { type: "income/remove"; id: string }
  | { type: "income/order"; ids: string[] }
  | { type: "category/add"; category: Category }
  | { type: "category/patch"; id: string; patch: Partial<Category> }
  | { type: "category/remove"; id: string }
  | { type: "category/restore"; category: Category; items: BudgetItem[] }
  | { type: "category/order"; ids: string[] };

function applyOrder<T extends { id: string; sortOrder: number }>(rows: T[], ids: string[]): T[] {
  const position = new Map(ids.map((id, index) => [id, index]));
  return rows.map((row) =>
    position.has(row.id) ? { ...row, sortOrder: position.get(row.id)! } : row,
  );
}

function reducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "item/patch":
      return {
        ...state,
        items: state.items.map((i) => (i.id === action.id ? { ...i, ...action.patch } : i)),
      };
    case "item/add":
      return { ...state, items: [...state.items, action.item] };
    case "item/remove":
      return { ...state, items: state.items.filter((i) => i.id !== action.id) };
    case "item/order":
      return { ...state, items: applyOrder(state.items, action.ids) };
    case "income/patch":
      return {
        ...state,
        incomeItems: state.incomeItems.map((i) =>
          i.id === action.id ? { ...i, ...action.patch } : i,
        ),
      };
    case "income/add":
      return { ...state, incomeItems: [...state.incomeItems, action.item] };
    case "income/remove":
      return { ...state, incomeItems: state.incomeItems.filter((i) => i.id !== action.id) };
    case "income/order":
      return { ...state, incomeItems: applyOrder(state.incomeItems, action.ids) };
    case "category/add":
      return { ...state, categories: [...state.categories, action.category] };
    case "category/patch":
      return {
        ...state,
        categories: state.categories.map((c) =>
          c.id === action.id ? { ...c, ...action.patch } : c,
        ),
      };
    case "category/remove":
      return {
        ...state,
        categories: state.categories.filter((c) => c.id !== action.id),
        items: state.items.filter((i) => i.categoryId !== action.id),
      };
    case "category/restore":
      return {
        ...state,
        categories: [...state.categories, action.category],
        items: [...state.items, ...action.items],
      };
    case "category/order":
      return { ...state, categories: applyOrder(state.categories, action.ids) };
  }
}

const bySortOrder = <T extends { sortOrder: number }>(a: T, b: T) => a.sortOrder - b.sortOrder;

/** Mueve un id una posición arriba (-1) o abajo (+1). null si no se puede. */
function moved(ids: string[], id: string, delta: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

function signClass(cents: Cents): string {
  return cents > 0 ? "text-positive" : cents < 0 ? "text-negative" : "text-muted-foreground";
}

// ---------------------------------------------------------------------------
// Componente raíz
// ---------------------------------------------------------------------------

export function BudgetEditor({ detail, currency }: { detail: BudgetDetail; currency: string }) {
  return (
    <SaveTrackerProvider>
      <EditorInner detail={detail} currency={currency} />
    </SaveTrackerProvider>
  );
}

function EditorInner({ detail, currency }: { detail: BudgetDetail; currency: string }) {
  const { budget } = detail;
  const readOnly = budget.status === "closed";
  const { track, flushAll } = useSaveTracker();
  const [state, dispatch] = useReducer(reducer, {
    categories: detail.categories,
    incomeItems: detail.incomeItems,
    items: detail.items,
  });
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [statusPending, startStatus] = useTransition();
  const money = (cents: Cents) => formatMoney(cents, currency);

  const summary = useMemo(
    () => calculateBudget(budgetInputFromDetail({ budget, ...state })),
    [budget, state],
  );
  const summaryById = useMemo(
    () => new Map(summary.categories.map((c) => [c.id, c])),
    [summary.categories],
  );

  const itemsByCategory = useMemo(() => {
    const map = new Map<string, BudgetItem[]>();
    for (const item of [...state.items].sort(bySortOrder)) {
      const list = map.get(item.categoryId) ?? [];
      list.push(item);
      map.set(item.categoryId, list);
    }
    return map;
  }, [state.items]);

  const liveCategories = useMemo(
    () => state.categories.filter((c) => c.deletedAt === null).sort(bySortOrder),
    [state.categories],
  );
  const visibleCategories = useMemo(
    () =>
      state.categories
        .filter((c) => c.deletedAt === null || itemsByCategory.has(c.id))
        .sort(bySortOrder),
    [state.categories, itemsByCategory],
  );

  // --- Mes ------------------------------------------------------------------

  function toggleStatus() {
    const next = readOnly ? "open" : "closed";
    if (
      next === "closed" &&
      !window.confirm("¿Cerrar el mes? Quedará en solo lectura. Podrás reabrirlo cuando quieras.")
    ) {
      return;
    }
    flushAll(); // los cambios pendientes se envían ANTES del cierre (las acciones van en serie)
    startStatus(async () => {
      await track(() => setBudgetStatusAction({ budgetId: budget.id, status: next }));
    });
  }

  // --- Ingresos -------------------------------------------------------------

  async function addIncome(kind: IncomeKind) {
    const result = await track(() =>
      addIncomeItemAction({ budgetId: budget.id, kind, name: "Nuevo ingreso" }),
    );
    if (result.ok) {
      dispatch({ type: "income/add", item: result.data });
      setFocusId(result.data.id);
    }
  }

  async function removeIncome(item: IncomeItem) {
    if (!window.confirm(`¿Eliminar la línea de ingreso "${item.name}"?`)) return;
    flushAll(); // lo escrito en la fila se guarda antes de borrarla (acciones en serie)
    dispatch({ type: "income/remove", id: item.id });
    const result = await track(() => deleteIncomeItemAction({ id: item.id }));
    if (!result.ok) dispatch({ type: "income/add", item });
  }

  async function moveIncome(item: IncomeItem, delta: -1 | 1) {
    const ids = state.incomeItems
      .filter((i) => i.kind === item.kind)
      .sort(bySortOrder)
      .map((i) => i.id);
    const next = moved(ids, item.id, delta);
    if (!next) return;
    dispatch({ type: "income/order", ids: next });
    const result = await track(() =>
      reorderIncomeItemsAction({ budgetId: budget.id, kind: item.kind, ids: next }),
    );
    if (!result.ok) dispatch({ type: "income/order", ids });
  }

  // --- Partidas -------------------------------------------------------------

  async function addItem(category: Category) {
    const result = await track(() =>
      addBudgetItemAction({ budgetId: budget.id, categoryId: category.id, name: "Nueva partida" }),
    );
    if (result.ok) {
      dispatch({ type: "item/add", item: result.data });
      setFocusId(result.data.id);
    }
  }

  async function removeItem(item: BudgetItem) {
    if (!window.confirm(`¿Eliminar la partida "${item.name}" de este mes?`)) return;
    flushAll();
    dispatch({ type: "item/remove", id: item.id });
    const result = await track(() => deleteBudgetItemAction({ id: item.id }));
    if (!result.ok) dispatch({ type: "item/add", item });
  }

  async function moveItem(item: BudgetItem, delta: -1 | 1) {
    const ids = (itemsByCategory.get(item.categoryId) ?? []).map((i) => i.id);
    const next = moved(ids, item.id, delta);
    if (!next) return;
    dispatch({ type: "item/order", ids: next });
    const result = await track(() =>
      reorderBudgetItemsAction({ budgetId: budget.id, categoryId: item.categoryId, ids: next }),
    );
    if (!result.ok) dispatch({ type: "item/order", ids });
  }

  // --- Categorías -----------------------------------------------------------

  async function addCategory() {
    const result = await track(() => addCategoryAction({ name: "Nueva categoría" }));
    if (result.ok) {
      dispatch({ type: "category/add", category: result.data });
      setOpen((prev) => new Set(prev).add(result.data.id));
      setFocusId(result.data.id);
    }
  }

  async function removeCategory(category: Category) {
    if (
      !window.confirm(
        `¿Eliminar la categoría "${category.name}"? Se quitará de la plantilla y de todos tus meses abiertos (con sus partidas). Los meses cerrados no cambian.`,
      )
    ) {
      return;
    }
    flushAll();
    const items = itemsByCategory.get(category.id) ?? [];
    dispatch({ type: "category/remove", id: category.id });
    const result = await track(() => deleteCategoryAction({ id: category.id }));
    if (!result.ok) dispatch({ type: "category/restore", category, items });
  }

  async function moveCategory(category: Category, delta: -1 | 1) {
    const ids = liveCategories.map((c) => c.id);
    const next = moved(ids, category.id, delta);
    if (!next) return;
    dispatch({ type: "category/order", ids: next });
    const result = await track(() => reorderCategoriesAction({ ids: next }));
    if (!result.ok) dispatch({ type: "category/order", ids });
  }

  const allOpen = visibleCategories.length > 0 && visibleCategories.every((c) => open.has(c.id));

  return (
    <div className="grid gap-6">
      {/* Barra de estado */}
      <div className="bg-background/95 supports-backdrop-filter:bg-background/80 sticky top-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 backdrop-blur">
        <SaveIndicator />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleStatus}
          disabled={statusPending}
          aria-disabled={statusPending}
        >
          {readOnly ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}
          {readOnly ? "Reabrir mes" : "Cerrar mes"}
        </Button>
      </div>

      {readOnly ? (
        <p className="bg-muted flex items-center gap-2 rounded-lg px-3 py-2 text-sm" role="note">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          Este mes está cerrado: solo lectura. Reábrelo si necesitas corregir algo.
        </p>
      ) : null}

      <SummaryCard summary={summary} money={money} />

      {/* Ingresos */}
      <section aria-labelledby="ingresos-titulo" className="grid gap-3">
        <h2 id="ingresos-titulo" className="text-lg font-semibold">
          Ingresos
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          {(["planned", "actual"] as const).map((kind) => (
            <IncomeBlock
              key={kind}
              kind={kind}
              items={state.incomeItems.filter((i) => i.kind === kind).sort(bySortOrder)}
              total={kind === "planned" ? summary.income.planned : summary.income.actual}
              readOnly={readOnly}
              focusId={focusId}
              money={money}
              onPatch={(id, patch) => dispatch({ type: "income/patch", id, patch })}
              onAdd={() => addIncome(kind)}
              onRemove={removeIncome}
              onMove={moveIncome}
            />
          ))}
        </div>
      </section>

      {/* Gastos */}
      <section aria-labelledby="gastos-titulo" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="gastos-titulo" className="text-lg font-semibold">
            Gastos
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setOpen(allOpen ? new Set() : new Set(visibleCategories.map((c) => c.id)))
            }
            aria-expanded={allOpen}
          >
            {allOpen ? (
              <ChevronsDownUp aria-hidden="true" />
            ) : (
              <ChevronsUpDown aria-hidden="true" />
            )}
            {allOpen ? "Contraer todo" : "Expandir todo"}
          </Button>
        </div>

        <ul className="grid gap-3">
          {visibleCategories.map((category) => {
            const liveIndex = liveCategories.findIndex((c) => c.id === category.id);
            return (
              <li key={category.id}>
                <CategoryCard
                  category={category}
                  items={itemsByCategory.get(category.id) ?? []}
                  summary={summaryById.get(category.id)}
                  isOpen={open.has(category.id)}
                  readOnly={readOnly || category.deletedAt !== null}
                  canMoveUp={liveIndex > 0}
                  canMoveDown={liveIndex >= 0 && liveIndex < liveCategories.length - 1}
                  focusId={focusId}
                  money={money}
                  onToggle={(isOpen) =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (isOpen) next.add(category.id);
                      else next.delete(category.id);
                      return next;
                    })
                  }
                  onRename={(name) =>
                    dispatch({ type: "category/patch", id: category.id, patch: { name } })
                  }
                  onRemove={() => removeCategory(category)}
                  onMove={(delta) => moveCategory(category, delta)}
                  onAddItem={() => addItem(category)}
                  onPatchItem={(id, patch) => dispatch({ type: "item/patch", id, patch })}
                  onRemoveItem={removeItem}
                  onMoveItem={moveItem}
                />
              </li>
            );
          })}
        </ul>

        {!readOnly ? (
          <Button
            type="button"
            variant="outline"
            onClick={addCategory}
            className="justify-self-start"
          >
            <Plus aria-hidden="true" />
            Agregar categoría
          </Button>
        ) : null}
      </section>

      <NotesField budgetId={detail.budget.id} initial={detail.budget.notes} readOnly={readOnly} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Resumen (fórmulas del Excel, calculadas en vivo)
// ---------------------------------------------------------------------------

function SummaryCard({
  summary,
  money,
}: {
  summary: ReturnType<typeof calculateBudget>;
  money: (c: Cents) => string;
}) {
  const rows = [
    { label: "Ingresos", planned: summary.income.planned, actual: summary.income.actual },
    { label: "Gastos totales", planned: summary.costs.planned, actual: summary.costs.actual },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Resumen del mes</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Totales previstos y reales del mes</caption>
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th scope="col" className="py-1 text-left font-normal">
                Concepto
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Previsto
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Real
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t">
                <th scope="row" className="py-2 text-left font-medium">
                  {row.label}
                </th>
                <td className="py-2 text-right">{money(row.planned)}</td>
                <td className="py-2 text-right">{money(row.actual)}</td>
              </tr>
            ))}
            <tr className="border-t">
              <th scope="row" className="py-2 text-left font-semibold">
                Saldo
              </th>
              <td
                className={cn("py-2 text-right font-semibold", signClass(summary.balance.planned))}
              >
                {money(summary.balance.planned)}
              </td>
              <td
                className={cn("py-2 text-right font-semibold", signClass(summary.balance.actual))}
              >
                {money(summary.balance.actual)}
              </td>
            </tr>
          </tbody>
        </table>
        <dl className="mt-3 grid gap-2 border-t pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground text-xs">Diferencia de saldo (real − previsto)</dt>
            <dd className={cn("font-semibold tabular-nums", signClass(summary.balance.difference))}>
              {formatSignedMoney(summary.balance.difference)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">
              Diferencia de gastos (previsto − real)
            </dt>
            <dd className={cn("font-semibold tabular-nums", signClass(summary.costs.difference))}>
              {formatSignedMoney(summary.costs.difference)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Pagué a mi yo futuro (ahorro real)</dt>
            <dd className="font-semibold tabular-nums">{money(summary.futureSelf.actual)}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Bloque de ingresos (previstos o reales)
// ---------------------------------------------------------------------------

function RowActions({
  label,
  readOnly,
  canUp,
  canDown,
  onUp,
  onDown,
  onRemove,
}: {
  label: string;
  readOnly: boolean;
  canUp: boolean;
  canDown: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
}) {
  if (readOnly) return null;
  return (
    <div className="flex items-center justify-end gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onUp}
        disabled={!canUp}
        aria-label={`Subir ${label}`}
      >
        <ArrowUp aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onDown}
        disabled={!canDown}
        aria-label={`Bajar ${label}`}
      >
        <ArrowDown aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onRemove}
        aria-label={`Eliminar ${label}`}
        className="hover:text-destructive"
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

function IncomeBlock({
  kind,
  items,
  total,
  readOnly,
  focusId,
  money,
  onPatch,
  onAdd,
  onRemove,
  onMove,
}: {
  kind: IncomeKind;
  items: IncomeItem[];
  total: Cents;
  readOnly: boolean;
  focusId: string | null;
  money: (c: Cents) => string;
  onPatch: (id: string, patch: Partial<IncomeItem>) => void;
  onAdd: () => void;
  onRemove: (item: IncomeItem) => void;
  onMove: (item: IncomeItem, delta: -1 | 1) => void;
}) {
  const title = kind === "planned" ? "Ingresos mensuales previstos" : "Ingreso mensual real";
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h3>{title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        <ul className="grid gap-2">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="grid grid-cols-[minmax(0,1fr)_8.5rem] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_8.5rem_auto]"
            >
              <NameInput
                fieldKey={`income:${item.id}:name`}
                label={`Nombre de la línea de ingreso ${index + 1}`}
                value={item.name}
                disabled={readOnly}
                autoFocus={focusId === item.id}
                onValueChange={(name) => onPatch(item.id, { name })}
                save={(value) => updateIncomeItemAction({ id: item.id, field: "name", value })}
              />
              <AmountInput
                fieldKey={`income:${item.id}:amount`}
                label={`Monto de ${item.name}`}
                value={item.amount}
                disabled={readOnly}
                showLabelOnMobile={false}
                onValueChange={(amount) => onPatch(item.id, { amount })}
                save={(value) => updateIncomeItemAction({ id: item.id, field: "amount", value })}
              />
              <div className="col-span-2 sm:col-span-1">
                <RowActions
                  label={item.name}
                  readOnly={readOnly}
                  canUp={index > 0}
                  canDown={index < items.length - 1}
                  onUp={() => onMove(item, -1)}
                  onDown={() => onMove(item, 1)}
                  onRemove={() => onRemove(item)}
                />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t pt-2">
          {!readOnly ? (
            <Button type="button" variant="ghost" size="sm" onClick={onAdd}>
              <Plus aria-hidden="true" />
              Agregar línea
            </Button>
          ) : (
            <span />
          )}
          <p className="text-sm font-semibold tabular-nums">
            <span className="text-muted-foreground mr-2 font-normal">Total</span>
            {money(total)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Categoría de gastos (plegable)
// ---------------------------------------------------------------------------

const ITEM_GRID =
  "grid grid-cols-2 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_8rem_7rem_6.5rem]";

function CategoryCard({
  category,
  items,
  summary,
  isOpen,
  readOnly,
  canMoveUp,
  canMoveDown,
  focusId,
  money,
  onToggle,
  onRename,
  onRemove,
  onMove,
  onAddItem,
  onPatchItem,
  onRemoveItem,
  onMoveItem,
}: {
  category: Category;
  items: BudgetItem[];
  summary: CategorySummary | undefined;
  isOpen: boolean;
  readOnly: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  focusId: string | null;
  money: (c: Cents) => string;
  onToggle: (open: boolean) => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
  onAddItem: () => void;
  onPatchItem: (id: string, patch: Partial<BudgetItem>) => void;
  onRemoveItem: (item: BudgetItem) => void;
  onMoveItem: (item: BudgetItem, delta: -1 | 1) => void;
}) {
  const headingId = useId();
  const planned = summary?.planned ?? 0;
  const actual = summary?.actual ?? 0;
  const difference = summary?.difference ?? 0;
  const over = actual > planned;

  return (
    <details
      open={isOpen}
      onToggle={(event) => {
        const nowOpen = event.currentTarget.open;
        if (nowOpen !== isOpen) onToggle(nowOpen);
      }}
      className={cn(
        "bg-card ring-foreground/10 group rounded-xl ring-1",
        over && "ring-negative/40",
      )}
    >
      <summary className="focus-visible:ring-ring/50 flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-4 py-3 outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden">
        <span id={headingId} className="flex min-w-0 flex-1 items-center gap-2 font-medium">
          <ChevronsUpDown
            className="text-muted-foreground size-4 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
          <span className="truncate">{category.name}</span>
          {category.isSavings ? (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-xs font-normal">
              Yo futuro
            </span>
          ) : null}
          {category.deletedAt ? (
            <span className="text-muted-foreground text-xs font-normal">(eliminada)</span>
          ) : null}
        </span>
        <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs tabular-nums sm:text-sm">
          <span>
            Previsto <span className="text-foreground">{money(planned)}</span>
          </span>
          <span>
            Real <span className="text-foreground">{money(actual)}</span>
          </span>
          <span className={signClass(difference)}>{formatSignedMoney(difference)}</span>
          {over ? (
            <span className="text-negative inline-flex items-center gap-1">
              <TriangleAlert className="size-3.5" aria-hidden="true" />
              Sobregasto
            </span>
          ) : null}
        </span>
      </summary>

      <div className="grid gap-3 border-t px-4 py-3">
        {!readOnly ? (
          <div className="flex flex-wrap items-end gap-2">
            <NameInput
              fieldKey={`category:${category.id}:name`}
              label={`Nombre de la categoría ${category.name}`}
              value={category.name}
              autoFocus={focusId === category.id}
              className="max-w-xs flex-1"
              onValueChange={onRename}
              save={(name) => renameCategoryAction({ id: category.id, name })}
            />
            <RowActions
              label={`la categoría ${category.name}`}
              readOnly={false}
              canUp={canMoveUp}
              canDown={canMoveDown}
              onUp={() => onMove(-1)}
              onDown={() => onMove(1)}
              onRemove={onRemove}
            />
            <p className="text-muted-foreground w-full text-xs">
              El nombre y el orden de la categoría se aplican a todos tus meses.
            </p>
          </div>
        ) : null}

        <div
          className={cn(ITEM_GRID, "text-muted-foreground hidden text-xs sm:grid")}
          aria-hidden="true"
        >
          <span>Partida</span>
          <span className="text-right">Previsto</span>
          <span className="text-right">Real</span>
          <span className="text-right">Diferencia</span>
          <span />
        </div>

        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Esta categoría no tiene partidas este mes.
          </p>
        ) : (
          <ul className="grid gap-2" aria-labelledby={headingId}>
            {items.map((item, index) => {
              const diff = itemDifference(item);
              const overItem = (item.actual ?? 0) > (item.planned ?? 0);
              return (
                <li
                  key={item.id}
                  className={cn(
                    ITEM_GRID,
                    "-mx-2 rounded-lg px-2 py-1.5",
                    overItem && "bg-negative/10",
                  )}
                >
                  <NameInput
                    fieldKey={`item:${item.id}:name`}
                    label={`Nombre de la partida ${index + 1} de ${category.name}`}
                    value={item.name}
                    disabled={readOnly}
                    autoFocus={focusId === item.id}
                    className="col-span-2 sm:col-span-1"
                    onValueChange={(name) => onPatchItem(item.id, { name })}
                    save={(value) => updateBudgetItemAction({ id: item.id, field: "name", value })}
                  />
                  <AmountInput
                    fieldKey={`item:${item.id}:planned`}
                    label={`Previsto de ${item.name}`}
                    value={item.planned}
                    disabled={readOnly}
                    onValueChange={(planned) => onPatchItem(item.id, { planned })}
                    save={(value) =>
                      updateBudgetItemAction({ id: item.id, field: "planned", value })
                    }
                  />
                  <AmountInput
                    fieldKey={`item:${item.id}:actual`}
                    label={`Real de ${item.name}`}
                    value={item.actual}
                    disabled={readOnly}
                    onValueChange={(actual) => onPatchItem(item.id, { actual })}
                    save={(value) =>
                      updateBudgetItemAction({ id: item.id, field: "actual", value })
                    }
                  />
                  <p
                    className={cn(
                      "flex h-full flex-col justify-center text-right text-sm tabular-nums sm:h-9",
                      signClass(diff),
                    )}
                  >
                    <span className="text-muted-foreground text-xs sm:sr-only">Diferencia</span>
                    <span>
                      {formatSignedMoney(diff)}
                      {overItem ? <span className="sr-only"> (sobregasto)</span> : null}
                    </span>
                  </p>
                  <div className="self-center">
                    <RowActions
                      label={item.name}
                      readOnly={readOnly}
                      canUp={index > 0}
                      canDown={index < items.length - 1}
                      onUp={() => onMoveItem(item, -1)}
                      onDown={() => onMoveItem(item, 1)}
                      onRemove={() => onRemoveItem(item)}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {!readOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onAddItem}
            className="justify-self-start"
          >
            <Plus aria-hidden="true" />
            Agregar partida
          </Button>
        ) : null}
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Notas del mes
// ---------------------------------------------------------------------------

function NotesField({
  budgetId,
  initial,
  readOnly,
}: {
  budgetId: string;
  initial: string | null;
  readOnly: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(initial ?? "");
  const { schedule, flush } = useAutosave<string>("notes", (notes) =>
    updateBudgetNotesAction({ budgetId, notes }),
  );
  return (
    <section className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Notas del mes
      </label>
      <textarea
        id={id}
        value={text}
        maxLength={2000}
        rows={3}
        disabled={readOnly}
        placeholder="Algo que quieras recordar de este mes…"
        className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 w-full rounded-lg border bg-transparent px-2.5 py-2 text-base outline-none focus-visible:ring-3 disabled:opacity-70 sm:text-sm"
        onChange={(event) => {
          setText(event.target.value);
          schedule(event.target.value);
        }}
        onBlur={flush}
      />
    </section>
  );
}
