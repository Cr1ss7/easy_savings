import { budgetInputFromDetail, calculateBudget } from "@/lib/budget/calculations";
import { formatPeriod } from "@/lib/budget/periods";
import type { BudgetDetail, Cents } from "@/lib/domain/types";
import { LABELS } from "@/lib/excel/layout";

/**
 * Convierte un mes en una matriz de celdas con la estructura de la plantilla.
 * Módulo PURO (sin librería de Excel): lo usan la exportación .xlsx y la .csv.
 *
 * Distribución (igual que la plantilla original):
 *
 *   B: Ingresos mensuales previstos   G: Ingreso mensual real
 *   B: Saldo previsto / real / dif.   G: Costo total previsto / real / dif.
 *   Tablas de categorías en dos columnas: B–E (primera mitad) y G–J (resto),
 *   cada una "<Categoría> | Costo previsto | Costo real | Diferencia" + Subtotal.
 *
 * Las celdas calculadas llevan la FÓRMULA de Excel y su valor ya calculado
 * (para que se vea bien aunque el programa no recalcule al abrir).
 */

export type CellKind = "title" | "header" | "label" | "money";

export interface OutCell {
  /** Texto o importe en centavos (los importes se escriben en dólares). */
  value: string | Cents | null;
  kind: CellKind;
  /** Fórmula de Excel sin "=" (solo celdas calculadas, construidas por la app). */
  formula?: string;
}

export interface OutSheet {
  /** Celdas por posición: fila y columna desde 0. */
  cells: Map<string, OutCell>;
  rows: number;
  cols: number;
}

const LEFT = 1; // columna B
const RIGHT = 6; // columna G

export function colLetter(col: number): string {
  let out = "";
  let n = col;
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

const ref = (row: number, col: number) => `${colLetter(col)}${row + 1}`;
const key = (row: number, col: number) => `${row}:${col}`;

class SheetWriter {
  readonly cells = new Map<string, OutCell>();
  rows = 0;
  cols = 0;

  set(row: number, col: number, cell: OutCell) {
    this.cells.set(key(row, col), cell);
    this.rows = Math.max(this.rows, row + 1);
    this.cols = Math.max(this.cols, col + 1);
  }

  text(row: number, col: number, value: string, kind: CellKind = "label") {
    this.set(row, col, { value, kind });
  }

  money(row: number, col: number, value: Cents | null, formula?: string) {
    this.set(row, col, { value, kind: "money", formula });
  }
}

const sumOrNull = (values: (Cents | null)[]): Cents =>
  values.reduce<Cents>((s, v) => s + (v ?? 0), 0);

/**
 * @returns la hoja y las celdas de los totales (para pruebas).
 */
export function buildBudgetSheet(detail: BudgetDetail): OutSheet {
  const w = new SheetWriter();
  const summary = calculateBudget(budgetInputFromDetail(detail));

  w.text(0, LEFT, `${LABELS.title} · ${formatPeriod(detail.budget)}`, "title");

  // --- Ingresos (lado a lado) --------------------------------------------
  const plannedLines = detail.incomeItems
    .filter((i) => i.kind === "planned")
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const actualLines = detail.incomeItems
    .filter((i) => i.kind === "actual")
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const incomeHeader = 2;
  w.text(incomeHeader, LEFT, LABELS.plannedIncome, "header");
  w.text(incomeHeader, LEFT + 1, LABELS.amount, "header");
  w.text(incomeHeader, RIGHT, LABELS.actualIncome, "header");
  w.text(incomeHeader, RIGHT + 1, LABELS.amount, "header");

  const firstLine = incomeHeader + 1;
  plannedLines.forEach((line, i) => {
    w.text(firstLine + i, LEFT, line.name);
    w.money(firstLine + i, LEFT + 1, line.amount);
  });
  actualLines.forEach((line, i) => {
    w.text(firstLine + i, RIGHT, line.name);
    w.money(firstLine + i, RIGHT + 1, line.amount);
  });
  const lineCount = Math.max(plannedLines.length, actualLines.length, 1);
  const incomeTotalRow = firstLine + lineCount;
  const sumRange = (col: number, from: number, to: number) =>
    to >= from ? `SUM(${ref(from, col)}:${ref(to, col)})` : "0";

  w.text(incomeTotalRow, LEFT, LABELS.incomeTotal, "header");
  w.money(
    incomeTotalRow,
    LEFT + 1,
    summary.income.planned,
    sumRange(LEFT + 1, firstLine, firstLine + plannedLines.length - 1),
  );
  w.text(incomeTotalRow, RIGHT, LABELS.incomeTotal, "header");
  w.money(
    incomeTotalRow,
    RIGHT + 1,
    summary.income.actual,
    sumRange(RIGHT + 1, firstLine, firstLine + actualLines.length - 1),
  );

  // --- Categorías (dos columnas) ------------------------------------------
  // Se exportan las categorías con partidas en este mes, en su orden.
  const itemsByCategory = new Map<string, typeof detail.items>();
  for (const item of detail.items) {
    const list = itemsByCategory.get(item.categoryId) ?? [];
    list.push(item);
    itemsByCategory.set(item.categoryId, list);
  }
  const categories = [...detail.categories]
    .filter((c) => itemsByCategory.has(c.id) || c.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const summaryRow = incomeTotalRow + 2; // fila en blanco antes del resumen
  const tablesStart = summaryRow + 4; // 3 filas de resumen + 1 en blanco
  const half = Math.ceil(categories.length / 2);
  const columns = [categories.slice(0, half), categories.slice(half)];
  const subtotalRefs: { planned: string; actual: string; diff: string }[] = [];

  columns.forEach((list, side) => {
    const nameCol = side === 0 ? LEFT : RIGHT;
    const [pCol, aCol, dCol] = [nameCol + 1, nameCol + 2, nameCol + 3];
    let row = tablesStart;
    for (const category of list) {
      const items = (itemsByCategory.get(category.id) ?? []).sort(
        (a, b) => a.sortOrder - b.sortOrder,
      );
      w.text(row, nameCol, category.name, "header");
      w.text(row, pCol, LABELS.planned, "header");
      w.text(row, aCol, LABELS.actual, "header");
      w.text(row, dCol, LABELS.difference, "header");
      const first = row + 1;
      items.forEach((item, i) => {
        const r = first + i;
        w.text(r, nameCol, item.name);
        w.money(r, pCol, item.planned);
        w.money(r, aCol, item.actual);
        w.money(
          r,
          dCol,
          (item.planned ?? 0) - (item.actual ?? 0),
          `${ref(r, pCol)}-${ref(r, aCol)}`,
        );
      });
      const subtotal = first + items.length;
      const last = subtotal - 1;
      const planned = sumOrNull(items.map((i) => i.planned));
      const actual = sumOrNull(items.map((i) => i.actual));
      w.text(subtotal, nameCol, LABELS.subtotal, "header");
      w.money(subtotal, pCol, planned, sumRange(pCol, first, last));
      w.money(subtotal, aCol, actual, sumRange(aCol, first, last));
      w.money(subtotal, dCol, planned - actual, sumRange(dCol, first, last));
      subtotalRefs.push({
        planned: ref(subtotal, pCol),
        actual: ref(subtotal, aCol),
        diff: ref(subtotal, dCol),
      });
      row = subtotal + 2; // una fila en blanco entre tablas
    }
  });

  // --- Resumen (saldos y totales) -----------------------------------------
  const plus = (refs: string[]) => (refs.length > 0 ? refs.join("+") : "0");
  const plannedIncomeRef = ref(incomeTotalRow, LEFT + 1);
  const actualIncomeRef = ref(incomeTotalRow, RIGHT + 1);
  const plannedCostRef = ref(summaryRow, RIGHT + 1);
  const actualCostRef = ref(summaryRow + 1, RIGHT + 1);

  w.text(summaryRow, RIGHT, LABELS.plannedCostTotal, "header");
  w.money(summaryRow, RIGHT + 1, summary.costs.planned, plus(subtotalRefs.map((s) => s.planned)));
  w.text(summaryRow + 1, RIGHT, LABELS.actualCostTotal, "header");
  w.money(summaryRow + 1, RIGHT + 1, summary.costs.actual, plus(subtotalRefs.map((s) => s.actual)));
  w.text(summaryRow + 2, RIGHT, LABELS.costDifferenceTotal, "header");
  w.money(
    summaryRow + 2,
    RIGHT + 1,
    summary.costs.difference,
    plus(subtotalRefs.map((s) => s.diff)),
  );

  w.text(summaryRow, LEFT, LABELS.plannedBalance, "header");
  w.money(summaryRow, LEFT + 1, summary.balance.planned, `${plannedIncomeRef}-${plannedCostRef}`);
  w.text(summaryRow + 1, LEFT, LABELS.actualBalance, "header");
  w.money(summaryRow + 1, LEFT + 1, summary.balance.actual, `${actualIncomeRef}-${actualCostRef}`);
  w.text(summaryRow + 2, LEFT, LABELS.balanceDifference, "header");
  w.money(
    summaryRow + 2,
    LEFT + 1,
    summary.balance.difference,
    `${ref(summaryRow + 1, LEFT + 1)}-${ref(summaryRow, LEFT + 1)}`,
  );

  return { cells: w.cells, rows: w.rows, cols: Math.max(w.cols, RIGHT + 4) };
}

export function cellAt(sheet: OutSheet, row: number, col: number): OutCell | undefined {
  return sheet.cells.get(key(row, col));
}

/** Nombre de hoja para un mes: "Diciembre 2026" (válido en Excel, máx. 31). */
export function sheetNameFor(detail: BudgetDetail): string {
  return formatPeriod(detail.budget).slice(0, 31);
}
