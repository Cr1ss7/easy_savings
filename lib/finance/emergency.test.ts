import { describe, expect, it } from "vitest";

import {
  emergencyFund,
  MAX_TARGET_MONTHS,
  MIN_TARGET_MONTHS,
  type EmergencyInput,
} from "./emergency";

const base: EmergencyInput = {
  saved: 300000, // $3,000
  monthlyExpenses: 100000, // $1,000
  targetMonths: 6,
  monthlyContribution: 50000, // $500
};

describe("emergencyFund", () => {
  it("caso típico: $3,000 ahorrados, gasto $1,000, meta 6 meses, aporte $500", () => {
    expect(emergencyFund(base)).toEqual({
      monthsCovered: 3,
      target: 600000,
      missing: 300000,
      monthsToGoal: 6,
    });
  });

  it("meses cubiertos = ahorro / gasto (puede tener decimales)", () => {
    expect(emergencyFund({ ...base, saved: 250000 }).monthsCovered).toBe(2.5);
    expect(emergencyFund({ ...base, saved: 0 }).monthsCovered).toBe(0);
  });

  it("meta = gasto mensual × meses de meta", () => {
    expect(emergencyFund({ ...base, monthlyExpenses: 123457, targetMonths: 3 }).target).toBe(
      370371,
    );
  });

  it("meses para la meta se redondean hacia arriba", () => {
    // Faltan $3,000 con $700 al mes → 4.28… → 5 meses.
    expect(emergencyFund({ ...base, monthlyContribution: 70000 }).monthsToGoal).toBe(5);
    // Faltan $3,000 con $3,000 al mes → exactamente 1.
    expect(emergencyFund({ ...base, monthlyContribution: 300000 }).monthsToGoal).toBe(1);
    // Aporte de 1 centavo → un mes por centavo faltante.
    expect(emergencyFund({ ...base, monthlyContribution: 1 }).monthsToGoal).toBe(300000);
  });

  it("si ya llegó (o pasó) la meta: faltante 0 y 0 meses, aunque no aporte", () => {
    const reached = emergencyFund({ ...base, saved: 600000, monthlyContribution: 0 });
    expect(reached).toMatchObject({ missing: 0, monthsToGoal: 0, monthsCovered: 6 });
    const above = emergencyFund({ ...base, saved: 900000, monthlyContribution: 0 });
    expect(above).toMatchObject({ missing: 0, monthsToGoal: 0, monthsCovered: 9 });
  });

  it("el faltante nunca es negativo", () => {
    for (const saved of [0, 1, 599999, 600000, 600001, 10_000_000]) {
      expect(emergencyFund({ ...base, saved }).missing).toBeGreaterThanOrEqual(0);
    }
  });

  it("falta dinero y no hay aporte (0 o negativo) → monthsToGoal null", () => {
    expect(emergencyFund({ ...base, monthlyContribution: 0 }).monthsToGoal).toBeNull();
    expect(emergencyFund({ ...base, monthlyContribution: -5000 }).monthsToGoal).toBeNull();
  });

  it("gasto mensual 0 → monthsCovered null, meta 0, nada que juntar", () => {
    expect(emergencyFund({ ...base, monthlyExpenses: 0 })).toEqual({
      monthsCovered: null,
      target: 0,
      missing: 0,
      monthsToGoal: 0,
    });
  });

  it("gasto mensual negativo se trata como 0", () => {
    expect(emergencyFund({ ...base, monthlyExpenses: -100000 })).toMatchObject({
      monthsCovered: null,
      target: 0,
      missing: 0,
    });
  });

  it("ahorro negativo se trata como 0", () => {
    expect(emergencyFund({ ...base, saved: -50000 })).toEqual({
      monthsCovered: 0,
      target: 600000,
      missing: 600000,
      monthsToGoal: 12,
    });
  });

  it.each([
    [0, MIN_TARGET_MONTHS],
    [-5, MIN_TARGET_MONTHS],
    [Number.NaN, MIN_TARGET_MONTHS],
    [0.9, MIN_TARGET_MONTHS],
    [3.9, 3],
    [6, 6],
    [24, MAX_TARGET_MONTHS],
    [25, MAX_TARGET_MONTHS],
    [1000, MAX_TARGET_MONTHS],
    [Number.POSITIVE_INFINITY, MAX_TARGET_MONTHS],
  ])("meses de meta %d → se usan %i (limitado a [1, 24] y truncado)", (targetMonths, used) => {
    expect(MIN_TARGET_MONTHS).toBe(1);
    expect(MAX_TARGET_MONTHS).toBe(24);
    expect(emergencyFund({ ...base, targetMonths }).target).toBe(base.monthlyExpenses * used);
  });
});
