import { describe, expect, it } from "vitest";

import { periodFromSheetName } from "@/lib/excel/sheet-name";

const DEC_2026 = { year: 2026, month: 12 };
const MAR_2026 = { year: 2026, month: 3 };

describe("periodFromSheetName", () => {
  it.each([
    ["Diciembre 2025", 2025, 12],
    ["diciembre 2025", 2025, 12],
    ["dic-25", 2025, 12],
    ["Dic2025", 2025, 12],
    ["2025Dic", 2025, 12],
    ["2026-01", 2026, 1],
    ["2026/1", 2026, 1],
    ["01/2026", 2026, 1],
    ["1.2026", 2026, 1],
    ["12-2025", 2025, 12],
    ["December 2025", 2025, 12],
    ["Setiembre 2024", 2024, 9],
    ["Septiembre 2024", 2024, 9],
    ["sept 2024", 2024, 9],
    ["ENE 2026", 2026, 1],
    ["Marzo 2026 (2)", 2026, 3],
    ["  Febrero   2026  ", 2026, 2],
  ])("%s → %i-%i con año explícito", (name, year, month) => {
    expect(periodFromSheetName(name, DEC_2026)).toEqual({
      period: { year, month },
      yearInferred: false,
    });
  });

  it("sin año usa el año en curso si el mes ya llegó", () => {
    expect(periodFromSheetName("DICIEMBRE", DEC_2026)).toEqual({
      period: { year: 2026, month: 12 },
      yearInferred: true,
    });
    expect(periodFromSheetName("Enero", DEC_2026)).toEqual({
      period: { year: 2026, month: 1 },
      yearInferred: true,
    });
    expect(periodFromSheetName("Marzo", MAR_2026)).toEqual({
      period: { year: 2026, month: 3 },
      yearInferred: true,
    });
  });

  it("sin año usa el año anterior si el mes todavía no llega", () => {
    expect(periodFromSheetName("Diciembre", MAR_2026)).toEqual({
      period: { year: 2025, month: 12 },
      yearInferred: true,
    });
    expect(periodFromSheetName("Abril", MAR_2026)).toEqual({
      period: { year: 2025, month: 4 },
      yearInferred: true,
    });
  });

  it("no infiere un año fuera de rango", () => {
    expect(periodFromSheetName("Diciembre", { year: 2000, month: 1 })).toEqual({
      period: null,
      yearInferred: false,
    });
  });

  it.each([
    "Hoja1",
    "Resumen",
    "Instrucciones",
    "",
    "13-2025",
    "2026-13",
    "2026-00",
    "0/2026",
    "Diciembre 1999",
    "Diciembre 2101",
    "constructor",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "__proto__",
    "__proto__ 2026",
    "prototype",
  ])("%j no es un mes", (name) => {
    expect(periodFromSheetName(name, DEC_2026)).toEqual({ period: null, yearInferred: false });
  });

  it("acota nombres larguísimos sin fallar", () => {
    expect(periodFromSheetName("x".repeat(10_000) + " enero 2026", DEC_2026).period).toBeNull();
    expect(periodFromSheetName("Enero 2026 " + "x".repeat(10_000), DEC_2026).period).toEqual({
      year: 2026,
      month: 1,
    });
  });
});
