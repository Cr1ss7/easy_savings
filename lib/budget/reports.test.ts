import { describe, expect, it } from "vitest";

import type { BudgetTotals, Cents, CategoryTotal } from "@/lib/domain/types";

import { calculateBudget, type BudgetInput, type CategoryInput } from "./calculations";
import {
  buildHistory,
  categoryComparison,
  donutSlices,
  lastPeriods,
  shortPeriodLabel,
  summaryFromTotals,
} from "./reports";

// ---------------------------------------------------------------------------
// Ayudantes (todo el dinero en centavos enteros)
// ---------------------------------------------------------------------------

function category(
  id: string,
  planned: Cents,
  actual: Cents,
  extra: Partial<CategoryTotal> = {},
): CategoryTotal {
  return { categoryId: id, name: id, sortOrder: 0, isSavings: false, planned, actual, ...extra };
}

function totals(
  year: number,
  month: number,
  plannedIncome: Cents,
  actualIncome: Cents,
  categories: CategoryTotal[],
): BudgetTotals {
  return {
    budget: {
      id: `b-${year}-${month}`,
      year,
      month,
      status: "open",
      notes: null,
      closedAt: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
    plannedIncome,
    actualIncome,
    categories,
  };
}

/** Resumen de un mes con una partida por categoría (para dona y comparación). */
function summaryOf(categories: CategoryInput[]) {
  return calculateBudget({ plannedIncome: [], actualIncome: [], categories });
}

function cat(id: string, planned: Cents | null, actual: Cents | null, isSavings = false) {
  return { id, name: id, isSavings, items: [{ planned, actual }] };
}

// ---------------------------------------------------------------------------
// Periodos y etiquetas
// ---------------------------------------------------------------------------

describe("shortPeriodLabel", () => {
  it("abrevia el mes y usa los dos últimos dígitos del año", () => {
    expect(shortPeriodLabel({ year: 2026, month: 12 })).toBe("Dic 26");
    expect(shortPeriodLabel({ year: 2027, month: 1 })).toBe("Ene 27");
    expect(shortPeriodLabel({ year: 2026, month: 9 })).toBe("Sep 26");
  });
});

describe("lastPeriods", () => {
  it("cruza el cambio de año, del más antiguo al más reciente", () => {
    expect(lastPeriods({ year: 2027, month: 2 }, 4)).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
      { year: 2027, month: 2 },
    ]);
  });

  it("12 meses terminando en diciembre = el año completo", () => {
    const window = lastPeriods({ year: 2026, month: 12 }, 12);
    expect(window).toHaveLength(12);
    expect(window[0]).toEqual({ year: 2026, month: 1 });
    expect(window[11]).toEqual({ year: 2026, month: 12 });
    expect(window.map((p) => p.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("count 0 → lista vacía", () => {
    expect(lastPeriods({ year: 2026, month: 12 }, 0)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Totales agregados = mismas fórmulas que partida por partida
// ---------------------------------------------------------------------------

describe("summaryFromTotals", () => {
  it("da exactamente lo mismo que calculateBudget sobre las partidas detalladas", () => {
    const itemized: BudgetInput = {
      plannedIncome: [105965, 8000, null],
      actualIncome: [100001, null],
      categories: [
        {
          id: "comida",
          name: "Comida",
          isSavings: false,
          items: [
            { planned: 5000, actual: 6357 },
            { planned: 8000, actual: 4000 },
            { planned: null, actual: null },
          ],
        },
        {
          id: "transporte",
          name: "Transporte",
          isSavings: false,
          items: [
            { planned: 2500, actual: null },
            { planned: null, actual: 1999 },
            { planned: 1, actual: 2 },
          ],
        },
        {
          id: "ahorros",
          name: "Ahorros o inversiones",
          isSavings: true,
          items: [
            { planned: 10000, actual: 15000 },
            { planned: 5000, actual: 0 },
          ],
        },
        { id: "legal", name: "Legal", isSavings: false, items: [{ planned: null, actual: null }] },
      ],
    };
    const aggregated = totals(2026, 12, 113965, 100001, [
      category("comida", 13000, 10357, { name: "Comida", sortOrder: 4 }),
      category("transporte", 2501, 2001, { name: "Transporte", sortOrder: 2 }),
      category("ahorros", 15000, 15000, {
        name: "Ahorros o inversiones",
        sortOrder: 10,
        isSavings: true,
      }),
      category("legal", 0, 0, { name: "Legal", sortOrder: 12 }),
    ]);

    const expected = calculateBudget(itemized);
    const summary = summaryFromTotals(aggregated);
    expect(summary).toEqual(expected);
    expect(summary.balance).toEqual({
      planned: 113965 - 30501,
      actual: 100001 - 27358,
      difference: 100001 - 27358 - (113965 - 30501),
    });
    expect(summary.futureSelf).toEqual({ planned: 15000, actual: 15000, difference: 0 });
  });
});

// ---------------------------------------------------------------------------
// Historial
// ---------------------------------------------------------------------------

describe("buildHistory", () => {
  const window = lastPeriods({ year: 2027, month: 2 }, 4);
  const nov = totals(2026, 11, 90000, 85000, [category("comida", 2000, 2550)]);
  const feb = totals(2027, 2, 113965, 100001, [
    category("comida", 13000, 10357),
    category("ahorros", 10000, 12000, { isSavings: true }),
  ]);
  const fueraDeVentana = totals(2026, 10, 1, 1, [category("comida", 1, 1)]);
  // Desordenados a propósito: la serie sigue el orden de la ventana.
  const history = buildHistory(window, [feb, fueraDeVentana, nov]);

  it("devuelve un punto por mes de la ventana, en orden y con etiqueta", () => {
    expect(history.map((p) => p.label)).toEqual(["Nov 26", "Dic 26", "Ene 27", "Feb 27"]);
    expect(history.map((p) => [p.year, p.month])).toEqual([
      [2026, 11],
      [2026, 12],
      [2027, 1],
      [2027, 2],
    ]);
  });

  it("los meses sin presupuesto quedan como huecos (null), no como ceros", () => {
    for (const point of [history[1], history[2]]) {
      expect(point).toMatchObject({
        hasData: false,
        status: null,
        income: null,
        costs: null,
        balance: null,
        futureSelf: null,
      });
    }
  });

  it("los meses con datos calculan saldo = ingresos − costos", () => {
    const [n, , , f] = history;
    expect(n.hasData).toBe(true);
    expect(n.status).toBe("open");
    expect(n.income).toEqual({ planned: 90000, actual: 85000, difference: -5000 });
    expect(n.costs).toEqual({ planned: 2000, actual: 2550, difference: -550 });
    expect(n.balance).toEqual({ planned: 88000, actual: 82450, difference: -5550 });
    expect(n.futureSelf).toEqual({ planned: 0, actual: 0, difference: 0 });

    expect(f.balance).toEqual({
      planned: 113965 - 23000,
      actual: 100001 - 22357,
      difference: 100001 - 22357 - (113965 - 23000),
    });
    expect(f.futureSelf).toEqual({ planned: 10000, actual: 12000, difference: -2000 });
  });

  it("ignora los meses fuera de la ventana", () => {
    expect(history).toHaveLength(4);
    expect(history.some((p) => p.year === 2026 && p.month === 10)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Dashboard del mes
// ---------------------------------------------------------------------------

describe("categoryComparison", () => {
  const comparison = categoryComparison(
    summaryOf([
      cat("vacia", null, null),
      cat("pasada", 10000, 15000),
      cat("ahorro", 10000, 20000, true),
      cat("justa", 10000, 10000),
      cat("ceros", 0, 0),
      cat("sin-previsto", 0, 1000),
      cat("sin-gasto", 5000, null),
    ]),
  );

  it("omite las categorías sin ningún monto y conserva el orden", () => {
    expect(comparison.map((c) => c.id)).toEqual([
      "pasada",
      "ahorro",
      "justa",
      "sin-previsto",
      "sin-gasto",
    ]);
  });

  it("marca sobregasto solo en categorías de consumo con real > previsto", () => {
    expect(Object.fromEntries(comparison.map((c) => [c.id, c.overspent]))).toEqual({
      pasada: true,
      ahorro: false,
      justa: false,
      "sin-previsto": true,
      "sin-gasto": false,
    });
  });

  it("conserva montos y la marca de ahorro", () => {
    expect(comparison[0]).toEqual({
      id: "pasada",
      name: "pasada",
      planned: 10000,
      actual: 15000,
      isSavings: false,
      overspent: true,
    });
    expect(comparison[1].isSavings).toBe(true);
    expect(comparison[4]).toMatchObject({ planned: 5000, actual: 0 });
  });
});

describe("donutSlices", () => {
  it("con 5 o menos categorías: ordenadas de mayor a menor y sin 'Otras'", () => {
    const slices = donutSlices(
      summaryOf([cat("a", 0, 30000), cat("b", 0, 10000), cat("c", 0, 50000, true), cat("d", 0, 0)]),
    );
    expect(slices.map((s) => s.key)).toEqual(["c", "a", "b"]);
    expect(slices.map((s) => s.amount)).toEqual([50000, 30000, 10000]);
    expect(slices.some((s) => s.isOther)).toBe(false);
    expect(slices[0].isSavings).toBe(true);
    expect(slices.reduce((acc, s) => acc + s.share, 0)).toBeCloseTo(1, 10);

    const five = donutSlices(summaryOf([1, 2, 3, 4, 5].map((n) => cat(`c${n}`, 0, n * 100))));
    expect(five).toHaveLength(5);
    expect(five.some((s) => s.isOther)).toBe(false);
  });

  it("con 8 categorías: las 5 mayores + 'Otras (3)' con la suma del resto", () => {
    const slices = donutSlices(
      summaryOf([1, 2, 3, 4, 5, 6, 7, 8].map((n) => cat(`c${n}`, 0, n * 10000))),
    );
    expect(slices).toHaveLength(6);
    expect(slices.slice(0, 5).map((s) => s.key)).toEqual(["c8", "c7", "c6", "c5", "c4"]);
    expect(slices.slice(0, 5).every((s) => !s.isOther)).toBe(true);
    expect(slices[5]).toMatchObject({
      key: "otras",
      name: "Otras (3)",
      amount: 30000 + 20000 + 10000,
      isSavings: false,
      isOther: true,
    });
    const total = 36 * 10000;
    expect(slices[5].share).toBeCloseTo(60000 / total, 10);
    expect(slices.reduce((acc, s) => acc + s.share, 0)).toBeCloseTo(1, 10);
    expect(slices.reduce((acc, s) => acc + s.amount, 0)).toBe(total);
  });

  it("un mes sin gasto real → sin rebanadas", () => {
    expect(donutSlices(summaryOf([cat("a", 1000, null), cat("b", 0, 0)]))).toEqual([]);
    expect(donutSlices(summaryOf([]))).toEqual([]);
  });
});
