import { describe, expect, it } from "vitest";

import { budgetInputFromDetail, calculateBudget } from "@/lib/budget/calculations";
import type { BudgetDetail, Category } from "@/lib/domain/types";
import {
  buildBudgetSheet,
  cellAt,
  colLetter,
  type OutSheet,
  sheetNameFor,
} from "@/lib/excel/export-layout";
import { LABELS } from "@/lib/excel/layout";
import { parseBudgetGrid } from "@/lib/excel/parse-sheet";
import type { Grid } from "@/lib/excel/types";

// ---------------------------------------------------------------------------
// Datos: los casos del Excel original
// ---------------------------------------------------------------------------

const cat = (id: string, name: string, sortOrder: number, extra: Partial<Category> = {}) => ({
  id,
  name,
  sortOrder,
  group: "need" as const,
  isSavings: false,
  isDefault: true,
  deletedAt: null,
  ...extra,
});

function excelDetail(): BudgetDetail {
  const budgetId = "b1";
  let n = 0;
  const item = (
    categoryId: string,
    name: string,
    planned: number | null,
    actual: number | null,
  ) => ({
    id: `i${++n}`,
    budgetId,
    categoryId,
    name,
    planned,
    actual,
    sortOrder: n,
  });
  const line = (
    id: string,
    kind: "planned" | "actual",
    name: string,
    amount: number | null,
    sortOrder: number,
  ) => ({ id, budgetId, kind, name, amount, sortOrder });
  return {
    budget: {
      id: budgetId,
      year: 2025,
      month: 12,
      status: "open",
      notes: null,
      closedAt: null,
      createdAt: "",
      updatedAt: "",
    },
    categories: [
      // Desordenadas a propósito: se exportan por sortOrder.
      cat("c3", "Ahorros o inversiones", 2, { isSavings: true, group: "saving" }),
      cat("c1", "Alojamiento", 0),
      cat("c2", "Comida", 1),
      cat("c4", "Archivada con partidas", 3, { deletedAt: "2026-01-01T00:00:00Z" }),
      cat("c5", "Archivada sin partidas", 4, { deletedAt: "2026-01-01T00:00:00Z" }),
    ],
    incomeItems: [
      line("p2", "planned", "Ingresos adicionales", 8000, 1),
      line("p1", "planned", "Ingreso 1", 105965, 0),
      line("a1", "actual", "Ingreso 1", 105965, 0),
      line("a2", "actual", "Ingresos adicionales", null, 1),
      line("a3", "actual", "Bono", 2500, 2),
    ],
    items: [
      item("c1", "Hipoteca o alquiler", 30000, 30000),
      item("c2", "Alimentos", 5000, 6357),
      item("c2", "Restaurantes o salidas", 8000, 4000),
      item("c3", "Claude", 2000, 2000),
      item("c4", "Antigua", 1000, null),
    ],
  };
}

// ---------------------------------------------------------------------------
// Utilidades: buscar celdas y evaluar las fórmulas de la app
// ---------------------------------------------------------------------------

function findLabel(sheet: OutSheet, text: string, col?: number): { row: number; col: number }[] {
  const out: { row: number; col: number }[] = [];
  for (const [position, cell] of sheet.cells) {
    if (cell.value !== text || cell.kind === "money") continue;
    const [row, c] = position.split(":").map(Number);
    if (col === undefined || col === c) out.push({ row, col: c });
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col);
}

function one(sheet: OutSheet, text: string, col?: number) {
  const found = findLabel(sheet, text, col);
  expect(found, `"${text}"`).toHaveLength(1);
  return found[0];
}

const ref = (row: number, col: number) => `${colLetter(col)}${row + 1}`;

function decodeRef(text: string): { row: number; col: number } {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(text)!;
  let col = 0;
  for (const letter of letters) col = col * 26 + (letter.charCodeAt(0) - 64);
  return { row: Number(digits) - 1, col: col - 1 };
}

/** Evalúa una fórmula de la app (referencias, SUM de rangos, + y -) con los valores cacheados. */
function evaluate(sheet: OutSheet, formula: string): number {
  const valueAt = (text: string) => {
    const { row, col } = decodeRef(text);
    const cell = cellAt(sheet, row, col);
    if (cell && cell.kind !== "money") throw new Error(`${text} no es una celda de dinero`);
    return typeof cell?.value === "number" ? cell.value : 0;
  };
  const token = /SUM\(([A-Z]+\d+):([A-Z]+\d+)\)|([A-Z]+\d+)|(\d+)|([+-])/gy;
  let total = 0;
  let sign = 1;
  let consumed = 0;
  for (const match of formula.matchAll(token)) {
    consumed += match[0].length;
    const [, from, to, single, literal, op] = match;
    if (op) {
      sign = op === "-" ? -1 : 1;
      continue;
    }
    let term = 0;
    if (from && to) {
      const a = decodeRef(from);
      const b = decodeRef(to);
      expect(a.col, `rango de una sola columna: ${formula}`).toBe(b.col);
      for (let row = a.row; row <= b.row; row++) term += valueAt(ref(row, a.col));
    } else if (single) {
      term = valueAt(single);
    } else {
      term = Number(literal);
    }
    total += sign * term;
    sign = 1;
  }
  expect(consumed, `fórmula no reconocida: ${formula}`).toBe(formula.length);
  return total;
}

function formulaAt(sheet: OutSheet, row: number, col: number): string | undefined {
  return cellAt(sheet, row, col)?.formula;
}

function toGrid(sheet: OutSheet): Grid {
  const grid: Grid = Array.from({ length: sheet.rows }, () => Array(sheet.cols).fill(null));
  for (const [position, cell] of sheet.cells) {
    const [row, col] = position.split(":").map(Number);
    grid[row][col] =
      cell.kind === "money"
        ? typeof cell.value === "number"
          ? cell.value / 100
          : null
        : (cell.value as string);
  }
  return grid;
}

// ---------------------------------------------------------------------------
// Pruebas
// ---------------------------------------------------------------------------

describe("colLetter", () => {
  it.each([
    [0, "A"],
    [1, "B"],
    [25, "Z"],
    [26, "AA"],
    [27, "AB"],
    [51, "AZ"],
    [52, "BA"],
    [701, "ZZ"],
    [702, "AAA"],
    [16383, "XFD"],
  ])("%i → %s", (col, letters) => {
    expect(colLetter(col)).toBe(letters);
    expect(decodeRef(`${letters}1`).col).toBe(col);
  });
});

describe("sheetNameFor", () => {
  it("usa el nombre del mes y el año", () => {
    expect(sheetNameFor(excelDetail())).toBe("Diciembre 2025");
  });
});

describe("buildBudgetSheet", () => {
  const detail = excelDetail();
  const sheet = buildBudgetSheet(detail);
  const summary = calculateBudget(budgetInputFromDetail(detail));

  it("escribe el título con el mes", () => {
    expect(cellAt(sheet, 0, 1)).toEqual({
      value: `${LABELS.title} · Diciembre 2025`,
      kind: "title",
    });
  });

  it("ingresos lado a lado, en su orden, con total SUM", () => {
    const planned = one(sheet, LABELS.plannedIncome);
    const actual = one(sheet, LABELS.actualIncome);
    expect(planned).toEqual({ row: 2, col: 1 });
    expect(actual).toEqual({ row: 2, col: 6 });
    expect(cellAt(sheet, 3, 1)?.value).toBe("Ingreso 1");
    expect(cellAt(sheet, 4, 1)?.value).toBe("Ingresos adicionales");
    expect(cellAt(sheet, 3, 6)?.value).toBe("Ingreso 1");
    expect(cellAt(sheet, 5, 6)?.value).toBe("Bono");

    const [plannedTotal, actualTotal] = findLabel(sheet, LABELS.incomeTotal);
    expect(plannedTotal).toEqual({ row: 6, col: 1 });
    expect(actualTotal).toEqual({ row: 6, col: 6 });
    // Previsto: 2 líneas (C4:C5); real: 3 líneas (H4:H6).
    expect(formulaAt(sheet, 6, 2)).toBe("SUM(C4:C5)");
    expect(formulaAt(sheet, 6, 7)).toBe("SUM(H4:H6)");
    // 1,059.65 + 80 = 1,139.65
    expect(cellAt(sheet, 6, 2)?.value).toBe(113965);
    expect(cellAt(sheet, 6, 2)?.value).toBe(summary.income.planned);
    expect(cellAt(sheet, 6, 7)?.value).toBe(summary.income.actual);
    expect(summary.income.actual).toBe(108465);
  });

  it("diferencia por partida = C − D, con el valor de calculateBudget", () => {
    const alimentos = one(sheet, "Alimentos");
    const restaurantes = one(sheet, "Restaurantes o salidas");
    const r1 = alimentos.row + 1;
    const r2 = restaurantes.row + 1;
    expect(alimentos.col).toBe(1);
    expect(formulaAt(sheet, alimentos.row, 4)).toBe(`C${r1}-D${r1}`);
    expect(cellAt(sheet, alimentos.row, 4)?.value).toBe(-1357);
    expect(formulaAt(sheet, restaurantes.row, 4)).toBe(`C${r2}-D${r2}`);
    expect(cellAt(sheet, restaurantes.row, 4)?.value).toBe(4000);

    const claude = one(sheet, "Claude");
    expect(claude.col).toBe(6);
    expect(formulaAt(sheet, claude.row, 9)).toBe(`H${claude.row + 1}-I${claude.row + 1}`);
  });

  it("subtotales con SUM del rango de partidas de cada categoría", () => {
    const comida = one(sheet, "Comida");
    expect(cellAt(sheet, comida.row, 2)?.value).toBe(LABELS.planned);
    expect(cellAt(sheet, comida.row, 3)?.value).toBe(LABELS.actual);
    expect(cellAt(sheet, comida.row, 4)?.value).toBe(LABELS.difference);
    const subtotal = comida.row + 3; // 2 partidas
    expect(cellAt(sheet, subtotal, 1)?.value).toBe(LABELS.subtotal);
    const [first, last] = [comida.row + 2, comida.row + 3]; // filas de Excel (base 1)
    expect(formulaAt(sheet, subtotal, 2)).toBe(`SUM(C${first}:C${last})`);
    expect(formulaAt(sheet, subtotal, 3)).toBe(`SUM(D${first}:D${last})`);
    expect(formulaAt(sheet, subtotal, 4)).toBe(`SUM(E${first}:E${last})`);
    const calc = summary.categories.find((c) => c.name === "Comida")!;
    expect(cellAt(sheet, subtotal, 2)?.value).toBe(calc.planned);
    expect(cellAt(sheet, subtotal, 3)?.value).toBe(calc.actual);
    expect(cellAt(sheet, subtotal, 4)?.value).toBe(calc.difference);
    expect(calc.difference).toBe(2643); // −13.57 + 40.00
  });

  it("resumen: costo total, saldo previsto = ingresos − costos, diferencia = real − previsto", () => {
    const plannedCost = one(sheet, LABELS.plannedCostTotal);
    const actualCost = one(sheet, LABELS.actualCostTotal);
    const plannedBalance = one(sheet, LABELS.plannedBalance);
    const actualBalance = one(sheet, LABELS.actualBalance);
    const balanceDiff = one(sheet, LABELS.balanceDifference);
    const costDiff = one(sheet, LABELS.costDifferenceTotal);
    expect(plannedCost.col).toBe(6);
    expect(plannedBalance.col).toBe(1);

    const subtotals = findLabel(sheet, LABELS.subtotal);
    expect(subtotals).toHaveLength(4);
    const refs = (col: (c: number) => number) =>
      subtotals
        .sort((a, b) => a.col - b.col || a.row - b.row)
        .map((s) => ref(s.row, col(s.col)))
        .join("+");
    expect(formulaAt(sheet, plannedCost.row, 7)).toBe(refs((c) => c + 1));
    expect(formulaAt(sheet, actualCost.row, 7)).toBe(refs((c) => c + 2));
    expect(formulaAt(sheet, costDiff.row, 7)).toBe(refs((c) => c + 3));

    const incomePlanned = ref(6, 2);
    const incomeActual = ref(6, 7);
    expect(formulaAt(sheet, plannedBalance.row, 2)).toBe(
      `${incomePlanned}-${ref(plannedCost.row, 7)}`,
    );
    expect(formulaAt(sheet, actualBalance.row, 2)).toBe(
      `${incomeActual}-${ref(actualCost.row, 7)}`,
    );
    expect(formulaAt(sheet, balanceDiff.row, 2)).toBe(
      `${ref(actualBalance.row, 2)}-${ref(plannedBalance.row, 2)}`,
    );

    expect(cellAt(sheet, plannedCost.row, 7)?.value).toBe(summary.costs.planned);
    expect(cellAt(sheet, actualCost.row, 7)?.value).toBe(summary.costs.actual);
    expect(cellAt(sheet, costDiff.row, 7)?.value).toBe(summary.costs.difference);
    expect(cellAt(sheet, plannedBalance.row, 2)?.value).toBe(summary.balance.planned);
    expect(cellAt(sheet, actualBalance.row, 2)?.value).toBe(summary.balance.actual);
    expect(cellAt(sheet, balanceDiff.row, 2)?.value).toBe(summary.balance.difference);
    expect(summary.balance.planned).toBe(113965 - 46000);
  });

  it("toda fórmula da exactamente su valor cacheado (referencias correctas)", () => {
    let formulas = 0;
    for (const [position, cell] of sheet.cells) {
      if (!cell.formula) continue;
      formulas += 1;
      expect(cell.kind).toBe("money");
      expect(evaluate(sheet, cell.formula), `${position}: ${cell.formula}`).toBe(cell.value);
    }
    // 2 totales de ingreso + 5 diferencias + 4×3 subtotales + 6 de resumen.
    expect(formulas).toBe(25);
  });

  it("categorías archivadas: solo si el mes tiene partidas en ellas", () => {
    expect(findLabel(sheet, "Archivada con partidas")).toHaveLength(1);
    expect(findLabel(sheet, "Archivada sin partidas")).toHaveLength(0);
    // Orden: primera mitad en B, el resto en G, por sortOrder.
    expect(one(sheet, "Alojamiento").col).toBe(1);
    expect(one(sheet, "Comida").col).toBe(1);
    expect(one(sheet, "Ahorros o inversiones").col).toBe(6);
    expect(one(sheet, "Archivada con partidas").col).toBe(6);
    expect(one(sheet, "Alojamiento").row).toBeLessThan(one(sheet, "Comida").row);
  });

  it("los nombres del usuario son celdas de texto, nunca fórmulas", () => {
    const d = excelDetail();
    d.items[0].name = "=HYPERLINK(1)";
    const s = buildBudgetSheet(d);
    const cell = cellAt(s, one(s, "=HYPERLINK(1)").row, 1);
    expect(cell).toEqual({ value: "=HYPERLINK(1)", kind: "label" });
  });

  it("lo exportado se vuelve a leer igual con el analizador", () => {
    const parsed = parseBudgetGrid(toGrid(sheet));
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.data.income.planned).toEqual([
      { name: "Ingreso 1", amount: 105965 },
      { name: "Ingresos adicionales", amount: 8000 },
    ]);
    expect(parsed.data.categories.map((c) => c.name)).toEqual([
      "Alojamiento",
      "Comida",
      "Ahorros o inversiones",
      "Archivada con partidas",
    ]);
  });

  it("un mes vacío (sin partidas ni ingresos) produce una hoja válida", () => {
    const empty: BudgetDetail = { ...excelDetail(), incomeItems: [], items: [] };
    const s = buildBudgetSheet(empty);
    // Las archivadas sin partidas no salen; las vivas salen vacías con subtotal 0.
    expect(findLabel(s, "Archivada con partidas")).toHaveLength(0);
    expect(findLabel(s, LABELS.subtotal)).toHaveLength(3);
    const [plannedTotal] = findLabel(s, LABELS.incomeTotal);
    expect(cellAt(s, plannedTotal.row, 2)).toEqual({ value: 0, kind: "money", formula: "0" });
    for (const [position, cell] of s.cells) {
      if (cell.formula) expect(evaluate(s, cell.formula), position).toBe(0);
      if (cell.kind === "money") expect(cell.value, position).toBe(0);
    }
    const parsed = parseBudgetGrid(toGrid(s));
    expect(parsed.recognized).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.data.income).toEqual({ planned: [], actual: [] });
    expect(parsed.data.categories).toEqual([
      { name: "Alojamiento", items: [] },
      { name: "Comida", items: [] },
      { name: "Ahorros o inversiones", items: [] },
    ]);
  });

  it("un mes sin categorías tampoco falla", () => {
    const s = buildBudgetSheet({ ...excelDetail(), categories: [], incomeItems: [], items: [] });
    expect(s.cols).toBeGreaterThanOrEqual(10);
    const plannedCost = one(s, LABELS.plannedCostTotal);
    expect(formulaAt(s, plannedCost.row, 7)).toBe("0");
    for (const [, cell] of s.cells) if (cell.formula) expect(evaluate(s, cell.formula)).toBe(0);
  });
});
