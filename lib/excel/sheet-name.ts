import { MAX_YEAR, MIN_YEAR, type Period } from "@/lib/budget/periods";
import { nameKey } from "@/lib/validation/text";

/**
 * Deduce el mes de una hoja a partir de su nombre: "Diciembre 2025",
 * "dic-25", "Enero", "2026-01", "01/2026", "December 2025"… Módulo puro.
 */

const MONTH_TOKENS = new Map<string, number>();
const MONTH_WORDS: string[][] = [
  ["enero", "ene", "january", "jan"],
  ["febrero", "feb", "february"],
  ["marzo", "mar", "march"],
  ["abril", "abr", "april", "apr"],
  ["mayo", "may"],
  ["junio", "jun", "june"],
  ["julio", "jul", "july"],
  ["agosto", "ago", "august", "aug"],
  ["septiembre", "setiembre", "sep", "sept", "set", "september"],
  ["octubre", "oct", "october"],
  ["noviembre", "nov", "november"],
  ["diciembre", "dic", "december", "dec"],
];
MONTH_WORDS.forEach((words, index) => {
  for (const word of words) MONTH_TOKENS.set(word, index + 1);
});

export interface SheetPeriod {
  period: Period | null;
  yearInferred: boolean;
}

const validYear = (year: number) => year >= MIN_YEAR && year <= MAX_YEAR;

/**
 * @param today mes actual: si el nombre no trae año, se usa el año en curso, o
 *   el anterior si ese mes todavía no ha llegado (las hojas suelen ser pasadas).
 */
export function periodFromSheetName(name: string, today: Period): SheetPeriod {
  const key = nameKey(name).slice(0, 60);

  // Formatos numéricos: 2026-01, 2026/1, 01-2026, 1.2026
  const ym = /^(\d{4})\s*[-_/. ]\s*(\d{1,2})$/.exec(key);
  if (ym) return numeric(Number(ym[1]), Number(ym[2]));
  const my = /^(\d{1,2})\s*[-_/. ]\s*(\d{4})$/.exec(key);
  if (my) return numeric(Number(my[2]), Number(my[1]));

  // Palabras: separa letras de números ("dic2025" → "dic", "2025").
  const tokens = key
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  let month: number | null = null;
  let year: number | null = null;
  let shortYear: number | null = null;
  for (const token of tokens) {
    if (month === null && MONTH_TOKENS.has(token)) {
      month = MONTH_TOKENS.get(token)!;
    } else if (/^\d{4}$/.test(token) && year === null) {
      year = Number(token);
    } else if (/^\d{2}$/.test(token) && shortYear === null) {
      shortYear = 2000 + Number(token);
    }
  }
  if (month === null) return { period: null, yearInferred: false };

  const explicit = year ?? shortYear;
  if (explicit !== null) {
    return validYear(explicit)
      ? { period: { year: explicit, month }, yearInferred: false }
      : { period: null, yearInferred: false };
  }
  const inferred = month > today.month ? today.year - 1 : today.year;
  return validYear(inferred)
    ? { period: { year: inferred, month }, yearInferred: true }
    : { period: null, yearInferred: false };
}

function numeric(year: number, month: number): SheetPeriod {
  if (!validYear(year) || month < 1 || month > 12) return { period: null, yearInferred: false };
  return { period: { year, month }, yearInferred: false };
}
