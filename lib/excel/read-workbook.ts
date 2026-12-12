import type { Period } from "@/lib/budget/periods";
import { IMPORT_LIMITS } from "@/lib/excel/layout";
import { parseBudgetGrid } from "@/lib/excel/parse-sheet";
import { periodFromSheetName } from "@/lib/excel/sheet-name";
import type { Grid, ParsedSheet } from "@/lib/excel/types";

/**
 * Lee un .xlsx y analiza cada hoja como un mes.
 *
 * Se ejecuta en el NAVEGADOR: el archivo (binario no confiable) nunca se sube al
 * servidor. Al servidor solo llegan los datos ya extraídos, uno o varios meses
 * en JSON, que allí se vuelven a validar con Zod como cualquier entrada.
 *
 * Defensas al leer:
 *  - Tamaño máximo y firma ZIP ("PK\x03\x04"): solo se aceptan libros .xlsx,
 *    no otros formatos que la librería sabe leer (HTML, XML, CSV…).
 *  - Sin fórmulas, estilos, HTML ni macros (bookVBA: false); se leen solo los
 *    valores calculados. Nada del archivo se ejecuta.
 *  - Filas y columnas acotadas por hoja, y número de hojas acotado.
 */

export type ReadWorkbookResult =
  { ok: true; sheets: ParsedSheet[]; skippedSheets: number } | { ok: false; error: string };

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

export function isZipFile(bytes: Uint8Array): boolean {
  return ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export async function readBudgetWorkbook(
  buffer: ArrayBuffer,
  today: Period,
): Promise<ReadWorkbookResult> {
  if (buffer.byteLength === 0) return { ok: false, error: "El archivo está vacío." };
  if (buffer.byteLength > IMPORT_LIMITS.maxFileBytes) {
    return { ok: false, error: "El archivo pesa más de 5 MB." };
  }
  const bytes = new Uint8Array(buffer);
  if (!isZipFile(bytes)) {
    return { ok: false, error: "El archivo no es un libro de Excel (.xlsx)." };
  }

  // Carga diferida: la librería (≈1 MB) solo se descarga al importar.
  const XLSX = await import("xlsx");

  let workbook: import("xlsx").WorkBook;
  try {
    workbook = XLSX.read(bytes, {
      type: "array",
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellText: false,
      cellStyles: false,
      cellDates: false,
      cellNF: false,
      sheetStubs: false,
      bookVBA: false,
      bookFiles: false,
      bookDeps: false,
      bookProps: false,
      sheetRows: IMPORT_LIMITS.maxRows,
      WTF: false,
    });
  } catch {
    return { ok: false, error: "No pudimos leer el archivo. ¿Está dañado o protegido?" };
  }

  const names = workbook.SheetNames.slice(0, IMPORT_LIMITS.maxSheets);
  const sheets: ParsedSheet[] = [];
  for (const sheetName of names) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;
    const ref = worksheet["!ref"];
    let rows: unknown[][] = [];
    if (ref) {
      // El rango declarado puede ser enorme (A1:XFD1048576): se acota antes de recorrerlo.
      const declared = XLSX.utils.decode_range(ref);
      rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        raw: true,
        defval: null,
        blankrows: true,
        range: {
          s: { r: 0, c: 0 },
          e: {
            r: Math.min(declared.e.r, IMPORT_LIMITS.maxRows - 1),
            c: Math.min(declared.e.c, IMPORT_LIMITS.maxCols - 1),
          },
        },
      });
    }
    const grid: Grid = rows
      .slice(0, IMPORT_LIMITS.maxRows)
      .map((row) =>
        (Array.isArray(row) ? row : [])
          .slice(0, IMPORT_LIMITS.maxCols)
          .map((cell) =>
            typeof cell === "string" || typeof cell === "number" || typeof cell === "boolean"
              ? cell
              : null,
          ),
      );
    const parsed = parseBudgetGrid(grid);
    const { period, yearInferred } = periodFromSheetName(sheetName, today);
    sheets.push({
      sheetName: sheetName.slice(0, 31),
      period,
      yearInferred,
      recognized: parsed.recognized,
      data: parsed.data,
      warnings: parsed.warnings,
      errors: parsed.errors,
    });
  }

  return {
    ok: true,
    sheets,
    skippedSheets: Math.max(0, workbook.SheetNames.length - names.length),
  };
}
