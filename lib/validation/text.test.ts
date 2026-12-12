import { describe, expect, it } from "vitest";

import {
  hasControlChars,
  isControlChar,
  MAX_NAME_LENGTH,
  nameKey,
  sanitizeName,
} from "@/lib/validation/text";

/**
 * Caracteres invisibles o de control: se construyen con su código numérico
 * (nunca como literales en el código fuente).
 */
const ch = (...codes: number[]) => String.fromCharCode(...codes);
const NUL = ch(0x00);
const TAB = ch(0x09);
const LF = ch(0x0a);
const CR = ch(0x0d);
const ESC = ch(0x1b);
const DEL = ch(0x7f);
const NEL = ch(0x85); // C1
const CSI = ch(0x9b); // C1
const ZWSP = ch(0x200b);
const ZWJ = ch(0x200d);
const RLO = ch(0x202e); // "Trojan Source"
const LRI = ch(0x2066);
const PDI = ch(0x2069);
const WJ = ch(0x2060);
const LSEP = ch(0x2028);
const PSEP = ch(0x2029);
const BOM = ch(0xfeff);
const ACUTE = ch(0x0301); // tilde combinable
const E_ACUTE = ch(0x00e9); // "é" precompuesta
const EMOJI = String.fromCodePoint(0x1f600); // par sustituto (2 unidades UTF-16)

describe("isControlChar", () => {
  it("detecta C0, DEL y C1", () => {
    for (const code of [0x00, 0x01, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9f]) {
      expect(isControlChar(code), `0x${code.toString(16)}`).toBe(true);
    }
  });

  it("detecta separadores de línea, bidi, ancho cero y BOM", () => {
    const codes = [
      0x2028, 0x2029, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d,
      0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff,
    ];
    for (const code of codes) expect(isControlChar(code), `0x${code.toString(16)}`).toBe(true);
  });

  it("no marca caracteres visibles ni los vecinos de los rangos", () => {
    const codes = [
      0x20, 0x41, 0x7e, 0xa0, 0xe9, 0xf1, 0x20ac, 0x200a, 0x2010, 0x2027, 0x202f, 0x2065, 0x206a,
      0xfefe, 0xff1d, 0x1f600,
    ];
    for (const code of codes) expect(isControlChar(code), `0x${code.toString(16)}`).toBe(false);
  });
});

describe("hasControlChars", () => {
  it("encuentra el carácter en cualquier posición", () => {
    for (const bad of [NUL, ESC, DEL, NEL, CSI, RLO, LRI, ZWSP, BOM, LSEP, PSEP, TAB, LF, CR]) {
      expect(hasControlChars(`a${bad}b`)).toBe(true);
      expect(hasControlChars(`${bad}ab`)).toBe(true);
      expect(hasControlChars(`ab${bad}`)).toBe(true);
    }
  });

  it("acepta texto normal con tildes, ñ, € y emojis", () => {
    for (const ok of ["", "Alimentación", "Año nuevo", "€ 100", `Fiesta ${EMOJI}`, "a b"]) {
      expect(hasControlChars(ok)).toBe(false);
    }
  });
});

describe("sanitizeName", () => {
  it("convierte saltos de línea, tabuladores y separadores en espacios", () => {
    expect(sanitizeName(`Hipoteca${LF}o${TAB}alquiler${CR}${LF}x${LSEP}y${PSEP}z`)).toEqual({
      value: "Hipoteca o alquiler x y z",
      stripped: false,
      truncated: false,
    });
  });

  it("quita los invisibles y lo indica con stripped", () => {
    const result = sanitizeName(`${BOM}Ali${ZWSP}men${RLO}tos${LRI}${PDI}${WJ}${ZWJ}${NUL}${DEL}`);
    expect(result).toEqual({ value: "Alimentos", stripped: true, truncated: false });
    expect(hasControlChars(result.value)).toBe(false);
  });

  it("quita C0 y C1 que no son espacios", () => {
    expect(sanitizeName(`a${ESC}b${NEL}c${CSI}d`)).toEqual({
      value: "abcd",
      stripped: true,
      truncated: false,
    });
  });

  it("normaliza a NFC", () => {
    const { value } = sanitizeName(`Alimentacio${ACUTE}n`);
    expect(value).toBe(`Alimentaci${ch(0xf3)}n`);
    expect(value).toHaveLength(12);
    expect(sanitizeName(`Cafe${ACUTE}`).value).toBe(`Caf${E_ACUTE}`);
    expect(sanitizeName(`Cafe${ACUTE}`).value).toHaveLength(4);
  });

  // BUG (lib/validation/text.ts, sanitizeName): la normalización NFC se hace ANTES
  // de quitar los invisibles; si uno separa la letra de su tilde combinable, el
  // resultado queda en NFD ("e" + U+0301) aunque la función promete NFC.
  it("el resultado queda en NFC aunque un invisible separe letra y tilde", () => {
    const { value, stripped } = sanitizeName(`Caf${"e"}${ZWSP}${ACUTE}`);
    expect(stripped).toBe(true);
    expect(value).toBe(value.normalize("NFC"));
    expect(value).toBe(`Caf${E_ACUTE}`);
  });

  it("colapsa espacios y recorta los extremos", () => {
    expect(sanitizeName("   Comida    y   bebida   ").value).toBe("Comida y bebida");
    expect(sanitizeName(`${ch(0xa0)}Gas${ch(0xa0)}${ch(0xa0)}natural `).value).toBe("Gas natural");
  });

  it("un nombre solo con invisibles o espacios queda vacío", () => {
    expect(sanitizeName(`${ZWSP}${BOM}`)).toEqual({ value: "", stripped: true, truncated: false });
    expect(sanitizeName(`  ${TAB}${LF} `)).toEqual({
      value: "",
      stripped: false,
      truncated: false,
    });
  });

  it("no cambia un nombre de exactamente 80 caracteres", () => {
    const name = "a".repeat(MAX_NAME_LENGTH);
    expect(sanitizeName(name)).toEqual({ value: name, stripped: false, truncated: false });
  });

  it("recorta a 80 unidades UTF-16", () => {
    const result = sanitizeName("b".repeat(200));
    expect(result).toEqual({ value: "b".repeat(80), stripped: false, truncated: true });
  });

  it("nunca parte un emoji (par sustituto) al recortar", () => {
    const result = sanitizeName("a".repeat(79) + EMOJI);
    expect(result.truncated).toBe(true);
    expect(result.value.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(result.value).toBe("a".repeat(79));
    // Sin sustitutos sueltos: es UTF-16 bien formado.
    expect(result.value.isWellFormed()).toBe(true);

    const emojis = sanitizeName(EMOJI.repeat(50)); // 100 unidades
    expect(emojis.value).toBe(EMOJI.repeat(40));
    expect(emojis.value.isWellFormed()).toBe(true);

    const mixed = sanitizeName("a" + EMOJI.repeat(45));
    expect(mixed.value.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(mixed.value.isWellFormed()).toBe(true);
    expect(mixed.value).toBe("a" + EMOJI.repeat(39));
  });

  it("recorta después de limpiar (los invisibles no cuentan) y sin espacio final", () => {
    const result = sanitizeName(ZWSP.repeat(100) + "c".repeat(79) + " d");
    expect(result.value).toBe("c".repeat(79));
    expect(result.stripped).toBe(true);
    expect(result.truncated).toBe(true);
  });
});

describe("nameKey", () => {
  it("ignora tildes, mayúsculas y espacios", () => {
    expect(nameKey("  Alimentación ")).toBe("alimentacion");
    expect(nameKey("ALIMENTACION")).toBe("alimentacion");
    expect(nameKey(`Alimentacio${ACUTE}n`)).toBe("alimentacion");
    expect(nameKey("Costo   Previsto")).toBe("costo previsto");
    expect(nameKey(`Cafe${ACUTE}`)).toBe(nameKey(`Caf${E_ACUTE}`));
    expect(nameKey("Año Nuevo")).toBe("ano nuevo");
    expect(nameKey(`Ingresos${TAB}mensuales${LF}previstos`)).toBe("ingresos mensuales previstos");
  });

  it("distingue nombres realmente distintos", () => {
    expect(nameKey("Comida")).not.toBe(nameKey("Comidas"));
    expect(nameKey("Salud")).not.toBe(nameKey("Salud 2"));
  });
});
