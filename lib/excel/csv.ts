import { centsToDbAmount } from "@/lib/budget/money";
import type { BudgetDetail } from "@/lib/domain/types";
import { buildBudgetSheet, cellAt } from "@/lib/excel/export-layout";

/**
 * Exportación CSV de un mes, con la misma estructura (posiciones) que la hoja
 * de Excel. Los importes van como decimales simples ("1059.65").
 *
 * Inyección de fórmulas (CSV injection, OWASP): un nombre como
 * `=HYPERLINK(...)` se ejecutaría como fórmula al abrir el CSV en Excel. Todo
 * texto que empiece por un carácter que dispara fórmulas se prefija con un
 * apóstrofo, que Excel muestra como texto literal.
 */

// = + - @ TAB CR y sus variantes de ancho completo (las interpretan algunas hojas de cálculo).
const FORMULA_TRIGGERS = new Set([
  0x3d, 0x2b, 0x2d, 0x40, 0x09, 0x0d, 0xff1d, 0xff0b, 0xff0d, 0xff20,
]);

const BOM = String.fromCharCode(0xfeff);

export function neutralizeFormula(text: string): string {
  const first = text.codePointAt(0);
  return first !== undefined && FORMULA_TRIGGERS.has(first) ? `'${text}` : text;
}

/**
 * Entrecomilla si hace falta. También con `;` y tabulador: en configuraciones
 * regionales con coma decimal (es-ES, es-CO…) Excel separa columnas por `;`, y
 * `x;=1+1` sin comillas dejaría una celda que empieza por `=` (fórmula).
 */
export function csvField(text: string): string {
  return /[",;\t\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function budgetCsv(detail: BudgetDetail): string {
  const sheet = buildBudgetSheet(detail);
  const lines: string[] = [];
  for (let row = 0; row < sheet.rows; row++) {
    const fields: string[] = [];
    for (let col = 0; col < sheet.cols; col++) {
      const cell = cellAt(sheet, row, col);
      if (!cell || cell.value === null) {
        fields.push("");
      } else if (cell.kind === "money") {
        // Número generado por la app: nunca es texto del usuario.
        fields.push(centsToDbAmount(cell.value as number) ?? "");
      } else {
        fields.push(csvField(neutralizeFormula(String(cell.value))));
      }
    }
    lines.push(fields.join(","));
  }
  // BOM: Excel detecta UTF-8 (tildes y ñ) al abrir con doble clic.
  return BOM + lines.join("\r\n") + "\r\n";
}
