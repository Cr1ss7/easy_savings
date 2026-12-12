import { describe, expect, it } from "vitest";

import { calculateBudget, type CategoryInput } from "@/lib/budget/calculations";
import type { Cents, SpendingGroup } from "@/lib/domain/types";

import { analyze503020, GROUP_LABELS, GROUP_ORDER, GROUP_TARGETS } from "./rule503020";

/** Categoría con una sola partida (previsto / real). */
const cat = (
  id: string,
  planned: Cents | null,
  actual: Cents | null,
  isSavings = false,
): CategoryInput => ({ id, name: `Cat ${id}`, isSavings, items: [{ planned, actual }] });

/**
 * Mes de ejemplo. Ingreso real $1,000.00, previsto $900.00.
 *  - vivienda (need)    previsto 400.00  real 500.00
 *  - comida   (need)    previsto  50.00  real 200.00
 *  - ocio     (want)    previsto 270.00  real 250.00
 *  - ahorro   (saving)  previsto 180.00  real 100.00
 *  - sinmapa  (sin grupo → need) previsto 0  real 50.00
 */
const summary = calculateBudget({
  plannedIncome: [90000],
  actualIncome: [60000, 40000],
  categories: [
    cat("vivienda", 40000, 50000),
    cat("comida", 5000, 20000),
    cat("ocio", 27000, 25000),
    cat("ahorro", 18000, 10000, true),
    cat("sinmapa", null, 5000),
  ],
});

const groups = new Map<string, SpendingGroup>([
  ["vivienda", "need"],
  ["comida", "need"],
  ["ocio", "want"],
  ["ahorro", "saving"],
]);

const bucket = (analysis: ReturnType<typeof analyze503020>, group: SpendingGroup) =>
  analysis.buckets.find((b) => b.group === group)!;

describe("constantes de la regla", () => {
  it("50/30/20 en orden necesidades, deseos, ahorro", () => {
    expect(GROUP_TARGETS).toEqual({ need: 0.5, want: 0.3, saving: 0.2 });
    expect(GROUP_ORDER).toEqual(["need", "want", "saving"]);
    expect(GROUP_LABELS).toEqual({ need: "Necesidades", want: "Deseos", saving: "Ahorro" });
  });
});

describe("analyze503020 con base real (por defecto)", () => {
  const analysis = analyze503020(summary, groups);

  it("usa el ingreso real como base", () => {
    expect(analysis.basis).toBe("actual");
    expect(analysis.income).toBe(100000);
    expect(analysis.buckets.map((b) => b.group)).toEqual(["need", "want", "saving"]);
  });

  it("necesidades: 750.00 de 1,000.00 = 75% → over (la sin grupo cuenta como need)", () => {
    const need = bucket(analysis, "need");
    expect(need).toMatchObject({
      label: "Necesidades",
      target: 0.5,
      amount: 75000,
      share: 0.75,
      status: "over",
    });
    expect(need.categories).toEqual([
      { id: "vivienda", name: "Cat vivienda", amount: 50000 },
      { id: "comida", name: "Cat comida", amount: 20000 },
      { id: "sinmapa", name: "Cat sinmapa", amount: 5000 },
    ]);
  });

  it("deseos: 250.00 = 25% → ok", () => {
    const want = bucket(analysis, "want");
    expect(want).toMatchObject({ amount: 25000, share: 0.25, status: "ok" });
    expect(want.categories).toEqual([{ id: "ocio", name: "Cat ocio", amount: 25000 }]);
  });

  it("ahorro: 100.00 = 10% → under", () => {
    const saving = bucket(analysis, "saving");
    expect(saving).toMatchObject({ amount: 10000, share: 0.1, status: "under" });
    expect(saving.categories).toEqual([{ id: "ahorro", name: "Cat ahorro", amount: 10000 }]);
  });

  it("sin asignar = ingreso − suma de grupos (negativo si se gastó de más)", () => {
    expect(analysis.unallocated).toBe(100000 - (75000 + 25000 + 10000));
    expect(analysis.unallocated).toBe(-10000);
    expect(analysis.unallocatedShare).toBe(-0.1);
  });

  it("cada categoría aparece en exactamente un grupo", () => {
    const ids = analysis.buckets.flatMap((b) => b.categories.map((c) => c.id));
    expect(ids.sort()).toEqual(["ahorro", "comida", "ocio", "sinmapa", "vivienda"]);
  });
});

describe("analyze503020 con base prevista", () => {
  const analysis = analyze503020(summary, groups, "planned");

  it("usa el ingreso y los montos previstos", () => {
    expect(analysis.basis).toBe("planned");
    expect(analysis.income).toBe(90000);
    expect(bucket(analysis, "need").categories.map((c) => c.amount)).toEqual([40000, 5000, 0]);
  });

  it("justo en la meta (50% / 30% / 20%) → ok en los tres grupos", () => {
    expect(bucket(analysis, "need")).toMatchObject({ amount: 45000, share: 0.5, status: "ok" });
    expect(bucket(analysis, "want")).toMatchObject({ amount: 27000, share: 0.3, status: "ok" });
    expect(bucket(analysis, "saving")).toMatchObject({ amount: 18000, share: 0.2, status: "ok" });
    expect(analysis.unallocated).toBe(0);
    expect(analysis.unallocatedShare).toBe(0);
  });
});

describe("estados", () => {
  const scenario = (need: Cents, want: Cents, saving: Cents) =>
    analyze503020(
      calculateBudget({
        plannedIncome: [],
        actualIncome: [100000],
        categories: [cat("n", 0, need), cat("w", 0, want), cat("s", 0, saving, true)],
      }),
      new Map<string, SpendingGroup>([
        ["n", "need"],
        ["w", "want"],
        ["s", "saving"],
      ]),
    );

  it("deseos por encima de 30% → over; ahorro por encima de 20% → ok", () => {
    const analysis = scenario(40000, 30001, 25000);
    expect(bucket(analysis, "need").status).toBe("ok");
    expect(bucket(analysis, "want").status).toBe("over");
    expect(bucket(analysis, "saving").status).toBe("ok");
  });

  it("necesidades 50.01% → over; ahorro 19.99% → under", () => {
    const analysis = scenario(50001, 10000, 19999);
    expect(bucket(analysis, "need").status).toBe("over");
    expect(bucket(analysis, "saving").status).toBe("under");
  });

  it("ahorro nunca queda 'over' aunque sea muy alto", () => {
    expect(bucket(scenario(0, 0, 90000), "saving").status).toBe("ok");
  });

  it("sin gastos: necesidades/deseos ok, ahorro under", () => {
    const analysis = scenario(0, 0, 0);
    expect(analysis.buckets.map((b) => b.status)).toEqual(["ok", "ok", "under"]);
    expect(analysis.unallocated).toBe(100000);
    expect(analysis.unallocatedShare).toBe(1);
  });
});

describe("sin ingreso", () => {
  it("ingreso 0 → share null y estado unknown; sin asignar = −gastos", () => {
    const noIncome = calculateBudget({
      plannedIncome: [null],
      actualIncome: [0],
      categories: [cat("a", 1000, 3000), cat("b", 0, 2000, true)],
    });
    const analysis = analyze503020(noIncome, new Map([["b", "saving"]]));
    expect(analysis.income).toBe(0);
    for (const b of analysis.buckets) {
      expect(b.share).toBeNull();
      expect(b.status).toBe("unknown");
    }
    expect(bucket(analysis, "need").amount).toBe(3000);
    expect(bucket(analysis, "saving").amount).toBe(2000);
    expect(analysis.unallocated).toBe(-5000);
    expect(analysis.unallocatedShare).toBeNull();
  });
});

describe("mapeo de grupos", () => {
  it("sin ningún mapeo, todo va a necesidades", () => {
    const analysis = analyze503020(summary, new Map());
    expect(bucket(analysis, "need").amount).toBe(110000);
    expect(bucket(analysis, "need").categories).toHaveLength(5);
    expect(bucket(analysis, "want").categories).toEqual([]);
    expect(bucket(analysis, "saving").categories).toEqual([]);
    expect(bucket(analysis, "want").amount).toBe(0);
  });

  it("el grupo lo decide el mapeo, no la marca isSavings", () => {
    // "ahorro" es isSavings pero el usuario lo mapeó a deseos.
    const analysis = analyze503020(summary, new Map([["ahorro", "want"]]));
    expect(bucket(analysis, "want").categories.map((c) => c.id)).toEqual(["ahorro"]);
    expect(bucket(analysis, "saving").amount).toBe(0);
  });

  it("ids del mapeo que no están en el resumen se ignoran", () => {
    const analysis = analyze503020(summary, new Map([...groups, ["fantasma", "want"]]));
    expect(bucket(analysis, "want").categories.map((c) => c.id)).toEqual(["ocio"]);
  });
});
