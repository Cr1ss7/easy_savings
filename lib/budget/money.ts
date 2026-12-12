import type { Cents } from "@/lib/domain/types";

/**
 * Conversión exacta entre NUMERIC(12,2) de la base de datos y centavos enteros.
 * Nunca se hacen cálculos con decimales en coma flotante.
 */

// Hasta 13 dígitos enteros: una columna NUMERIC(12,2) tiene como máximo 10, pero
// las SUMAS de los reportes (máx. 300 partidas por mes) pueden llegar a 13. En
// centavos sigue siendo un entero exacto (se comprueba con isSafeInteger).
const DB_AMOUNT_RE = /^(-)?(\d{1,13})(?:\.(\d{1,2}))?$/;

/** NUMERIC de la BD (llega como number o string) → centavos. null se conserva. */
export function dbAmountToCents(value: number | string | null | undefined): Cents | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Monto inválido: ${value}`);
    // Los valores de la BD tienen como máximo 2 decimales, así que el redondeo
    // corrige el error de representación binaria (p. ej. 63.57 * 100).
    return Math.round(value * 100);
  }
  const match = DB_AMOUNT_RE.exec(value.trim());
  if (!match) throw new Error(`Monto inválido: ${value}`);
  const [, sign, intPart, decPart = ""] = match;
  const cents = Number(intPart) * 100 + Number(decPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new Error(`Monto fuera de rango: ${value}`);
  return sign ? -cents : cents;
}

/** Centavos → string decimal exacto para enviar a NUMERIC(12,2). */
export function centsToDbAmount(cents: Cents | null | undefined): string | null {
  if (cents === null || cents === undefined) return null;
  if (!Number.isSafeInteger(cents)) throw new Error(`Centavos inválidos: ${cents}`);
  const abs = Math.abs(cents);
  const value = `${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return cents < 0 ? `-${value}` : value;
}

/** Máximo que cabe en NUMERIC(12,2): 9,999,999,999.99 */
export const MAX_AMOUNT_CENTS = 999_999_999_999;

export type ParsedMoney = { ok: true; value: Cents | null } | { ok: false; error: string };

// Opcional "-", opcional "$", dígitos con o sin separador de miles (",") y hasta
// 2 decimales con ".". Formato es-SV / USD: 1,139.65
const MONEY_INPUT_RE = /^(-)?\$?(?:(\d{1,3}(?:,\d{3})+)|(\d+))?(?:\.(\d{0,2}))?$/;

/**
 * Convierte lo que escribe el usuario en centavos exactos (sin coma flotante).
 * Vacío → null (campo en blanco, cuenta como 0). Acepta "$1,139.65", "1139.65",
 * "-13.57", "80", ".5". Rechaza más de 2 decimales y formatos ambiguos.
 */
export function parseMoneyInput(raw: string): ParsedMoney {
  const text = raw.replace(/\s+/g, "").replace(/^\$-/, "-$");
  if (text === "" || text === "-" || text === "$") return { ok: true, value: null };

  const match = MONEY_INPUT_RE.exec(text);
  if (!match) {
    return { ok: false, error: "Escribe un monto válido, por ejemplo 1,139.65" };
  }
  const [, sign, grouped, plain, decimals] = match;
  const intDigits = (grouped ?? plain ?? "").replace(/,/g, "");
  if (intDigits === "" && (decimals === undefined || decimals === "")) {
    return { ok: false, error: "Escribe un monto válido, por ejemplo 1,139.65" };
  }
  if (intDigits.length > 10) return { ok: false, error: "El monto es demasiado grande." };

  const cents = Number(intDigits || "0") * 100 + Number((decimals ?? "").padEnd(2, "0"));
  if (cents > MAX_AMOUNT_CENTS) return { ok: false, error: "El monto es demasiado grande." };
  return { ok: true, value: sign && cents !== 0 ? -cents : cents };
}

/**
 * Centavos → texto editable en un campo de monto, sin símbolo: 113965 → "1,139.65".
 * null → "" (campo en blanco). Es exactamente el formato que acepta parseMoneyInput.
 */
export function formatAmountInput(cents: Cents | null): string {
  if (cents === null) return "";
  if (!Number.isSafeInteger(cents)) throw new Error(`Centavos inválidos: ${cents}`);
  const abs = Math.abs(cents);
  const int = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}${int}.${String(abs % 100).padStart(2, "0")}`;
}

/** Como formatMoney pero con "+" delante de los positivos: +$40.00 / -$13.57 / $0.00 */
export function formatSignedMoney(cents: Cents, currency = "USD", locale = "es-SV"): string {
  const text = formatMoney(cents, currency, locale);
  return cents > 0 ? `+${text}` : text;
}

const percentFormatter = new Intl.NumberFormat("es-SV", {
  style: "percent",
  maximumFractionDigits: 1,
});

/** 0.27 → "27%"; null → "—" (no aplica, p. ej. división entre 0). */
export function formatPercent(ratio: number | null): string {
  return ratio === null || !Number.isFinite(ratio) ? "—" : percentFormatter.format(ratio);
}

const formatters = new Map<string, Intl.NumberFormat>();

/** Formato de moneda. Por defecto USD con locale es-SV → $1,139.65 */
export function formatMoney(cents: Cents | null, currency = "USD", locale = "es-SV"): string {
  const key = `${locale}|${currency}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    formatters.set(key, fmt);
  }
  // División solo para mostrar (no se usa en cálculos).
  return fmt.format((cents ?? 0) / 100);
}
