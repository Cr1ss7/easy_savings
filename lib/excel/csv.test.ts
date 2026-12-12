import { describe, expect, it } from "vitest";

import type { BudgetDetail } from "@/lib/domain/types";
import { budgetCsv, csvField, neutralizeFormula } from "@/lib/excel/csv";

const ch = (...codes: number[]) => String.fromCharCode(...codes);
const TAB = ch(0x09);
const CR = ch(0x0d);
const LF = ch(0x0a);
const CRLF = CR + LF;
const BOM = ch(0xfeff);

describe("neutralizeFormula", () => {
  it.each([
    ["=1+1"],
    ["+1"],
    ["-1"],
    ["@SUM(A1)"],
    [`=HYPERLINK("http://x","y")`],
    [`${TAB}=1`],
    [`${CR}=1`],
    [`${ch(0xff1d)}1+1`], // ＝ de ancho completo
    [`${ch(0xff0b)}1`], // ＋
    [`${ch(0xff0d)}1`], // －
    [`${ch(0xff20)}SUM(A1)`], // ＠
  ])("antepone un apóstrofo a %j", (text) => {
    expect(neutralizeFormula(text)).toBe(`'${text}`);
  });

  it.each([["Alimentos"], [""], ["1-2"], ["a=b"], ["'=1"], ["Ahorro + inversión"], ["100"]])(
    "deja igual %j",
    (text) => {
      expect(neutralizeFormula(text)).toBe(text);
    },
  );
});

describe("csvField", () => {
  it.each([
    ["a,b", '"a,b"'],
    ['a"b', '"a""b"'],
    ['"', '""""'],
    [`a${LF}b`, `"a${LF}b"`],
    [`a${CR}b`, `"a${CR}b"`],
    [" a", '" a"'],
    ["a ", '"a "'],
    [`${TAB}a`, `"${TAB}a"`],
    ["abc", "abc"],
    ["", ""],
    ["a b", "a b"],
    ["'=1", "'=1"],
    // Excel con separador ";" (locales con coma decimal) partiría la celda.
    ["a;=1+1", '"a;=1+1"'],
    ["x;=cmd|' /C calc'!A0", `"x;=cmd|' /C calc'!A0"`],
    [`a${TAB}=1`, `"a${TAB}=1"`],
  ])("%j → %j", (text, field) => {
    expect(csvField(text)).toBe(field);
  });
});

describe("budgetCsv", () => {
  const budgetId = "b1";
  const detail: BudgetDetail = {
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
      {
        id: "c1",
        name: "Comida, bebida",
        sortOrder: 0,
        group: "need",
        isSavings: false,
        isDefault: true,
        deletedAt: null,
      },
    ],
    incomeItems: [
      { id: "p1", budgetId, kind: "planned", name: "Ingreso 1", amount: 105965, sortOrder: 0 },
      { id: "p2", budgetId, kind: "planned", name: "-Extra", amount: 8000, sortOrder: 1 },
      { id: "a1", budgetId, kind: "actual", name: "@Real", amount: 999999999999, sortOrder: 0 },
    ],
    items: [
      {
        id: "i1",
        budgetId,
        categoryId: "c1",
        name: "Alimentos",
        planned: 5000,
        actual: 6357,
        sortOrder: 0,
      },
      {
        id: "i2",
        budgetId,
        categoryId: "c1",
        name: 'Dice "hola"',
        planned: null,
        actual: -1,
        sortOrder: 1,
      },
    ],
  };
  const csv = budgetCsv(detail);

  it("empieza con BOM y usa CRLF (también al final)", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.indexOf(BOM, 1)).toBe(-1);
    expect(csv.endsWith(CRLF)).toBe(true);
    // Ningún LF sin su CR delante.
    expect(/[^\r]\n/.test(csv)).toBe(false);
    expect(csv.split(CRLF).length).toBeGreaterThan(10);
  });

  it("todas las filas tienen el mismo número de columnas", () => {
    const lines = csv.slice(1).split(CRLF).slice(0, -1);
    const counts = lines.map((line) => line.replace(/"(?:[^"]|"")*"/g, "x").split(",").length);
    expect(new Set(counts).size).toBe(1);
    expect(counts[0]).toBe(10);
  });

  it("los importes van como decimales simples, sin separador de miles", () => {
    const fields = csv.split(/[,\r\n]+/);
    expect(fields).toContain("1139.65"); // total de ingresos previstos
    expect(fields).toContain("1059.65");
    expect(fields).toContain("9999999999.99");
    expect(fields).toContain("50.00");
    expect(fields).toContain("63.57");
    expect(csv).not.toContain("1,139.65");
    expect(csv).not.toContain("$");
  });

  it("los importes negativos NO llevan apóstrofo (son números de la app)", () => {
    expect(csv).toContain(",Alimentos,50.00,63.57,-13.57,");
    expect(csv).toContain(",-0.01,0.01,");
    expect(csv).not.toContain("'-13.57");
    expect(csv).not.toContain("'-0.01");
  });

  it("neutraliza y entrecomilla el texto del usuario", () => {
    expect(csv).toContain(",'-Extra,80.00,");
    expect(csv).toContain(",'@Real,9999999999.99,");
    expect(csv).toContain(',"Comida, bebida",Costo previsto,');
    expect(csv).toContain(',"Dice ""hola""",,-0.01,');
  });
});
