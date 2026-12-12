import { describe, expect, it } from "vitest";

import {
  parsePeriodParam,
  periodParam,
  APP_TIME_ZONE,
  comparePeriods,
  currentPeriod,
  formatPeriod,
  isValidPeriod,
  MAX_YEAR,
  MIN_YEAR,
  nextPeriod,
  periodPath,
  previousPeriod,
} from "./periods";

describe("formato de periodos", () => {
  it("formatPeriod usa el nombre del mes en español", () => {
    expect(formatPeriod({ year: 2026, month: 12 })).toBe("Diciembre 2026");
    expect(formatPeriod({ year: 2027, month: 1 })).toBe("Enero 2027");
  });

  it("periodPath arma la ruta del editor", () => {
    expect(periodPath({ year: 2026, month: 12 })).toBe("/presupuesto/2026/12");
    expect(periodPath({ year: 2027, month: 1 })).toBe("/presupuesto/2027/1");
  });
});

describe("navegación entre meses", () => {
  it("nextPeriod avanza un mes y cruza el cambio de año", () => {
    expect(nextPeriod({ year: 2026, month: 5 })).toEqual({ year: 2026, month: 6 });
    expect(nextPeriod({ year: 2026, month: 12 })).toEqual({ year: 2027, month: 1 });
  });

  it("previousPeriod retrocede un mes y cruza el cambio de año", () => {
    expect(previousPeriod({ year: 2026, month: 6 })).toEqual({ year: 2026, month: 5 });
    expect(previousPeriod({ year: 2027, month: 1 })).toEqual({ year: 2026, month: 12 });
  });

  it("next y previous son inversos", () => {
    const period = { year: 2026, month: 12 };
    expect(previousPeriod(nextPeriod(period))).toEqual(period);
    expect(nextPeriod(previousPeriod(period))).toEqual(period);
  });

  it("comparePeriods ordena por año y luego por mes", () => {
    expect(comparePeriods({ year: 2026, month: 12 }, { year: 2027, month: 1 })).toBeLessThan(0);
    expect(comparePeriods({ year: 2027, month: 1 }, { year: 2026, month: 12 })).toBeGreaterThan(0);
    expect(comparePeriods({ year: 2026, month: 3 }, { year: 2026, month: 3 })).toBe(0);
    expect(comparePeriods({ year: 2026, month: 2 }, { year: 2026, month: 11 })).toBeLessThan(0);
  });
});

describe("isValidPeriod (mismos límites que el CHECK de la BD)", () => {
  it.each([
    [MIN_YEAR, 1],
    [MAX_YEAR, 12],
    [2026, 12],
  ])("acepta %i/%i", (year, month) => {
    expect(isValidPeriod({ year, month })).toBe(true);
  });

  it.each([
    [MIN_YEAR - 1, 1],
    [MAX_YEAR + 1, 1],
    [2026, 0],
    [2026, 13],
    [2026.5, 1],
    [2026, 1.5],
    [Number.NaN, 1],
    [2026, Number.POSITIVE_INFINITY],
  ])("rechaza %s/%s", (year, month) => {
    expect(isValidPeriod({ year, month })).toBe(false);
  });
});

describe("currentPeriod (zona horaria de la app, no la del servidor)", () => {
  it("usa America/El_Salvador por defecto", () => {
    expect(APP_TIME_ZONE).toBe("America/El_Salvador");
  });

  it("el 1 de enero a las 03:00 UTC todavía es diciembre en El Salvador (UTC−6)", () => {
    expect(currentPeriod(new Date("2027-01-01T03:00:00Z"))).toEqual({ year: 2026, month: 12 });
  });

  it("a las 06:00 UTC ya es enero en El Salvador", () => {
    expect(currentPeriod(new Date("2027-01-01T06:00:00Z"))).toEqual({ year: 2027, month: 1 });
  });

  it("respeta otra zona horaria si se indica", () => {
    expect(currentPeriod(new Date("2027-01-01T03:00:00Z"), "UTC")).toEqual({
      year: 2027,
      month: 1,
    });
  });
});

describe("periodParam / parsePeriodParam (parámetro ?mes=AAAA-MM)", () => {
  it("formatea con mes de 2 dígitos y es reversible", () => {
    expect(periodParam({ year: 2026, month: 3 })).toBe("2026-03");
    expect(parsePeriodParam("2026-03")).toEqual({ year: 2026, month: 3 });
    expect(parsePeriodParam(periodParam({ year: 2026, month: 12 }))).toEqual({
      year: 2026,
      month: 12,
    });
  });

  it.each([
    undefined,
    "",
    "2026-3",
    "2026-13",
    "2026-00",
    "1999-12",
    "2101-01",
    "2026-12-01",
    " 2026-12",
    "2026-12'; drop table budgets;--",
  ])("rechaza %j", (value) => {
    expect(parsePeriodParam(value)).toBeNull();
  });

  it("rechaza parámetros repetidos (?mes=a&mes=b)", () => {
    expect(parsePeriodParam(["2026-12", "2026-11"])).toBeNull();
  });
});
