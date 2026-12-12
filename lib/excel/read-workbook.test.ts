import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { IMPORT_LIMITS } from "@/lib/excel/layout";
import { isZipFile, readBudgetWorkbook } from "@/lib/excel/read-workbook";

const TODAY = { year: 2026, month: 12 };

/** Hoja con la estructura de la plantilla (mínima). */
const TEMPLATE_ROWS = [
  [null, "Ingresos mensuales previstos", "Monto"],
  [null, "Sueldo", 1059.65],
  [null, "Total de ingresos mensuales", 1059.65],
  [],
  [null, "Comida", "Costo previsto", "Costo real", "Diferencia"],
  [null, "Alimentos", 50, 63.57, -13.57],
  [null, "Subtotal", 50, 63.57, -13.57],
];

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function workbook(sheets: [string, unknown[][]][]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("isZipFile", () => {
  it("reconoce la firma PK\\x03\\x04", () => {
    expect(isZipFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(true);
    expect(isZipFile(new Uint8Array([0x50, 0x4b, 0x05, 0x06]))).toBe(false);
    expect(isZipFile(new Uint8Array([0x50, 0x4b]))).toBe(false);
    expect(isZipFile(new Uint8Array([]))).toBe(false);
    expect(isZipFile(new TextEncoder().encode("<html>"))).toBe(false);
  });
});

describe("readBudgetWorkbook: archivos rechazados (sin lanzar)", () => {
  it("rechaza un archivo vacío", async () => {
    expect(await readBudgetWorkbook(new ArrayBuffer(0), TODAY)).toEqual({
      ok: false,
      error: "El archivo está vacío.",
    });
  });

  it("rechaza un archivo de más de 5 MB", async () => {
    const big = new Uint8Array(IMPORT_LIMITS.maxFileBytes + 1);
    big.set([0x50, 0x4b, 0x03, 0x04]);
    expect(await readBudgetWorkbook(big.buffer, TODAY)).toEqual({
      ok: false,
      error: "El archivo pesa más de 5 MB.",
    });
  });

  it.each([
    [
      "HTML",
      "<html><body><table><tr><td>Ingresos mensuales previstos</td></tr></table></body></html>",
    ],
    ["CSV", ",Ingresos mensuales previstos,Monto\r\n,Sueldo,100\r\n"],
    [
      "XML 2003",
      '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>',
    ],
    ["texto", "PK"],
  ])("rechaza un archivo que no es .xlsx (%s)", async (_, text) => {
    const result = await readBudgetWorkbook(toArrayBuffer(new TextEncoder().encode(text)), TODAY);
    expect(result).toEqual({ ok: false, error: "El archivo no es un libro de Excel (.xlsx)." });
  });

  it("rechaza un libro .xls antiguo (CFB) aunque la librería sepa leerlo", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(TEMPLATE_ROWS), "Enero 2026");
    const xls = XLSX.write(wb, { type: "array", bookType: "xls" }) as ArrayBuffer;
    const result = await readBudgetWorkbook(xls, TODAY);
    expect(result.ok).toBe(false);
  });

  it("un ZIP dañado devuelve ok:false", async () => {
    const bytes = new Uint8Array([
      0x50,
      0x4b,
      0x03,
      0x04,
      ...new TextEncoder().encode("basura basura basura basura basura"),
    ]);
    await expect(readBudgetWorkbook(toArrayBuffer(bytes), TODAY)).resolves.toEqual({
      ok: false,
      error: "No pudimos leer el archivo. ¿Está dañado o protegido?",
    });
  });

  it("un .xlsx truncado devuelve ok:false", async () => {
    const full = new Uint8Array(workbook([["Enero 2026", TEMPLATE_ROWS]]));
    const truncated = full.slice(0, Math.floor(full.length / 2));
    const result = await readBudgetWorkbook(toArrayBuffer(truncated), TODAY);
    expect(result.ok).toBe(false);
  });
});

describe("readBudgetWorkbook: hojas", () => {
  it("solo reconoce las hojas con la plantilla", async () => {
    const file = workbook([
      ["Instrucciones", [["Cómo usar esta plantilla"], ["Escribe tus ingresos y gastos."]]],
      ["Diciembre 2025", TEMPLATE_ROWS],
    ]);
    const result = await readBudgetWorkbook(file, TODAY);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skippedSheets).toBe(0);
    expect(result.sheets.map((s) => [s.sheetName, s.recognized, s.period])).toEqual([
      ["Instrucciones", false, null],
      ["Diciembre 2025", true, { year: 2025, month: 12 }],
    ]);
    const [, template] = result.sheets;
    expect(template.errors).toEqual([]);
    expect(template.data).toEqual({
      income: { planned: [{ name: "Sueldo", amount: 105965 }], actual: [] },
      categories: [{ name: "Comida", items: [{ name: "Alimentos", planned: 5000, actual: 6357 }] }],
    });
  });

  it("una hoja que declara el rango A1:XFD1048576 se lee rápido y acotada", async () => {
    const file = workbook([["Enero", TEMPLATE_ROWS]]);
    // Se edita el XML dentro del ZIP: rango declarado enorme y una celda en la
    // última fila/columna posibles (SheetJS no puede escribir algo así directamente).
    const zip = XLSX.CFB.read(new Uint8Array(file), { type: "array" });
    const entry = XLSX.CFB.find(zip, "/xl/worksheets/sheet1.xml");
    const xml = new TextDecoder().decode(entry.content as Uint8Array);
    const patched = xml
      .replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:XFD1048576"/>')
      .replace(
        "</sheetData>",
        '<row r="1048576"><c r="XFD1048576" t="str"><v>Costo previsto</v></c></row></sheetData>',
      );
    expect(patched).toContain("A1:XFD1048576");
    expect(patched).toContain('r="XFD1048576"');
    entry.content = new TextEncoder().encode(patched);
    entry.size = entry.content.length;
    const hostile = XLSX.CFB.write(zip, { fileType: "zip", type: "array" }) as ArrayBuffer;

    const start = performance.now();
    const result = await readBudgetWorkbook(toArrayBuffer(new Uint8Array(hostile)), TODAY);
    const elapsed = performance.now() - start;

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheets).toHaveLength(1);
    expect(result.sheets[0].recognized).toBe(true);
    expect(result.sheets[0].period).toEqual({ year: 2026, month: 1 });
    expect(result.sheets[0].data.categories).toHaveLength(1);
    expect(elapsed).toBeLessThan(3000);
  });

  it("lee como máximo maxRows filas y maxCols columnas", async () => {
    const rows: unknown[][] = [...TEMPLATE_ROWS];
    // Una tabla fuera de los límites de filas y otra fuera de los de columnas.
    rows[IMPORT_LIMITS.maxRows + 5] = [null, "Lejos", "Costo previsto", "Costo real"];
    rows[IMPORT_LIMITS.maxRows + 6] = [null, "Fila", 1, 1];
    const wide: unknown[] = [];
    wide[IMPORT_LIMITS.maxCols + 1] = "Ancha";
    wide[IMPORT_LIMITS.maxCols + 2] = "Costo previsto";
    wide[IMPORT_LIMITS.maxCols + 3] = "Costo real";
    rows[10] = wide;
    const result = await readBudgetWorkbook(workbook([["Enero 2026", rows]]), TODAY);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheets[0].data.categories.map((c) => c.name)).toEqual(["Comida"]);
  });

  it("con más de maxSheets hojas, analiza las primeras y cuenta las omitidas", async () => {
    const extra = 3;
    const sheets: [string, unknown[][]][] = Array.from(
      { length: IMPORT_LIMITS.maxSheets + extra },
      (_, i) => [`H${i + 1}`, [["x"]]],
    );
    const result = await readBudgetWorkbook(workbook(sheets), TODAY);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheets).toHaveLength(IMPORT_LIMITS.maxSheets);
    expect(result.skippedSheets).toBe(extra);
    expect(result.sheets[0].sheetName).toBe("H1");
    expect(result.sheets.every((s) => !s.recognized)).toBe(true);
  });

  it("no evalúa fórmulas: usa el valor cacheado y nunca la fórmula", async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_ROWS);
    ws.B2 = { t: "s", v: "Sueldo", f: 'HYPERLINK("http://evil","x")' };
    ws.C2 = { t: "n", v: 12, f: 'WEBSERVICE("http://evil")' };
    XLSX.utils.book_append_sheet(wb, ws, "Enero 2026");
    const file = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const result = await readBudgetWorkbook(file, TODAY);
    expect(result.ok && result.sheets[0].data.income.planned).toEqual([
      { name: "Sueldo", amount: 1200 },
    ]);
  });
});
