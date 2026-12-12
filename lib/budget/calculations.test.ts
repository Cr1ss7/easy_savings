import { describe, expect, it } from "vitest";

import type { BudgetDetail, Cents } from "@/lib/domain/types";

import {
  actualSpendingDistribution,
  budgetInputFromDetail,
  calculateBudget,
  itemDifference,
  savingsRate,
  sumCents,
  summarizeCategory,
  topOverspentCategories,
  type BudgetInput,
  type CategoryInput,
} from "./calculations";

/** Atajo legible: dólares → centavos (solo en pruebas, con literales exactos). */
const $ = (dollars: number): Cents => Math.round(dollars * 100);

// ---------------------------------------------------------------------------
// Casos exactos del Excel (INSTRUCCIONES.md §4.3)
// ---------------------------------------------------------------------------

describe("casos del Excel", () => {
  it("Ingresos previstos: 1059.65 + 80 = 1139.65", () => {
    expect(sumCents([$(1059.65), $(80)])).toBe($(1139.65));
  });

  it("Comida › Alimentos: previsto 50, real 63.57 → diferencia −13.57", () => {
    expect(itemDifference({ planned: $(50), actual: $(63.57) })).toBe($(-13.57));
  });

  it("Comida › Restaurantes: previsto 80, real 40 → diferencia +40", () => {
    expect(itemDifference({ planned: $(80), actual: $(40) })).toBe($(40));
  });

  it("Subtotal de Comida = suma de previstos, reales y diferencias", () => {
    const comida = summarizeCategory({
      id: "comida",
      name: "Comida",
      isSavings: false,
      items: [
        { planned: $(50), actual: $(63.57) }, // Alimentos
        { planned: $(80), actual: $(40) }, // Restaurantes o salidas
        { planned: null, actual: null }, // Otros (vacío)
      ],
    });
    expect(comida.planned).toBe($(130));
    expect(comida.actual).toBe($(103.57));
    expect(comida.difference).toBe($(26.43)); // −13.57 + 40 + 0
    expect(comida.overspend).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Un mes completo calculado a mano
// ---------------------------------------------------------------------------

const cat = (
  id: string,
  items: [number | null, number | null][],
  isSavings = false,
): CategoryInput => ({
  id,
  name: id,
  isSavings,
  items: items.map(([p, a]) => ({
    planned: p === null ? null : $(p),
    actual: a === null ? null : $(a),
  })),
});

const month: BudgetInput = {
  plannedIncome: [$(1059.65), $(80)],
  actualIncome: [$(1059.65), $(45)],
  categories: [
    cat("Alojamiento", [
      [350, 350],
      [25, 27.5],
      [40, 38.2],
      [null, null],
    ]),
    cat("Transporte", [[60, 72.35]]),
    cat("Comida", [
      [50, 63.57],
      [80, 40],
      [null, null],
    ]),
    cat("Entretenimiento", [[20, null]]),
    cat("Préstamos", []),
    cat(
      "Ahorros o inversiones",
      [
        [100, 100],
        [20, 20], // p. ej. una partida renombrada como "Claude"
      ],
      true,
    ),
  ],
};

describe("mes completo", () => {
  const s = calculateBudget(month);

  it("ingresos previstos y reales", () => {
    expect(s.income).toEqual({ planned: $(1139.65), actual: $(1104.65), difference: $(-35) });
  });

  it("costo total previsto, real y diferencia (previsto − real)", () => {
    expect(s.costs).toEqual({ planned: $(745), actual: $(711.62), difference: $(33.38) });
  });

  it("saldo previsto, real y diferencia de saldo (real − previsto)", () => {
    expect(s.balance.planned).toBe($(394.65)); // 1139.65 − 745
    expect(s.balance.actual).toBe($(393.03)); // 1104.65 − 711.62
    expect(s.balance.difference).toBe($(-1.62));
  });

  it("ahorros cuentan como salida, pero se reportan aparte (yo futuro)", () => {
    expect(s.futureSelf).toEqual({ planned: $(120), actual: $(120), difference: 0 });
    expect(s.spending.planned + s.futureSelf.planned).toBe(s.costs.planned);
    expect(s.spending.actual + s.futureSelf.actual).toBe(s.costs.actual);
  });

  it("categoría sin partidas suma 0", () => {
    const prestamos = s.categories.find((c) => c.id === "Préstamos")!;
    expect(prestamos).toMatchObject({ planned: 0, actual: 0, difference: 0 });
  });

  it("top 3 de sobregasto (solo las que se pasaron, de mayor a menor)", () => {
    const top = topOverspentCategories(s);
    expect(top.map((c) => c.id)).toEqual(["Transporte", "Alojamiento"]);
    expect(top[0].overspend).toBe($(12.35));
    expect(top[0].overspendRatio).toBeCloseTo(12.35 / 60, 10); // ≈ 20.6% más
  });

  it("distribución del gasto real (dona)", () => {
    const slices = actualSpendingDistribution(s);
    expect(slices.map((x) => x.id)).toEqual([
      "Alojamiento",
      "Ahorros o inversiones",
      "Comida",
      "Transporte",
    ]);
    expect(slices.reduce((acc, x) => acc + x.amount, 0)).toBe(s.costs.actual);
    expect(slices.reduce((acc, x) => acc + x.share, 0)).toBeCloseTo(1, 10);
  });

  it("tasa de ahorro = ahorros reales / ingresos reales", () => {
    expect(savingsRate(s)).toBeCloseTo(120 / 1104.65, 10);
  });
});

// ---------------------------------------------------------------------------
// Casos límite
// ---------------------------------------------------------------------------

describe("casos límite", () => {
  it("un mes vacío da todo en 0", () => {
    const s = calculateBudget({ plannedIncome: [null], actualIncome: [], categories: [] });
    expect(s.balance).toEqual({ planned: 0, actual: 0, difference: 0 });
    expect(savingsRate(s)).toBeNull(); // sin ingresos no hay tasa
    expect(actualSpendingDistribution(s)).toEqual([]);
  });

  it("los campos vacíos cuentan como 0 (pero no rompen nada)", () => {
    expect(itemDifference({ planned: null, actual: $(10) })).toBe($(-10));
    expect(itemDifference({ planned: $(10), actual: null })).toBe($(10));
    expect(itemDifference({ planned: null, actual: null })).toBe(0);
  });

  it("sobregasto sin previsto: el porcentaje no aplica (null)", () => {
    const c = summarizeCategory(cat("Mascotas", [[null, 15]]));
    expect(c.overspend).toBe($(15));
    expect(c.overspendRatio).toBeNull();
  });

  it("montos negativos (reembolsos) se suman correctamente", () => {
    expect(sumCents([$(100), $(-25.5)])).toBe($(74.5));
  });

  it("es exacto donde la coma flotante falla (0.1 + 0.2)", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumCents([$(0.1), $(0.2)])).toBe($(0.3));
    // 1000 partidas de 0.01 = 10.00 exactos
    expect(sumCents(Array.from({ length: 1000 }, () => 1))).toBe(1000);
  });

  it("los montos máximos de NUMERIC(12,2) no pierden precisión", () => {
    const max = 999_999_999_999;
    expect(sumCents(Array.from({ length: 100 }, () => max))).toBe(max * 100);
  });

  it("rechaza montos que no sean centavos enteros (evita errores de float)", () => {
    expect(() => sumCents([10.5])).toThrow(TypeError);
    expect(() => itemDifference({ planned: Number.NaN, actual: 0 })).toThrow(TypeError);
  });

  it("el ahorro excedido no aparece como sobregasto", () => {
    const s = calculateBudget({
      plannedIncome: [],
      actualIncome: [],
      categories: [cat("Ahorros", [[50, 80]], true)],
    });
    expect(topOverspentCategories(s)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Invariantes con datos aleatorios (generador determinista)
// ---------------------------------------------------------------------------

function seeded(seed: number) {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
}

describe("invariantes (200 meses aleatorios)", () => {
  const rand = seeded(42);
  const amount = () => (rand() < 0.2 ? null : Math.floor(rand() * 500_000)); // hasta $5,000

  for (let n = 0; n < 200; n++) {
    const input: BudgetInput = {
      plannedIncome: Array.from({ length: 1 + Math.floor(rand() * 3) }, amount),
      actualIncome: Array.from({ length: 1 + Math.floor(rand() * 3) }, amount),
      categories: Array.from({ length: 12 }, (_, i) => ({
        id: `c${i}`,
        name: `c${i}`,
        isSavings: i === 9,
        items: Array.from({ length: Math.floor(rand() * 8) }, () => ({
          planned: amount(),
          actual: amount(),
        })),
      })),
    };
    const s = calculateBudget(input);

    it(`mes #${n}`, () => {
      // Diferencia total = suma de diferencias por categoría = previsto − real
      expect(s.costs.difference).toBe(sumCents(s.categories.map((c) => c.difference)));
      expect(s.costs.difference).toBe(s.costs.planned - s.costs.actual);
      // Diferencia de saldo = saldo real − saldo previsto
      expect(s.balance.difference).toBe(
        s.income.actual - s.costs.actual - (s.income.planned - s.costs.planned),
      );
      // Costos = consumo + yo futuro
      expect(s.spending.actual + s.futureSelf.actual).toBe(s.costs.actual);
      // Todo sigue siendo centavos enteros
      for (const value of [s.balance.planned, s.balance.actual, s.costs.difference]) {
        expect(Number.isSafeInteger(value)).toBe(true);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Adaptador desde el dominio
// ---------------------------------------------------------------------------

describe("budgetInputFromDetail", () => {
  const detail: BudgetDetail = {
    budget: {
      id: "b1",
      year: 2026,
      month: 12,
      status: "open",
      notes: null,
      closedAt: null,
      createdAt: "",
      updatedAt: "",
    },
    categories: [
      {
        id: "ahorro",
        name: "Ahorros",
        sortOrder: 10,
        group: "saving",
        isSavings: true,
        isDefault: true,
        deletedAt: null,
      },
      {
        id: "comida",
        name: "Comida",
        sortOrder: 4,
        group: "need",
        isSavings: false,
        isDefault: true,
        deletedAt: null,
      },
      {
        id: "vieja",
        name: "Vieja",
        sortOrder: 2,
        group: "want",
        isSavings: false,
        isDefault: false,
        deletedAt: "2026-01-01",
      },
      {
        id: "borrada-con-items",
        name: "Legal",
        sortOrder: 12,
        group: "need",
        isSavings: false,
        isDefault: true,
        deletedAt: "2026-01-01",
      },
    ],
    incomeItems: [
      {
        id: "i2",
        budgetId: "b1",
        kind: "planned",
        name: "Ingresos adicionales",
        amount: $(80),
        sortOrder: 1,
      },
      {
        id: "i1",
        budgetId: "b1",
        kind: "planned",
        name: "Ingreso 1",
        amount: $(1059.65),
        sortOrder: 0,
      },
      { id: "i3", budgetId: "b1", kind: "actual", name: "Ingreso 1", amount: null, sortOrder: 0 },
    ],
    items: [
      {
        id: "x2",
        budgetId: "b1",
        categoryId: "comida",
        name: "Restaurantes",
        planned: $(80),
        actual: $(40),
        sortOrder: 1,
      },
      {
        id: "x1",
        budgetId: "b1",
        categoryId: "comida",
        name: "Alimentos",
        planned: $(50),
        actual: $(63.57),
        sortOrder: 0,
      },
      {
        id: "x3",
        budgetId: "b1",
        categoryId: "ahorro",
        name: "Claude",
        planned: $(20),
        actual: $(20),
        sortOrder: 0,
      },
      {
        id: "x4",
        budgetId: "b1",
        categoryId: "borrada-con-items",
        name: "Abogados",
        planned: $(5),
        actual: null,
        sortOrder: 0,
      },
    ],
  };

  it("agrupa por categoría, ordena y conserva categorías borradas con partidas", () => {
    const input = budgetInputFromDetail(detail);
    expect(input.categories.map((c) => c.id)).toEqual(["comida", "ahorro", "borrada-con-items"]);
    expect(input.categories[0].items).toEqual([
      { planned: $(50), actual: $(63.57) },
      { planned: $(80), actual: $(40) },
    ]);
    expect(input.plannedIncome).toEqual([$(1059.65), $(80)]);
    expect(input.actualIncome).toEqual([null]);
  });

  it("produce los mismos totales que el Excel", () => {
    const s = calculateBudget(budgetInputFromDetail(detail));
    expect(s.income.planned).toBe($(1139.65));
    expect(s.categories[0].difference).toBe($(26.43));
    expect(s.futureSelf.actual).toBe($(20));
  });
});
