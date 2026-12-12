import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import type { BudgetDetail, Category } from "@/lib/domain/types";
import { budgetCsv } from "@/lib/excel/csv";
import { parseBudgetGrid } from "@/lib/excel/parse-sheet";
import { readBudgetWorkbook } from "@/lib/excel/read-workbook";
import { budgetWorkbook } from "@/lib/excel/write-workbook";

/**
 * Ida y vuelta: lo que exporta la app se vuelve a importar sin cambios
 * (misma estructura de plantilla en ambos sentidos).
 */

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

function sampleDetail(): BudgetDetail {
  const budgetId = "b1";
  const categories = [
    cat("c1", "Alojamiento", 0),
    cat("c2", "Comida", 1),
    cat("c3", "Ahorros o inversiones", 2, { isSavings: true, group: "saving" }),
    cat("c4", "Vacía", 3),
  ];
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
    categories,
    incomeItems: [
      { id: "p1", budgetId, kind: "planned", name: "Ingreso 1", amount: 105965, sortOrder: 0 },
      {
        id: "p2",
        budgetId,
        kind: "planned",
        name: "Ingresos adicionales",
        amount: 8000,
        sortOrder: 1,
      },
      { id: "a1", budgetId, kind: "actual", name: "Ingreso 1", amount: 105965, sortOrder: 0 },
      {
        id: "a2",
        budgetId,
        kind: "actual",
        name: "Ingresos adicionales",
        amount: null,
        sortOrder: 1,
      },
      { id: "a3", budgetId, kind: "actual", name: "Bono", amount: 2500, sortOrder: 2 },
    ],
    items: [
      item("c1", "Hipoteca o alquiler", 30000, 30000),
      item("c1", "Electricidad", 2500, 2731),
      item("c2", "Alimentos", 5000, 6357),
      item("c2", "Restaurantes o salidas", 8000, 4000),
      item("c2", '=HYPERLINK("http://x")', null, 100),
      item("c3", "Claude", 2000, 2000),
      item("c3", "Cuenta de jubilación", -150, null),
    ],
  };
}

function expectedImport(detail: BudgetDetail) {
  return {
    income: {
      planned: detail.incomeItems
        .filter((i) => i.kind === "planned")
        .map((i) => ({ name: i.name, amount: i.amount })),
      actual: detail.incomeItems
        .filter((i) => i.kind === "actual")
        .map((i) => ({ name: i.name, amount: i.amount })),
    },
    categories: detail.categories.map((c) => ({
      name: c.name,
      items: detail.items
        .filter((i) => i.categoryId === c.id)
        .map((i) => ({ name: i.name, planned: i.planned, actual: i.actual })),
    })),
  };
}

describe("exportar → importar (.xlsx)", () => {
  it("devuelve exactamente los mismos ingresos, categorías y partidas", async () => {
    const detail = sampleDetail();
    const file = budgetWorkbook([detail]);
    const result = await readBudgetWorkbook(file, { year: 2026, month: 12 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheets).toHaveLength(1);
    const [sheet] = result.sheets;
    expect(sheet.sheetName).toBe("Diciembre 2025");
    expect(sheet.period).toEqual({ year: 2025, month: 12 });
    expect(sheet.recognized).toBe(true);
    expect(sheet.errors).toEqual([]);
    expect(sheet.warnings).toEqual([]);
    expect(sheet.data).toEqual(expectedImport(detail));
  });

  it("escribe los nombres como texto (nunca como fórmula) y las fórmulas propias con su valor", () => {
    const file = budgetWorkbook([sampleDetail()]);
    const wb = XLSX.read(new Uint8Array(file), { type: "array", cellFormula: true });
    const ws = wb.Sheets["Diciembre 2025"];
    const cells = Object.entries(ws).filter(([k]) => !k.startsWith("!"));
    const injected = cells.find(([, c]) => typeof c.v === "string" && c.v.startsWith("=HYPER"));
    expect(injected?.[1].t).toBe("s");
    expect(injected?.[1].f).toBeUndefined();
    // Toda fórmula es de la app: solo referencias, SUM, + y -.
    for (const [, c] of cells) {
      if (c.f) expect(c.f).toMatch(/^[A-Z0-9:+\-()]+$|^SUM\([A-Z]+\d+:[A-Z]+\d+\)$/);
    }
  });

  it("una hoja por mes, en orden", async () => {
    const a = sampleDetail();
    const b = sampleDetail();
    b.budget = { ...b.budget, id: "b2", year: 2026, month: 1 };
    const result = await readBudgetWorkbook(budgetWorkbook([a, b]), { year: 2026, month: 12 });
    expect(result.ok && result.sheets.map((s) => s.period)).toEqual([
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
    ]);
  });
});

describe("exportar CSV", () => {
  it("neutraliza fórmulas y conserva la estructura legible por el analizador", () => {
    const detail = sampleDetail();
    const csv = budgetCsv(detail);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    // El CSV re-leído como matriz se analiza igual (salvo el nombre neutralizado).
    const grid = XLSX.read(csv.slice(1), { type: "string", raw: true }).Sheets.Sheet1;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(grid, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    });
    const parsed = parseBudgetGrid(
      rows.map((r) => r.map((c) => (typeof c === "string" || typeof c === "number" ? c : null))),
    );
    const expected = expectedImport(detail);
    expected.categories[1].items[2].name = `'=HYPERLINK("http://x")`;
    expect(parsed.data).toEqual(expected);
  });
});
