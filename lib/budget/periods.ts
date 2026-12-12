/**
 * Utilidades de periodos (mes + año). Módulo puro, usable en servidor y cliente.
 */

export interface Period {
  year: number;
  month: number;
}

export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

export const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

/** Zona horaria de la usuaria (El Salvador, UTC−6 sin horario de verano). */
export const APP_TIME_ZONE = "America/El_Salvador";

export function isValidPeriod({ year, month }: Period): boolean {
  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    year >= MIN_YEAR &&
    year <= MAX_YEAR &&
    month >= 1 &&
    month <= 12
  );
}

/** "Diciembre 2026" */
export function formatPeriod({ year, month }: Period): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** Ruta del editor de un mes: /presupuesto/2026/12 */
export function periodPath({ year, month }: Period): string {
  return `/presupuesto/${year}/${month}`;
}

/** Parámetro de URL "2026-12" (siempre con 2 dígitos de mes). */
export function periodParam({ year, month }: Period): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Lee un parámetro de URL "AAAA-MM" (entrada NO confiable). Devuelve null si
 * falta, viene repetido o no es un periodo válido.
 */
export function parsePeriodParam(value: string | string[] | undefined): Period | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return null;
  const period = { year: Number(match[1]), month: Number(match[2]) };
  return isValidPeriod(period) ? period : null;
}

/** Negativo si a es anterior a b, 0 si son iguales, positivo si es posterior. */
export function comparePeriods(a: Period, b: Period): number {
  return a.year - b.year || a.month - b.month;
}

export function nextPeriod({ year, month }: Period): Period {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

export function previousPeriod({ year, month }: Period): Period {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** Mes actual en la zona horaria de la app (no en la del servidor, que es UTC). */
export function currentPeriod(now = new Date(), timeZone = APP_TIME_ZONE): Period {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month") };
}
