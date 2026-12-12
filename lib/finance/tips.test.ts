import { describe, expect, it } from "vitest";

import { calculateBudget } from "@/lib/budget/calculations";
import type { Cents, SpendingGroup } from "@/lib/domain/types";

import { analyze503020 } from "./rule503020";
import { generateTips, type Tip } from "./tips";

interface CatSpec {
  id: string;
  name?: string;
  planned: Cents | null;
  actual: Cents | null;
  isSavings?: boolean;
  group?: SpendingGroup;
}

/** Arma resumen + análisis 50/30/20 (base real) y genera los consejos. */
function tipsFor(
  spec: { plannedIncome?: Cents; actualIncome?: Cents; categories: CatSpec[] },
  maxTips?: number,
): Tip[] {
  const summary = calculateBudget({
    plannedIncome: [spec.plannedIncome ?? null],
    actualIncome: [spec.actualIncome ?? null],
    categories: spec.categories.map((c) => ({
      id: c.id,
      name: c.name ?? c.id,
      isSavings: c.isSavings ?? false,
      items: [{ planned: c.planned, actual: c.actual }],
    })),
  });
  const groups = new Map<string, SpendingGroup>(
    spec.categories.map((c) => [c.id, c.group ?? (c.isSavings ? "saving" : "need")]),
  );
  return generateTips(summary, analyze503020(summary, groups), "USD", maxTips);
}

const ids = (tips: Tip[]) => tips.map((t) => t.id);
const byId = (tips: Tip[], id: string) => {
  const tip = tips.find((t) => t.id === id);
  if (!tip) throw new Error(`No se generó el consejo ${id}: ${ids(tips).join(", ")}`);
  return tip;
};

// Montos de relleno: un mes "sano" (ahorro 20%, sin sobregastos, 50/30/20 en meta).
const healthy: CatSpec[] = [
  { id: "vivienda", name: "Vivienda", planned: 40000, actual: 40000, group: "need" },
  { id: "ocio", name: "Ocio", planned: 20000, actual: 20000, group: "want" },
  { id: "ahorro", name: "Ahorro", planned: 20000, actual: 20000, isSavings: true },
];

describe("sin datos reales", () => {
  it("solo hay montos previstos → un único consejo informativo 'sin-datos'", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      categories: [{ id: "comida", planned: 10000, actual: null }],
    });
    expect(tips).toHaveLength(1);
    expect(tips[0]).toMatchObject({ id: "sin-datos", tone: "info" });
    expect(tips[0].text).toMatch(/montos reales/);
  });

  it("todo vacío → 'sin-datos'", () => {
    expect(ids(tipsFor({ categories: [] }))).toEqual(["sin-datos"]);
  });
});

describe("saldo negativo", () => {
  it("gastó $123.45 más de lo que ganó → advertencia con el monto", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [{ id: "vivienda", planned: 112345, actual: 112345 }],
    });
    const tip = byId(tips, "saldo-negativo");
    expect(tip.tone).toBe("warning");
    expect(tip.text).toMatch(/\$\s?123\.45/);
    expect(tip.text).toContain("más de lo que ganaste");
  });

  it("saldo 0 o positivo → sin 'saldo-negativo'", () => {
    expect(ids(tipsFor({ actualIncome: 100000, categories: healthy }))).not.toContain(
      "saldo-negativo",
    );
    const exact = tipsFor({
      actualIncome: 100000,
      categories: [{ id: "vivienda", planned: 100000, actual: 100000 }],
    });
    expect(ids(exact)).not.toContain("saldo-negativo");
  });
});

describe("sobregasto por categoría", () => {
  it("Comida: previsto $100, real $127 → '27%' y '$27.00 de más'", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [...healthy, { id: "comida", name: "Comida", planned: 10000, actual: 12700 }],
    });
    const tip = byId(tips, "sobregasto-comida");
    expect(tip.tone).toBe("warning");
    expect(tip.text).toContain("27%");
    expect(tip.text).toContain("Comida");
    expect(tip.text).toMatch(/\$\s?27\.00/);
  });

  it("gasto real sin previsto → 'sin-previsto-<id>' con el monto real", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [...healthy, { id: "mascotas", name: "Mascotas", planned: null, actual: 5000 }],
    });
    const tip = byId(tips, "sin-previsto-mascotas");
    expect(tip.tone).toBe("warning");
    expect(tip.text).toContain("Mascotas");
    expect(tip.text).toMatch(/\$\s?50\.00/);
    expect(ids(tips)).not.toContain("sobregasto-mascotas");
  });

  it("sobregastos pequeños (< 10% o < $1.00) no generan consejo", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [
        ...healthy,
        // 9% de más ($9.00): por debajo del 10%.
        { id: "comida", planned: 10000, actual: 10900 },
        // 19.8% de más pero solo $0.99.
        { id: "cafe", planned: 500, actual: 599 },
        // Sin previsto pero solo $0.50.
        { id: "chicles", planned: null, actual: 50 },
      ],
    });
    expect(ids(tips).filter((id) => /sobregasto|sin-previsto/.test(id))).toEqual([]);
  });

  it("justo en el umbral (10% y $1.00) sí genera consejo", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [...healthy, { id: "cafe", planned: 1000, actual: 1100 }],
    });
    expect(byId(tips, "sobregasto-cafe").text).toContain("10%");
  });

  it("ahorrar más de lo previsto no es sobregasto", () => {
    const tips = tipsFor({
      actualIncome: 100000,
      categories: [{ id: "ahorro", planned: 1000, actual: 30000, isSavings: true }],
    });
    expect(ids(tips).filter((id) => /sobregasto|sin-previsto/.test(id))).toEqual([]);
  });

  it("como máximo 3 categorías con sobregasto, las de mayor monto", () => {
    const tips = tipsFor(
      {
        plannedIncome: 1000000,
        actualIncome: 1000000,
        categories: [
          { id: "a", planned: 10000, actual: 20000 },
          { id: "b", planned: 10000, actual: 30000 },
          { id: "c", planned: 10000, actual: 40000 },
          { id: "d", planned: 10000, actual: 50000 },
        ],
      },
      20,
    );
    expect(ids(tips).filter((id) => id.startsWith("sobregasto-"))).toEqual([
      "sobregasto-d",
      "sobregasto-c",
      "sobregasto-b",
    ]);
  });
});

describe("tasa de ahorro", () => {
  const withSavings = (actual: Cents) =>
    tipsFor({
      actualIncome: 100000,
      categories: [
        { id: "vivienda", planned: 40000, actual: 40000 },
        { id: "ahorro", planned: actual, actual, isSavings: true },
      ],
    });

  it("≥ 20% → positivo", () => {
    expect(byId(withSavings(20000), "ahorro-meta")).toMatchObject({ tone: "positive" });
    expect(byId(withSavings(20000), "ahorro-meta").text).toContain("20%");
    expect(byId(withSavings(35000), "ahorro-meta").text).toContain("35%");
  });

  it("< 10% → advertencia", () => {
    expect(byId(withSavings(9999), "ahorro-bajo").tone).toBe("warning");
    expect(byId(withSavings(0), "ahorro-bajo").text).toContain("0%");
  });

  it("entre 10% y 20% → informativo", () => {
    expect(byId(withSavings(10000), "ahorro-medio").tone).toBe("info");
    expect(byId(withSavings(19999), "ahorro-medio").tone).toBe("info");
    expect(byId(withSavings(15000), "ahorro-medio").text).toContain("15%");
  });

  it("solo uno de los tres consejos de ahorro a la vez", () => {
    for (const amount of [0, 9999, 10000, 15000, 19999, 20000, 50000]) {
      const found = ids(withSavings(amount)).filter((id) => id.startsWith("ahorro-"));
      expect(found).toHaveLength(1);
    }
  });

  it("sin ingreso real (pero con gastos) → sin consejo de tasa de ahorro", () => {
    const tips = tipsFor({ categories: [{ id: "vivienda", planned: 0, actual: 1000 }] });
    expect(ids(tips).filter((id) => id.startsWith("ahorro-"))).toEqual([]);
  });
});

describe("regla 50/30/20", () => {
  const withShares = (need: Cents, want: Cents, saving: Cents) =>
    tipsFor({
      actualIncome: 100000,
      categories: [
        { id: "n", planned: need, actual: need, group: "need" },
        { id: "w", planned: want, actual: want, group: "want" },
        { id: "s", planned: saving, actual: saving, isSavings: true, group: "saving" },
      ],
    });

  it("necesidades 56% (> 50% + 5 pp) → advertencia", () => {
    const tip = byId(withShares(56000, 0, 20000), "regla-need");
    expect(tip.tone).toBe("warning");
    expect(tip.text).toContain("necesidades");
    expect(tip.text).toContain("56%");
    expect(tip.text).toContain("50%");
  });

  it("necesidades 54% (dentro del margen) → sin advertencia", () => {
    expect(ids(withShares(54000, 0, 20000))).not.toContain("regla-need");
  });

  it("deseos 36% → advertencia; 34% → no", () => {
    expect(byId(withShares(0, 36000, 20000), "regla-want").text).toContain("30%");
    expect(ids(withShares(0, 34000, 20000))).not.toContain("regla-want");
  });

  it("nunca advierte por ahorro, aunque sea muy alto", () => {
    expect(ids(withShares(0, 0, 90000)).some((id) => id === "regla-saving")).toBe(false);
  });
});

describe("otros consejos", () => {
  it("gastó menos de lo previsto con saldo ≥ 0 → positivo 'bajo-presupuesto'", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [{ id: "vivienda", planned: 50000, actual: 45000 }],
    });
    const tip = byId(tips, "bajo-presupuesto");
    expect(tip.tone).toBe("positive");
    expect(tip.text).toMatch(/\$\s?50\.00/);
  });

  it("gastó menos de lo previsto pero con saldo negativo → sin 'bajo-presupuesto'", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 10000,
      categories: [{ id: "vivienda", planned: 50000, actual: 45000 }],
    });
    expect(ids(tips)).toContain("saldo-negativo");
    expect(ids(tips)).not.toContain("bajo-presupuesto");
  });

  it("ingreso real > 10% por debajo del previsto → informativo 'ingreso-bajo'", () => {
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 85000,
      categories: [{ id: "vivienda", planned: 40000, actual: 40000 }],
    });
    const tip = byId(tips, "ingreso-bajo");
    expect(tip.tone).toBe("info");
    expect(tip.text).toMatch(/\$\s?150\.00/);
    // 10% exacto no basta.
    const exact = tipsFor({
      plannedIncome: 100000,
      actualIncome: 90000,
      categories: [{ id: "vivienda", planned: 40000, actual: 40000 }],
    });
    expect(ids(exact)).not.toContain("ingreso-bajo");
  });
});

describe("orden, límite y determinismo", () => {
  // Mes con advertencias, informativos y positivos a la vez.
  const busy = {
    plannedIncome: 100000,
    actualIncome: 85000,
    categories: [
      { id: "vivienda", name: "Vivienda", planned: 60000, actual: 50000, group: "need" as const },
      { id: "comida", name: "Comida", planned: 10000, actual: 12700, group: "need" as const },
      { id: "ocio", name: "Ocio", planned: 0, actual: 3000, group: "want" as const },
      { id: "ahorro", name: "Ahorro", planned: 12000, actual: 12000, isSavings: true },
    ],
  };
  const tonesRank = { warning: 0, info: 1, positive: 2 } as const;

  it("primero advertencias, luego informativos, luego positivos (orden estable)", () => {
    const tips = tipsFor(busy, 50);
    // Sobregastos de mayor a menor monto: Ocio $30.00, Comida $27.00.
    expect(ids(tips)).toEqual([
      "sin-previsto-ocio",
      "sobregasto-comida",
      "regla-need",
      "ingreso-bajo",
      "ahorro-medio",
      "bajo-presupuesto",
    ]);
    const ranks = tips.map((t) => tonesRank[t.tone]);
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  });

  it("respeta maxTips (por defecto 6) cortando después de ordenar", () => {
    const all = tipsFor(busy, 50);
    expect(tipsFor(busy)).toEqual(all.slice(0, 6));
    expect(tipsFor(busy, 2)).toEqual(all.slice(0, 2));
    expect(tipsFor(busy, 0)).toEqual([]);
  });

  it("es determinista: mismas cifras → mismos consejos", () => {
    expect(tipsFor(structuredClone(busy))).toEqual(tipsFor(busy));
  });

  it("ids únicos", () => {
    const list = ids(tipsFor(busy, 50));
    expect(new Set(list).size).toBe(list.length);
  });

  it("los nombres con caracteres especiales pasan como texto plano (sin generar HTML)", () => {
    const name = `<img src=x onerror="alert(1)"> & Café "ñ" 'x'`;
    const tips = tipsFor({
      plannedIncome: 100000,
      actualIncome: 100000,
      categories: [...healthy, { id: "rara", name, planned: 1000, actual: 5000 }],
    });
    const tip = byId(tips, "sobregasto-rara");
    expect(tip.text).toContain(name);
    expect(tip.text).not.toMatch(/&lt;|&amp;|&quot;|&#/);
    for (const t of tips) {
      expect(Object.keys(t).sort()).toEqual(["id", "text", "tone"]);
      expect(typeof t.text).toBe("string");
    }
  });
});
