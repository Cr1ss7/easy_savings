import "server-only";

import * as XLSX from "xlsx";

import type { BudgetDetail } from "@/lib/domain/types";
import { buildBudgetSheet, sheetNameFor } from "@/lib/excel/export-layout";
import { MONEY_FORMAT } from "@/lib/excel/layout";

/**
 * Genera el .xlsx (una hoja por mes) con SheetJS en el servidor.
 *
 *  - Los nombres del usuario se escriben SIEMPRE como celdas de texto (t: "s"):
 *    un nombre como "=HYPERLINK(...)" se guarda como texto y Excel no lo evalúa.
 *  - Las únicas fórmulas son las que construye la app (sumas y restas entre
 *    celdas), cada una con su valor ya calculado.
 *  - Sin propiedades del documento (autor, empresa…): no se filtran metadatos.
 */

const COLUMN_WIDTHS = [2, 32, 15, 15, 15, 3, 32, 15, 15, 15];

export function budgetWorkbook(details: BudgetDetail[]): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();

  for (const detail of details) {
    const sheet = buildBudgetSheet(detail);
    const worksheet: XLSX.WorkSheet = {};
    for (const [position, cell] of sheet.cells) {
      const [r, c] = position.split(":").map(Number);
      const address = XLSX.utils.encode_cell({ r, c });
      if (cell.kind === "money") {
        if (cell.value === null && !cell.formula) continue; // campo en blanco
        const amount = typeof cell.value === "number" ? cell.value / 100 : 0;
        worksheet[address] = cell.formula
          ? { t: "n", v: amount, z: MONEY_FORMAT, f: cell.formula }
          : { t: "n", v: amount, z: MONEY_FORMAT };
      } else {
        worksheet[address] = { t: "s", v: String(cell.value ?? "") };
      }
    }
    worksheet["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(sheet.rows - 1, 0), c: Math.max(sheet.cols - 1, 0) },
    });
    worksheet["!cols"] = COLUMN_WIDTHS.map((wch) => ({ wch }));

    let name = sheetNameFor(detail);
    for (let n = 2; used.has(name); n++) name = `${sheetNameFor(detail).slice(0, 27)} (${n})`;
    used.add(name);
    XLSX.utils.book_append_sheet(workbook, worksheet, name);
  }

  return XLSX.write(workbook, { type: "array", bookType: "xlsx", compression: true });
}
