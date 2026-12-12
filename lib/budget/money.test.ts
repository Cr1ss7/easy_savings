import { describe, expect, it } from "vitest";

import {
  centsToDbAmount,
  dbAmountToCents,
  formatAmountInput,
  formatMoney,
  formatPercent,
  formatSignedMoney,
  parseMoneyInput,
} from "./money";

describe("conversión NUMERIC(12,2) ↔ centavos", () => {
  it.each([
    [63.57, 6357],
    [1059.65, 105965],
    ["1059.65", 105965],
    ["80", 8000],
    ["0.1", 10],
    [-13.57, -1357],
    ["-13.57", -1357],
    [9999999999.99, 999999999999],
  ])("%s → %i centavos", (input, cents) => {
    expect(dbAmountToCents(input)).toBe(cents);
  });

  it("conserva el campo en blanco como null", () => {
    expect(dbAmountToCents(null)).toBeNull();
    expect(centsToDbAmount(null)).toBeNull();
  });

  it.each([
    [6357, "63.57"],
    [8000, "80.00"],
    [5, "0.05"],
    [-1357, "-13.57"],
  ])("%i centavos → %s", (cents, text) => {
    expect(centsToDbAmount(cents)).toBe(text);
  });

  it("rechaza valores inválidos", () => {
    expect(() => dbAmountToCents("12,50")).toThrow();
    expect(() => centsToDbAmount(1.5)).toThrow();
  });
});

describe("formatMoney (es-SV, USD)", () => {
  it("formatea como en el Excel", () => {
    expect(formatMoney(113965)).toBe("$1,139.65");
    expect(formatMoney(-1357)).toBe("-$13.57");
    expect(formatMoney(null)).toBe("$0.00");
  });
});

describe("parseMoneyInput (lo que escribe el usuario)", () => {
  it.each([
    ["1,139.65", 113965],
    ["$1,139.65", 113965],
    ["1139.65", 113965],
    ["  80 ", 8000],
    ["63.57", 6357],
    ["-13.57", -1357],
    ["$-13.57", -1357],
    ["0.5", 50],
    [".5", 50],
    ["10.", 1000],
    ["1,000,000", 100000000],
    ["9999999999.99", 999999999999],
  ])("%s → %i centavos", (input, cents) => {
    expect(parseMoneyInput(input)).toEqual({ ok: true, value: cents });
  });

  it.each(["", "   ", "$", "-"])("vacío (%j) → null (campo en blanco)", (input) => {
    expect(parseMoneyInput(input)).toEqual({ ok: true, value: null });
  });

  it.each([
    "abc",
    "1.234",
    "12,34",
    "1,23,456",
    "1.139,65",
    "10000000000",
    "1e5",
    "--5",
    "5-",
    "0x10",
  ])("rechaza %j", (input) => {
    expect(parseMoneyInput(input).ok).toBe(false);
  });

  it("-0 se normaliza a 0", () => {
    expect(parseMoneyInput("-0.00")).toEqual({ ok: true, value: 0 });
  });
});

describe("formatPercent", () => {
  it("formatea proporciones y marca lo que no aplica", () => {
    expect(formatPercent(0.27)).toBe("27%");
    expect(formatPercent(0.2058)).toBe("20.6%");
    expect(formatPercent(null)).toBe("—");
  });
});

describe("formatAmountInput (texto editable del campo de monto)", () => {
  it.each([
    [null, ""],
    [0, "0.00"],
    [5, "0.05"],
    [8000, "80.00"],
    [113965, "1,139.65"],
    [-1357, "-13.57"],
    [999_999_999_999, "9,999,999,999.99"],
  ])("%s → %s", (cents, text) => {
    expect(formatAmountInput(cents)).toBe(text);
  });

  it("es el inverso exacto de parseMoneyInput", () => {
    for (const cents of [0, 1, 99, 100, 113965, -1357, 123_456_789, 999_999_999_999]) {
      expect(parseMoneyInput(formatAmountInput(cents))).toEqual({ ok: true, value: cents });
    }
  });
});

describe("formatSignedMoney", () => {
  it("antepone + a los positivos y deja igual cero y negativos", () => {
    expect(formatSignedMoney(4000)).toBe("+$40.00");
    expect(formatSignedMoney(0)).toBe("$0.00");
    expect(formatSignedMoney(-1357)).toMatch(/^-\$13\.57$/);
  });
});

describe("dbAmountToCents con sumas de reportes", () => {
  it("convierte exactamente sumas de hasta 13 dígitos enteros (300 partidas al máximo)", () => {
    // 300 × 9,999,999,999.99
    expect(dbAmountToCents("2999999999997.00")).toBe(299_999_999_999_700);
    expect(Number.isSafeInteger(dbAmountToCents("2999999999997.00"))).toBe(true);
  });

  it("rechaza montos con más de 13 dígitos enteros", () => {
    expect(() => dbAmountToCents("12345678901234.00")).toThrow();
  });
});
