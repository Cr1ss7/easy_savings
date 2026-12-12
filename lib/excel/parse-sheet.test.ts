import { describe, expect, it } from "vitest";

import { DATA_LIMITS, IMPORT_LIMITS } from "@/lib/excel/layout";
import { cellToCents, parseBudgetGrid } from "@/lib/excel/parse-sheet";
import type { Grid, GridCell } from "@/lib/excel/types";

// ---------------------------------------------------------------------------
// Utilidades para construir hojas a mano
// ---------------------------------------------------------------------------

const ch = (...codes: number[]) => String.fromCharCode(...codes);
const ZWSP = ch(0x200b);
const RLO = ch(0x202e);
const LF = ch(0x0a);

function makeGrid(rows = 40, cols = 12): Grid {
  return Array.from({ length: rows }, () => Array<GridCell>(cols).fill(null));
}

/** Escribe valores consecutivos en una fila a partir de la columna `col` (crece si hace falta). */
function put(grid: Grid, row: number, col: number, ...values: GridCell[]) {
  while (grid.length <= row) grid.push([]);
  values.forEach((value, i) => {
    grid[row][col + i] = value;
  });
}

type ItemRow = [GridCell, GridCell, GridCell];

/** Tabla "<Cat> | Costo previsto | Costo real | Diferencia" + partidas + Subtotal. */
function table(grid: Grid, row: number, col: number, name: GridCell, items: ItemRow[]): number {
  put(grid, row, col, name, "Costo previsto", "Costo real", "Diferencia");
  items.forEach(([itemName, planned, actual], i) => {
    const diff =
      typeof planned === "number" && typeof actual === "number" ? planned - actual : null;
    put(grid, row + 1 + i, col, itemName, planned, actual, diff);
  });
  put(grid, row + 1 + items.length, col, "Subtotal", 0, 0, 0);
  return row + items.length + 3; // fila en blanco entre tablas
}

/** Hoja mínima reconocible: una tabla de gastos con una partida. */
function oneTable(items: ItemRow[], name: GridCell = "Comida"): Grid {
  const grid = makeGrid(5, 6);
  table(grid, 1, 1, name, items);
  return grid;
}

// ---------------------------------------------------------------------------
// cellToCents
// ---------------------------------------------------------------------------

describe("cellToCents", () => {
  it.each<[GridCell, number | null]>([
    [null, null],
    [undefined, null],
    ["", null],
    ["   ", null],
    ["-", null],
    ["$", null],
    [ch(0x2014), null], // raya
    [ch(0x2013), null], // semirraya
    ["$1,139.65", 113965],
    [" 1,139.65 ", 113965],
    ["1139.65", 113965],
    ["-13.57", -1357],
    ["$-13.57", -1357],
    ["80", 8000],
    [".5", 50],
    [0, 0],
    [63.57, 6357],
    [-13.57, -1357],
    [1059.65, 105965],
    [1139.65, 113965],
    [1.005, 101],
    [2.675, 268],
    [0.1 + 0.2, 30],
    [33.333333, 3333],
    [9999999999.99, 999999999999],
    [-9999999999.99, -999999999999],
  ])("%j → %j", (cell, cents) => {
    expect(cellToCents(cell)).toEqual({ ok: true, value: cents });
  });

  it("un negativo que redondea a 0 da 0 (no -0)", () => {
    const result = cellToCents(-0.004);
    expect(result.ok).toBe(true);
    expect(result.ok && Object.is(result.value, 0)).toBe(true);
  });

  it.each<GridCell>([
    "abc",
    "1.005",
    "1.139,65",
    "12abc",
    "--5",
    "1e3",
    "9".repeat(25),
    "99999999999.00",
    true,
    false,
    new Date(2026, 0, 1),
    1e13,
    -1e13,
    10_000_000_000,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("%j no es un monto válido", (cell) => {
    expect(cellToCents(cell)).toEqual({ ok: false });
  });
});

// ---------------------------------------------------------------------------
// parseBudgetGrid
// ---------------------------------------------------------------------------

/**
 * Réplica de la plantilla original "Presupuesto mensual personal" de Microsoft:
 * bloques de ingresos lado a lado (etiqueta en B y monto en E, con celdas
 * combinadas en medio), resumen de saldos/costos y tablas en B–E y G–J.
 */
function microsoftTemplate(): Grid {
  const g = makeGrid(30, 11);
  put(g, 0, 1, "Presupuesto mensual personal");
  put(g, 2, 1, "Ingresos mensuales previstos");
  put(g, 2, 6, "Ingreso mensual real");
  put(g, 3, 1, "Ingresos 1", null, null, 1059.65);
  put(g, 3, 6, "Ingresos 1", null, null, 1059.65);
  put(g, 4, 1, "Ingresos adicionales", null, null, 80);
  put(g, 4, 6, "Ingresos adicionales", null, null, null);
  put(g, 5, 1, "Total de ingresos mensuales", null, null, 1139.65);
  put(g, 5, 6, "Total de ingresos mensuales", null, null, 1059.65);

  put(g, 7, 1, "Saldo previsto", null, null, 734.65);
  put(g, 7, 6, "Costo total previsto", null, null, 405);
  put(g, 8, 1, "Saldo real", null, null, 593.77);
  put(g, 8, 6, "Costo real total", null, null, 465.88);
  put(g, 9, 1, "Diferencia de saldo", null, null, -140.88);
  put(g, 9, 6, "Diferencia total", null, null, -60.88);

  let left = 11;
  left = table(g, left, 1, "Alojamiento", [
    ["Hipoteca o alquiler", 300, 300],
    ["Electricidad", 25, 27.31],
  ]);
  table(g, left, 1, "Transporte", [["Combustible", null, 35]]);
  let right = 11;
  right = table(g, right, 6, "Comida", [
    ["Alimentos", 50, 63.57],
    ["Restaurantes o salidas", 80, 40],
  ]);
  table(g, right, 6, "Ahorros o inversiones", [["Cuenta de jubilación", "$-1.50", "-"]]);
  return g;
}

describe("parseBudgetGrid", () => {
  it("lee la plantilla original de Microsoft e ignora subtotales y resumen", () => {
    const parsed = parseBudgetGrid(microsoftTemplate());
    expect(parsed.recognized).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.data).toEqual({
      income: {
        planned: [
          { name: "Ingresos 1", amount: 105965 },
          { name: "Ingresos adicionales", amount: 8000 },
        ],
        actual: [
          { name: "Ingresos 1", amount: 105965 },
          { name: "Ingresos adicionales", amount: null },
        ],
      },
      // Columna izquierda de arriba abajo y luego la derecha.
      categories: [
        {
          name: "Alojamiento",
          items: [
            { name: "Hipoteca o alquiler", planned: 30000, actual: 30000 },
            { name: "Electricidad", planned: 2500, actual: 2731 },
          ],
        },
        { name: "Transporte", items: [{ name: "Combustible", planned: null, actual: 3500 }] },
        {
          name: "Comida",
          items: [
            { name: "Alimentos", planned: 5000, actual: 6357 },
            { name: "Restaurantes o salidas", planned: 8000, actual: 4000 },
          ],
        },
        {
          name: "Ahorros o inversiones",
          items: [{ name: "Cuenta de jubilación", planned: -150, actual: null }],
        },
      ],
    });
  });

  it("encuentra los bloques aunque estén desplazados", () => {
    const g = makeGrid(60, 30);
    put(g, 20, 12, "Ingresos mensuales previstos");
    put(g, 21, 12, "Sueldo", 500);
    put(g, 40, 15, "Varios", "Costo previsto", "Costo real");
    put(g, 41, 15, "Cosas", 1, 2);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Sueldo", amount: 50000 }]);
    expect(parsed.data.categories).toEqual([
      { name: "Varios", items: [{ name: "Cosas", planned: 100, actual: 200 }] },
    ]);
  });

  it("reconoce encabezados sin importar mayúsculas, tildes ni espacios", () => {
    const g = makeGrid(12, 12);
    put(g, 0, 1, "INGRESOS MENSUALES PREVISTOS");
    put(g, 0, 6, "  Ingreso   Mensual Real ");
    put(g, 1, 1, "Sueldo", 100);
    put(g, 1, 6, "Sueldo", 90);
    put(g, 3, 1, "Comida", "COSTO PREVISTO", "costo  real", "DIFERENCIA");
    put(g, 4, 1, "Pan", 1, 2);
    put(g, 6, 1, "Salud", "Cósto Prevísto", "Cósto Réal");
    put(g, 7, 1, "Médico", 3, 4);
    const parsed = parseBudgetGrid(g);
    expect(parsed.recognized).toBe(true);
    expect(parsed.data.income).toEqual({
      planned: [{ name: "Sueldo", amount: 10000 }],
      actual: [{ name: "Sueldo", amount: 9000 }],
    });
    expect(parsed.data.categories.map((c) => c.name)).toEqual(["Comida", "Salud"]);
  });

  it("acepta las variantes de nombre de los bloques de ingresos", () => {
    const g = makeGrid(8, 12);
    put(g, 0, 1, "Ingresos Mensuales Previstos");
    put(g, 0, 6, "Ingresos reales");
    put(g, 1, 1, "A", 1);
    put(g, 1, 6, "B", 2);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "A", amount: 100 }]);
    expect(parsed.data.income.actual).toEqual([{ name: "B", amount: 200 }]);
  });

  it("convierte montos de texto y número, y avisa de los inválidos", () => {
    const parsed = parseBudgetGrid(
      oneTable([
        ["Texto con formato", "$1,139.65", "-13.57"],
        ["Guion", "-", 63.57],
        ["Inválido", "abc", 1.005],
        ["Booleano", true, 33.333333],
        ["Enorme", 1e13, "1,000"],
      ]),
    );
    expect(parsed.data.categories[0].items).toEqual([
      { name: "Texto con formato", planned: 113965, actual: -1357 },
      { name: "Guion", planned: null, actual: 6357 },
      { name: "Inválido", planned: null, actual: 101 },
      { name: "Booleano", planned: null, actual: 3333 },
      { name: "Enorme", planned: null, actual: 100000 },
    ]);
    expect(parsed.warnings).toEqual([
      "Comida › Inválido: el costo previsto no es válido; quedó en blanco.",
      "Comida › Booleano: el costo previsto no es válido; quedó en blanco.",
      "Comida › Enorme: el costo previsto no es válido; quedó en blanco.",
    ]);
    expect(parsed.errors).toEqual([]);
  });

  it("avisa también de un costo real inválido", () => {
    const parsed = parseBudgetGrid(oneTable([["Pan", 1, "x"]]));
    expect(parsed.data.categories[0].items).toEqual([{ name: "Pan", planned: 100, actual: null }]);
    expect(parsed.warnings).toEqual(["Comida › Pan: el costo real no es válido; quedó en blanco."]);
  });

  it("un ingreso con un número enorme queda en blanco con aviso", () => {
    const g = makeGrid(4, 6);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, "Lotería", 1e13);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Lotería", amount: null }]);
    expect(parsed.warnings).toEqual([
      "Ingresos previstos › Lotería: el monto no es válido; quedó en blanco.",
    ]);
  });

  // Regresión: en los ingresos, un monto ilegible con dígitos ("1.139,65") o un
  // booleano queda en blanco CON aviso, igual que en las tablas de gastos.
  it("un ingreso con monto de texto ilegible avisa (como en las partidas)", () => {
    const g = makeGrid(5, 6);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, "Sueldo", "1.139,65");
    put(g, 2, 1, "Bono", true);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([
      { name: "Sueldo", amount: null },
      { name: "Bono", amount: null },
    ]);
    expect(parsed.warnings).toHaveLength(2);
  });

  it("una fila en blanco termina la tabla", () => {
    const g = makeGrid(10, 6);
    put(g, 0, 1, "Comida", "Costo previsto", "Costo real");
    put(g, 1, 1, "Pan", 1, 2);
    put(g, 3, 1, "Fuera de la tabla", 5, 6);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.categories).toEqual([
      { name: "Comida", items: [{ name: "Pan", planned: 100, actual: 200 }] },
    ]);
  });

  it("una fila en blanco termina el bloque de ingresos", () => {
    const g = makeGrid(10, 6);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, "Sueldo", 100);
    put(g, 3, 1, "Saldo previsto", 999);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Sueldo", amount: 10000 }]);
  });

  it("omite con aviso una fila con montos pero sin nombre y sigue leyendo", () => {
    const parsed = parseBudgetGrid(
      oneTable([
        ["Pan", 1, 2],
        [null, 5, 6],
        ["   ", null, 7],
        ["Leche", 3, 4],
      ]),
    );
    expect(parsed.data.categories[0].items).toEqual([
      { name: "Pan", planned: 100, actual: 200 },
      { name: "Leche", planned: 300, actual: 400 },
    ]);
    expect(parsed.warnings).toEqual([
      "Comida: se omitió una fila sin nombre.",
      "Comida: se omitió una fila sin nombre.",
    ]);
  });

  it("omite con aviso un ingreso con monto pero sin nombre", () => {
    const g = makeGrid(6, 6);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, null, 100);
    put(g, 2, 1, "Sueldo", 200);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Sueldo", amount: 20000 }]);
    expect(parsed.warnings).toEqual(["Ingresos previstos: se omitió una línea sin nombre."]);
  });

  it("junta con aviso las partidas de una categoría repetida", () => {
    const g = makeGrid(12, 12);
    const row = table(g, 0, 1, "Comida", [["Pan", 1, 2]]);
    table(g, row, 1, "Salud", [["Médico", 5, 5]]);
    table(g, 0, 6, "COMIDA", [["Leche", 3, 4]]);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.categories).toEqual([
      {
        name: "Comida",
        items: [
          { name: "Pan", planned: 100, actual: 200 },
          { name: "Leche", planned: 300, actual: 400 },
        ],
      },
      { name: "Salud", items: [{ name: "Médico", planned: 500, actual: 500 }] },
    ]);
    expect(parsed.warnings).toEqual([
      'La categoría "COMIDA" aparece dos veces; se juntaron sus partidas.',
    ]);
  });

  it("avisa si hay más de un bloque de ingresos y usa el primero", () => {
    const g = makeGrid(12, 6);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, "Uno", 1);
    put(g, 4, 1, "Ingresos previstos");
    put(g, 5, 1, "Dos", 2);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Uno", amount: 100 }]);
    expect(parsed.warnings).toEqual([
      "Hay más de un bloque de ingresos previstos; se usó el primero.",
    ]);
  });

  describe("límites", () => {
    function incomeLines(count: number): Grid {
      const g = makeGrid(count + 2, 6);
      put(g, 0, 1, "Ingresos mensuales previstos");
      for (let i = 0; i < count; i++) put(g, i + 1, 1, `Línea ${i + 1}`, i);
      return g;
    }

    function categories(count: number): Grid {
      const g = makeGrid(count * 4, 6);
      let row = 0;
      for (let i = 0; i < count; i++) row = table(g, row, 1, `Categoría ${i + 1}`, [["x", 1, 1]]);
      return g;
    }

    function items(count: number): Grid {
      const rows: ItemRow[] = Array.from({ length: count }, (_, i) => [`Partida ${i + 1}`, i, i]);
      return oneTable(rows);
    }

    it("30 líneas de ingreso previsto se aceptan; 31 dan error", () => {
      const ok = parseBudgetGrid(incomeLines(DATA_LIMITS.incomeLinesPerKind));
      expect(ok.data.income.planned).toHaveLength(30);
      expect(ok.errors).toEqual([]);
      const tooMany = parseBudgetGrid(incomeLines(DATA_LIMITS.incomeLinesPerKind + 1));
      expect(tooMany.data.income.planned).toHaveLength(31);
      expect(tooMany.errors).toEqual(["Tiene más de 30 líneas de ingreso previsto."]);
    });

    it("31 líneas de ingreso real dan error", () => {
      const g = incomeLines(31);
      put(g, 0, 1, "Ingreso mensual real");
      expect(parseBudgetGrid(g).errors).toEqual(["Tiene más de 30 líneas de ingreso real."]);
    });

    it("50 categorías se aceptan; 51 dan error", () => {
      const ok = parseBudgetGrid(categories(DATA_LIMITS.categories));
      expect(ok.data.categories).toHaveLength(50);
      expect(ok.errors).toEqual([]);
      const tooMany = parseBudgetGrid(categories(DATA_LIMITS.categories + 1));
      expect(tooMany.data.categories).toHaveLength(51);
      expect(tooMany.errors).toEqual(["Tiene más de 50 categorías."]);
    });

    it("300 partidas se aceptan; 301 dan error", () => {
      const ok = parseBudgetGrid(items(DATA_LIMITS.itemsPerMonth));
      expect(ok.data.categories[0].items).toHaveLength(300);
      expect(ok.errors).toEqual([]);
      const tooMany = parseBudgetGrid(items(DATA_LIMITS.itemsPerMonth + 1));
      expect(tooMany.data.categories[0].items).toHaveLength(301);
      expect(tooMany.errors).toEqual(["Tiene más de 300 partidas de gasto."]);
    });

    it("las partidas se cuentan entre todas las categorías", () => {
      const g = makeGrid(320, 12);
      const half: ItemRow[] = Array.from({ length: 151 }, (_, i) => [`P${i}`, 1, 1]);
      table(g, 0, 1, "Uno", half);
      table(g, 0, 6, "Dos", half);
      expect(parseBudgetGrid(g).errors).toEqual(["Tiene más de 300 partidas de gasto."]);
    });
  });

  it("una hoja sin la estructura de la plantilla no se reconoce", () => {
    const g: Grid = [
      ["Instrucciones", null, "Lorem ipsum"],
      [1, 2, 3],
      ["Costo", "previsto", true],
      [null, "Costo previsto", "otra cosa"], // "Costo previsto" sin "Costo real" al lado
      ["Total", 99, "Subtotal"],
    ];
    const parsed = parseBudgetGrid(g);
    expect(parsed).toEqual({
      recognized: false,
      data: { income: { planned: [], actual: [] }, categories: [] },
      warnings: [],
      errors: [],
    });
    expect(parseBudgetGrid([]).recognized).toBe(false);
    expect(parseBudgetGrid([[], [null, undefined]]).recognized).toBe(false);
  });

  it("no evalúa como límite una hoja no reconocida", () => {
    const g = makeGrid(40, 2);
    for (let i = 0; i < 40; i++) put(g, i, 0, `Texto ${i}`, i);
    expect(parseBudgetGrid(g).errors).toEqual([]);
  });

  it("guarda como máximo maxWarnings avisos y resume el resto", () => {
    const extra = 5;
    const rows: ItemRow[] = Array.from({ length: IMPORT_LIMITS.maxWarnings + extra }, (_, i) => [
      `P${i}`,
      "abc",
      1,
    ]);
    const parsed = parseBudgetGrid(oneTable(rows));
    expect(parsed.warnings).toHaveLength(IMPORT_LIMITS.maxWarnings + 1);
    expect(parsed.warnings.at(-1)).toBe(`Y ${extra} aviso(s) más.`);
    expect(parsed.warnings[0]).toBe(
      "Comida › P0: el costo previsto no es válido; quedó en blanco.",
    );
    // Las partidas se importan igual (con el monto en blanco).
    expect(parsed.data.categories[0].items).toHaveLength(IMPORT_LIMITS.maxWarnings + extra);
  });

  it("limpia nombres con caracteres invisibles y avisa", () => {
    const g = makeGrid(10, 12);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, `Suel${ZWSP}do`, 100);
    table(g, 3, 1, `${RLO}Comida`, [
      [`Ali${ZWSP}mentos`, 1, 2],
      [`Hipoteca${LF}o alquiler`, 3, 4],
      ["x".repeat(100), 5, 6],
    ]);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "Sueldo", amount: 10000 }]);
    expect(parsed.data.categories).toEqual([
      {
        name: "Comida",
        items: [
          { name: "Alimentos", planned: 100, actual: 200 },
          { name: "Hipoteca o alquiler", planned: 300, actual: 400 },
          { name: "x".repeat(80), planned: 500, actual: 600 },
        ],
      },
    ]);
    expect(parsed.warnings).toEqual([
      "Ingresos previstos: se quitaron caracteres invisibles del nombre.",
      "Categoría: se quitaron caracteres invisibles del nombre.",
      "Comida: se quitaron caracteres invisibles del nombre.",
      "Comida: el nombre se recortó a 80 caracteres.",
    ]);
  });

  it("una partida cuyo nombre solo tiene invisibles se omite con aviso", () => {
    const parsed = parseBudgetGrid(oneTable([[ZWSP, 1, 2]]));
    expect(parsed.data.categories[0].items).toEqual([]);
    expect(parsed.warnings).toContain("Comida: se omitió una fila sin nombre.");
  });

  it("una categoría cuyo nombre solo tiene invisibles se descarta", () => {
    const parsed = parseBudgetGrid(oneTable([["Pan", 1, 2]], ZWSP + ZWSP));
    expect(parsed.data.categories).toEqual([]);
  });

  it("los números usados como nombre se convierten en texto", () => {
    const g = makeGrid(10, 12);
    put(g, 0, 1, "Ingresos mensuales previstos");
    put(g, 1, 1, 2024, 100);
    table(g, 3, 1, 123, [
      [2025, 1, 2],
      [3.5, 3, 4],
    ]);
    const parsed = parseBudgetGrid(g);
    expect(parsed.data.income.planned).toEqual([{ name: "2024", amount: 10000 }]);
    expect(parsed.data.categories).toEqual([
      {
        name: "123",
        items: [
          { name: "2025", planned: 100, actual: 200 },
          { name: "3.5", planned: 300, actual: 400 },
        ],
      },
    ]);
  });

  it("los nombres que no son texto ni número (booleanos, fechas) no se usan", () => {
    const parsed = parseBudgetGrid(
      oneTable([
        [true, 1, 2],
        [new Date(2026, 0, 1), 3, 4],
        ["Pan", 5, 6],
      ]),
    );
    expect(parsed.data.categories[0].items).toEqual([{ name: "Pan", planned: 500, actual: 600 }]);
    expect(parsed.warnings).toEqual([
      "Comida: se omitió una fila sin nombre.",
      "Comida: se omitió una fila sin nombre.",
    ]);
  });

  it("no lee más allá de 400 filas dentro de un bloque", () => {
    const rows: ItemRow[] = Array.from({ length: 450 }, (_, i) => [`P${i}`, 1, 1]);
    const parsed = parseBudgetGrid(oneTable(rows));
    expect(parsed.data.categories[0].items).toHaveLength(400);
  });
});
