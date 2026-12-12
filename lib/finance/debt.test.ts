import { describe, expect, it } from "vitest";

import {
  formatDuration,
  MAX_DEBT_CENTS,
  MAX_MONTHS,
  MAX_RATE_BP,
  monthlyInterest,
  parseRateInput,
  simulateDebt,
  type DebtInput,
} from "./debt";

// ---------------------------------------------------------------------------
// Referencia independiente (BigInt): misma regla de negocio escrita de otra
// forma, para no comparar la implementación consigo misma.
//   interés = redondeo mitad-arriba(saldo × pb / 120,000)
//           = floor((2 × saldo × pb + 120,000) / 240,000)
// ---------------------------------------------------------------------------

type Reference = { months: number; interest: bigint; paid: bigint; last: bigint } | "too_long";

// tsconfig apunta a ES2017 (sin literales 123n): se usan llamadas a BigInt().
const ZERO = BigInt(0);
const TWO = BigInt(2);
const HALF_DENOMINATOR = BigInt(120_000);
const DOUBLE_DENOMINATOR = BigInt(240_000);

function referenceSimulation(balance: number, rateBp: number, payment: number): Reference {
  let remaining = BigInt(balance);
  const rate = BigInt(rateBp);
  const pay = BigInt(payment);
  let interestSum = ZERO;
  let paidSum = ZERO;
  let last = ZERO;
  let months = 0;
  while (remaining > ZERO) {
    if (months === MAX_MONTHS) return "too_long";
    const interest = (TWO * remaining * rate + HALF_DENOMINATOR) / DOUBLE_DENOMINATOR;
    const owed = remaining + interest;
    const thisPayment = owed < pay ? owed : pay;
    remaining = owed - thisPayment;
    interestSum += interest;
    paidSum += thisPayment;
    last = thisPayment;
    months += 1;
  }
  return { months, interest: interestSum, paid: paidSum, last };
}

/** Generador pseudoaleatorio con semilla (mulberry32): pruebas reproducibles. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// parseRateInput
// ---------------------------------------------------------------------------

describe("parseRateInput", () => {
  it.each([
    ["34.99", 3499],
    ["5", 500],
    ["0", 0],
    ["100", 10000],
    ["34.99%", 3499],
    [" 12.5 ", 1250],
    ["0.5", 50],
    ["7.05", 705],
    ["5 %", 500],
  ])("%j → %i puntos básicos", (raw, bp) => {
    expect(parseRateInput(raw)).toEqual({ ok: true, bp });
  });

  it.each(["", "   ", "%", "abc", "100.01", "101", "1.234", "-5", "34,99", "1e2", "5.", ".5"])(
    "rechaza %j",
    (raw) => {
      const parsed = parseRateInput(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(0);
    },
  );

  it("el máximo aceptado es exactamente 100% (MAX_RATE_BP)", () => {
    expect(parseRateInput("100.00")).toEqual({ ok: true, bp: MAX_RATE_BP });
  });
});

// ---------------------------------------------------------------------------
// monthlyInterest
// ---------------------------------------------------------------------------

describe("monthlyInterest", () => {
  it("$1,000.00 al 12% anual → $10.00 al mes (1% mensual)", () => {
    expect(monthlyInterest(100000, 1200)).toBe(1000);
  });

  it("tasa 0 → interés 0", () => {
    expect(monthlyInterest(123456, 0)).toBe(0);
  });

  it("redondea al centavo, mitad hacia arriba", () => {
    // 50 × 1200 / 120000 = 0.5 centavos → 1
    expect(monthlyInterest(50, 1200)).toBe(1);
    // 49 × 1200 / 120000 = 0.49 centavos → 0
    expect(monthlyInterest(49, 1200)).toBe(0);
    // 100050 × 1200 / 120000 = 1000.5 → 1001
    expect(monthlyInterest(100050, 1200)).toBe(1001);
    // 100049 × 1200 / 120000 = 1000.49 → 1000
    expect(monthlyInterest(100049, 1200)).toBe(1000);
    // 1 × 3499 / 120000 = 0.029 → 0
    expect(monthlyInterest(1, 3499)).toBe(0);
  });

  it("el caso más grande sigue siendo un entero exacto", () => {
    // 1,000,000,000 × 10,000 / 120,000 = 83,333,333.33 → 83,333,333
    const value = monthlyInterest(MAX_DEBT_CENTS, MAX_RATE_BP);
    expect(value).toBe(83_333_333);
    expect(Number.isSafeInteger(value)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// simulateDebt
// ---------------------------------------------------------------------------

describe("simulateDebt", () => {
  it("0% de interés: $1,200 pagando $100 → 12 meses, sin interés", () => {
    expect(simulateDebt({ balance: 120000, annualRateBp: 0, monthlyPayment: 10000 })).toEqual({
      ok: true,
      months: 12,
      totalInterest: 0,
      totalPaid: 120000,
      lastPayment: 10000,
    });
  });

  it("último pago menor que la cuota: $1,250 pagando $100 → 13 meses, último $50", () => {
    expect(simulateDebt({ balance: 125000, annualRateBp: 0, monthlyPayment: 10000 })).toEqual({
      ok: true,
      months: 13,
      totalInterest: 0,
      totalPaid: 125000,
      lastPayment: 5000,
    });
  });

  it("una cuota mayor que la deuda se paga en 1 mes (con su interés)", () => {
    // Interés del mes: 100000 × 1200 / 120000 = 1000 → se paga 101000.
    expect(simulateDebt({ balance: 100000, annualRateBp: 1200, monthlyPayment: 500000 })).toEqual({
      ok: true,
      months: 1,
      totalInterest: 1000,
      totalPaid: 101000,
      lastPayment: 101000,
    });
  });

  it("caso clásico: $1,000 al 12% anual pagando $100/mes coincide con la referencia", () => {
    const result = simulateDebt({ balance: 100000, annualRateBp: 1200, monthlyPayment: 10000 });
    const reference = referenceSimulation(100000, 1200, 10000);
    if (reference === "too_long") throw new Error("la referencia no debería exceder 600 meses");
    expect(result).toEqual({
      ok: true,
      months: reference.months,
      totalInterest: Number(reference.interest),
      totalPaid: Number(reference.paid),
      lastPayment: Number(reference.last),
    });
    // Cifras calculadas a mano (1% mensual sobre el saldo):
    // 10 pagos de $100 y un último pago menor; interés total ≈ $58.
    expect(result.ok && result.months).toBe(11);
    expect(result.ok && result.totalInterest).toBeGreaterThan(5500);
    expect(result.ok && result.totalInterest).toBeLessThan(6000);
  });

  it("tarjeta al 34.99% coincide con la referencia", () => {
    const input: DebtInput = { balance: 250000, annualRateBp: 3499, monthlyPayment: 15000 };
    const reference = referenceSimulation(input.balance, input.annualRateBp, input.monthlyPayment);
    if (reference === "too_long") throw new Error("la referencia no debería exceder 600 meses");
    expect(simulateDebt(input)).toEqual({
      ok: true,
      months: reference.months,
      totalInterest: Number(reference.interest),
      totalPaid: Number(reference.paid),
      lastPayment: Number(reference.last),
    });
  });

  it("cuota igual al interés del primer mes → payment_too_low con la cuota mínima", () => {
    // Interés del primer mes: $10.00 → mínimo $10.01.
    expect(simulateDebt({ balance: 100000, annualRateBp: 1200, monthlyPayment: 1000 })).toEqual({
      ok: false,
      reason: "payment_too_low",
      minimumPayment: 1001,
    });
  });

  it("cuota menor que el interés → payment_too_low", () => {
    const result = simulateDebt({ balance: 100000, annualRateBp: 1200, monthlyPayment: 1 });
    expect(result).toEqual({ ok: false, reason: "payment_too_low", minimumPayment: 1001 });
  });

  it("cuota apenas mayor que el interés en una deuda grande → too_long", () => {
    // $10M al 1% anual: interés del primer mes 833,333 centavos; pagar 1 centavo
    // más tardaría miles de meses.
    const balance = MAX_DEBT_CENTS;
    const rate = 100;
    const payment = monthlyInterest(balance, rate) + 1;
    expect(payment).toBe(833_334);
    expect(simulateDebt({ balance, annualRateBp: rate, monthlyPayment: payment })).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("el tope es exactamente 600 meses (50 años)", () => {
    expect(MAX_MONTHS).toBe(600);
    const exact = simulateDebt({ balance: 60000, annualRateBp: 0, monthlyPayment: 100 });
    expect(exact).toEqual({
      ok: true,
      months: 600,
      totalInterest: 0,
      totalPaid: 60000,
      lastPayment: 100,
    });
    expect(simulateDebt({ balance: 60001, annualRateBp: 0, monthlyPayment: 100 })).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("acepta los máximos exactos (deuda $10M y tasa 100%)", () => {
    const result = simulateDebt({
      balance: MAX_DEBT_CENTS,
      annualRateBp: MAX_RATE_BP,
      monthlyPayment: MAX_DEBT_CENTS,
    });
    expect(result.ok).toBe(true);
  });

  const valid: DebtInput = { balance: 100000, annualRateBp: 1200, monthlyPayment: 10000 };
  it.each<[string, Partial<DebtInput>]>([
    ["saldo 0", { balance: 0 }],
    ["saldo negativo", { balance: -100 }],
    ["saldo con fracción de centavo", { balance: 100.5 }],
    ["saldo mayor que MAX_DEBT_CENTS", { balance: MAX_DEBT_CENTS + 1 }],
    ["saldo NaN", { balance: Number.NaN }],
    ["saldo infinito", { balance: Number.POSITIVE_INFINITY }],
    ["tasa negativa", { annualRateBp: -1 }],
    ["tasa mayor que 100%", { annualRateBp: MAX_RATE_BP + 1 }],
    ["tasa no entera", { annualRateBp: 12.5 }],
    ["tasa NaN", { annualRateBp: Number.NaN }],
    ["cuota 0", { monthlyPayment: 0 }],
    ["cuota negativa", { monthlyPayment: -10000 }],
    ["cuota con fracción de centavo", { monthlyPayment: 10000.5 }],
    ["cuota fuera de rango seguro", { monthlyPayment: Number.MAX_SAFE_INTEGER + 1 }],
  ])("datos inválidos (%s) → invalid", (_label, patch) => {
    expect(simulateDebt({ ...valid, ...patch })).toEqual({ ok: false, reason: "invalid" });
  });

  it("invariantes en 300 casos aleatorios (con semilla) y coincidencia con la referencia", () => {
    const random = seeded(20261207);
    const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
    let okCount = 0;
    for (let i = 0; i < 300; i++) {
      const balance = int(1, MAX_DEBT_CENTS);
      const annualRateBp = int(0, MAX_RATE_BP);
      const minimum = monthlyInterest(balance, annualRateBp) + 1;
      // Cuotas entre el mínimo y ~el saldo completo (varias escalas).
      const monthlyPayment = Math.min(
        Number.MAX_SAFE_INTEGER,
        minimum + int(0, Math.max(1, Math.floor(balance / int(1, 400)))),
      );
      const result = simulateDebt({ balance, annualRateBp, monthlyPayment });
      const reference = referenceSimulation(balance, annualRateBp, monthlyPayment);

      if (reference === "too_long") {
        expect(result).toEqual({ ok: false, reason: "too_long" });
        continue;
      }
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      okCount++;
      expect(result.months).toBe(reference.months);
      expect(BigInt(result.totalInterest)).toBe(reference.interest);
      expect(BigInt(result.totalPaid)).toBe(reference.paid);
      expect(BigInt(result.lastPayment)).toBe(reference.last);

      expect(result.totalPaid).toBe(balance + result.totalInterest);
      expect(result.lastPayment).toBeLessThanOrEqual(monthlyPayment);
      expect(result.lastPayment).toBeGreaterThan(0);
      expect(result.months).toBeGreaterThanOrEqual(1);
      expect(result.months).toBeLessThanOrEqual(MAX_MONTHS);
      for (const value of [
        result.months,
        result.totalInterest,
        result.totalPaid,
        result.lastPayment,
      ]) {
        expect(Number.isSafeInteger(value)).toBe(true);
      }
    }
    // El generador debe producir sobre todo casos que terminan (si no, la prueba no sirve).
    expect(okCount).toBeGreaterThan(100);
  });
});

// ---------------------------------------------------------------------------
// formatDuration
// ---------------------------------------------------------------------------

describe("formatDuration", () => {
  it.each([
    [0, "0 meses"],
    [1, "1 mes"],
    [2, "2 meses"],
    [11, "11 meses"],
    [12, "1 año"],
    [13, "1 año y 1 mes"],
    [24, "2 años"],
    [27, "2 años y 3 meses"],
    [600, "50 años"],
  ])("%i → %j", (months, text) => {
    expect(formatDuration(months)).toBe(text);
  });
});
