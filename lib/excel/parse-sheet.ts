import { MAX_AMOUNT_CENTS, parseMoneyInput } from "@/lib/budget/money";
import type { Cents } from "@/lib/domain/types";
import { DATA_LIMITS, IMPORT_LIMITS } from "@/lib/excel/layout";
import type {
  Grid,
  GridCell,
  ImportedBudget,
  ImportedCategory,
  ImportedIncomeLine,
  ImportedItem,
} from "@/lib/excel/types";
import { nameKey, sanitizeName } from "@/lib/validation/text";

/**
 * Lee una hoja con la estructura de la plantilla y extrae ingresos, categorías
 * y partidas. Módulo PURO: trabaja sobre una matriz de valores ya leída, sin
 * depender de la librería de Excel (fácil de probar).
 *
 * No depende de posiciones fijas: busca los encabezados de la plantilla
 * ("Ingresos mensuales previstos", "Ingreso mensual real" y las tablas
 * "<Categoría> | Costo previsto | Costo real | Diferencia"), así que funciona con
 * el Excel original, con el que exporta la app y con hojas que el usuario haya
 * movido o personalizado (nombres de categorías y partidas libres).
 *
 * Las columnas de diferencia, subtotales y totales se IGNORAN: la app los
 * recalcula con sus propias fórmulas (fuente única de verdad).
 */

export interface ParsedGrid {
  recognized: boolean;
  data: ImportedBudget;
  warnings: string[];
  errors: string[];
}

const PLANNED_INCOME_KEYS = new Set([
  "ingresos mensuales previstos",
  "ingreso mensual previsto",
  "ingresos previstos",
  "ingreso previsto",
]);
const ACTUAL_INCOME_KEYS = new Set([
  "ingreso mensual real",
  "ingresos mensuales reales",
  "ingresos reales",
  "ingreso real",
]);
const PLANNED_COST_KEY = "costo previsto";
const ACTUAL_COST_KEY = "costo real";

/** Filas máximas que se recorren dentro de un bloque. */
const MAX_BLOCK_ROWS = 400;

// ---------------------------------------------------------------------------
// Celdas
// ---------------------------------------------------------------------------

function at(grid: Grid, row: number, col: number): GridCell {
  return grid[row]?.[col];
}

function isBlank(cell: GridCell): boolean {
  return cell === null || cell === undefined || (typeof cell === "string" && cell.trim() === "");
}

/** Texto de una celda usada como etiqueta (nombre). Los números se aceptan como texto. */
function labelText(cell: GridCell): string {
  if (typeof cell === "string") return cell;
  if (typeof cell === "number" && Number.isFinite(cell)) return String(cell);
  return "";
}

/** Clave normalizada de una celda de texto corta (para reconocer encabezados). */
function cellKey(cell: GridCell): string {
  return typeof cell === "string" && cell.length <= 80 ? nameKey(cell) : "";
}

type CellAmount = { ok: true; value: Cents | null } | { ok: false };

/**
 * Valor de una celda de dinero → centavos. Los números de Excel son coma
 * flotante: se redondean al centavo con 15 dígitos significativos (la misma
 * precisión que muestra Excel), así 1.005 → 101 y 63.57 → 6357.
 */
export function cellToCents(cell: GridCell): CellAmount {
  if (isBlank(cell)) return { ok: true, value: null };
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return { ok: false };
    const cents = Math.round(Number((Math.abs(cell) * 100).toPrecision(15)));
    if (cents > MAX_AMOUNT_CENTS) return { ok: false };
    return { ok: true, value: cell < 0 && cents !== 0 ? -cents : cents };
  }
  if (typeof cell === "string") {
    const text = cell.trim();
    if (text.length > 24) return { ok: false };
    if (text === "-" || text === "—" || text === "–") return { ok: true, value: null };
    const parsed = parseMoneyInput(text);
    return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
  }
  return { ok: false };
}

/** ¿La celda parece un monto (número o texto con formato de dinero)? */
function looksLikeAmount(cell: GridCell): boolean {
  if (typeof cell === "number") return Number.isFinite(cell);
  return typeof cell === "string" && cellToCents(cell).ok;
}

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------

class Notes {
  readonly warnings: string[] = [];
  readonly errors: string[] = [];
  private hidden = 0;

  warn(message: string) {
    if (this.warnings.length < IMPORT_LIMITS.maxWarnings) this.warnings.push(message);
    else this.hidden += 1;
  }

  error(message: string) {
    this.errors.push(message);
  }

  finish() {
    if (this.hidden > 0) this.warnings.push(`Y ${this.hidden} aviso(s) más.`);
  }
}

function cleanName(raw: string, where: string, notes: Notes): string {
  const { value, stripped, truncated } = sanitizeName(raw);
  if (stripped) notes.warn(`${where}: se quitaron caracteres invisibles del nombre.`);
  if (truncated) notes.warn(`${where}: el nombre se recortó a 80 caracteres.`);
  return value;
}

// ---------------------------------------------------------------------------
// Bloques de la plantilla
// ---------------------------------------------------------------------------

interface Anchor {
  row: number;
  col: number;
}

interface TableAnchor {
  row: number;
  nameCol: number;
  plannedCol: number;
  actualCol: number;
  name: string;
}

/** ¿Es una fila de encabezado de tabla de gastos? (tiene "Costo previsto"). */
function rowHasCostHeader(grid: Grid, row: number, fromCol: number, toCol: number): boolean {
  for (let col = Math.max(0, fromCol); col <= toCol; col++) {
    if (cellKey(at(grid, row, col)) === PLANNED_COST_KEY) return true;
  }
  return false;
}

function findAnchors(grid: Grid) {
  const planned: Anchor[] = [];
  const actual: Anchor[] = [];
  const tables: TableAnchor[] = [];

  for (let row = 0; row < grid.length; row++) {
    const cells = grid[row] ?? [];
    for (let col = 0; col < cells.length; col++) {
      const key = cellKey(cells[col]);
      if (!key) continue;
      if (PLANNED_INCOME_KEYS.has(key)) planned.push({ row, col });
      else if (ACTUAL_INCOME_KEYS.has(key)) actual.push({ row, col });
      else if (key === PLANNED_COST_KEY) {
        // "Costo real" a la derecha (hasta 3 columnas).
        let actualCol = -1;
        for (let c = col + 1; c <= col + 3; c++) {
          if (cellKey(cells[c]) === ACTUAL_COST_KEY) {
            actualCol = c;
            break;
          }
        }
        if (actualCol < 0) continue;
        // El nombre de la categoría: la primera celda con texto a la izquierda.
        for (let c = col - 1; c >= Math.max(0, col - 4); c--) {
          if (!isBlank(cells[c])) {
            const name = labelText(cells[c]);
            if (name) tables.push({ row, nameCol: c, plannedCol: col, actualCol, name });
            break;
          }
        }
      }
    }
  }
  return { planned, actual, tables };
}

function readIncome(
  grid: Grid,
  anchor: Anchor,
  label: string,
  notes: Notes,
  other?: Anchor,
): ImportedIncomeLine[] {
  // El monto se busca a la derecha, sin llegar al otro bloque de ingresos si
  // está en las mismas filas (en la plantilla van lado a lado).
  const maxCol =
    other && other.col > anchor.col ? Math.min(anchor.col + 6, other.col - 1) : anchor.col + 6;
  const lines: ImportedIncomeLine[] = [];
  const last = Math.min(grid.length - 1, anchor.row + MAX_BLOCK_ROWS);
  for (let row = anchor.row + 1; row <= last; row++) {
    const labelCell = at(grid, row, anchor.col);
    const key = cellKey(labelCell);
    if (key.startsWith("total")) break;
    if (PLANNED_INCOME_KEYS.has(key) || ACTUAL_INCOME_KEYS.has(key)) break;
    if (rowHasCostHeader(grid, row, anchor.col, maxCol)) break;

    // Monto: la primera celda con valor a la derecha (antes de otra etiqueta).
    let amountCell: GridCell = null;
    for (let col = anchor.col + 1; col <= maxCol; col++) {
      const cell = at(grid, row, col);
      if (isBlank(cell)) continue;
      // Un texto sin dígitos es otra etiqueta (fin de la búsqueda). Un booleano o
      // un texto con dígitos que no se puede leer ("1.139,65") es un monto
      // inválido: se conserva para que cellToCents lo rechace y se avise.
      if (looksLikeAmount(cell) || typeof cell === "boolean" || /\d/.test(String(cell))) {
        amountCell = cell;
      }
      break;
    }

    const raw = labelText(labelCell);
    if (isBlank(labelCell) || !raw.trim()) {
      if (isBlank(amountCell)) break; // fila vacía: fin del bloque
      notes.warn(`${label}: se omitió una línea sin nombre.`);
      continue;
    }
    const name = cleanName(raw, label, notes);
    if (!name) {
      notes.warn(`${label}: se omitió una línea sin nombre.`);
      continue;
    }
    const amount = cellToCents(amountCell);
    if (!amount.ok) notes.warn(`${label} › ${name}: el monto no es válido; quedó en blanco.`);
    lines.push({ name, amount: amount.ok ? amount.value : null });
  }
  return lines;
}

function readTable(grid: Grid, table: TableAnchor, notes: Notes): ImportedCategory | null {
  const categoryName = cleanName(table.name, "Categoría", notes);
  if (!categoryName) return null;

  const items: ImportedItem[] = [];
  const last = Math.min(grid.length - 1, table.row + MAX_BLOCK_ROWS);
  for (let row = table.row + 1; row <= last; row++) {
    const labelCell = at(grid, row, table.nameCol);
    const plannedCell = at(grid, row, table.plannedCol);
    const actualCell = at(grid, row, table.actualCol);
    const key = cellKey(labelCell);

    if (key.startsWith("subtotal") || key.startsWith("total")) break;
    if (cellKey(plannedCell) === PLANNED_COST_KEY) break; // empieza otra tabla
    if (PLANNED_INCOME_KEYS.has(key) || ACTUAL_INCOME_KEYS.has(key)) break;

    const raw = labelText(labelCell);
    if (isBlank(labelCell) || !raw.trim()) {
      if (isBlank(plannedCell) && isBlank(actualCell)) break; // fila vacía: fin de la tabla
      notes.warn(`${categoryName}: se omitió una fila sin nombre.`);
      continue;
    }
    const name = cleanName(raw, categoryName, notes);
    if (!name) {
      notes.warn(`${categoryName}: se omitió una fila sin nombre.`);
      continue;
    }
    const planned = cellToCents(plannedCell);
    const actual = cellToCents(actualCell);
    if (!planned.ok) {
      notes.warn(`${categoryName} › ${name}: el costo previsto no es válido; quedó en blanco.`);
    }
    if (!actual.ok) {
      notes.warn(`${categoryName} › ${name}: el costo real no es válido; quedó en blanco.`);
    }
    items.push({
      name,
      planned: planned.ok ? planned.value : null,
      actual: actual.ok ? actual.value : null,
    });
  }
  return { name: categoryName, items };
}

// ---------------------------------------------------------------------------
// Hoja completa
// ---------------------------------------------------------------------------

export function parseBudgetGrid(grid: Grid): ParsedGrid {
  const notes = new Notes();
  const anchors = findAnchors(grid);

  if (anchors.planned.length > 1) {
    notes.warn("Hay más de un bloque de ingresos previstos; se usó el primero.");
  }
  if (anchors.actual.length > 1) {
    notes.warn("Hay más de un bloque de ingresos reales; se usó el primero.");
  }
  const [plannedAnchor] = anchors.planned;
  const [actualAnchor] = anchors.actual;
  const planned = plannedAnchor
    ? readIncome(grid, plannedAnchor, "Ingresos previstos", notes, actualAnchor)
    : [];
  const actual = actualAnchor
    ? readIncome(grid, actualAnchor, "Ingresos reales", notes, plannedAnchor)
    : [];

  // Orden de lectura natural de la plantilla: columna izquierda de arriba
  // abajo y luego la derecha.
  const tables = [...anchors.tables].sort((a, b) => a.nameCol - b.nameCol || a.row - b.row);
  const categories: ImportedCategory[] = [];
  const byKey = new Map<string, ImportedCategory>();
  for (const table of tables) {
    const category = readTable(grid, table, notes);
    if (!category) continue;
    const key = nameKey(category.name);
    const existing = byKey.get(key);
    if (existing) {
      // Misma categoría dos veces en la hoja: se juntan sus partidas.
      existing.items.push(...category.items);
      notes.warn(`La categoría "${category.name}" aparece dos veces; se juntaron sus partidas.`);
    } else {
      byKey.set(key, category);
      categories.push(category);
    }
  }

  const recognized =
    anchors.planned.length > 0 || anchors.actual.length > 0 || categories.length > 0;

  if (recognized) {
    if (planned.length > DATA_LIMITS.incomeLinesPerKind) {
      notes.error(`Tiene más de ${DATA_LIMITS.incomeLinesPerKind} líneas de ingreso previsto.`);
    }
    if (actual.length > DATA_LIMITS.incomeLinesPerKind) {
      notes.error(`Tiene más de ${DATA_LIMITS.incomeLinesPerKind} líneas de ingreso real.`);
    }
    if (categories.length > DATA_LIMITS.categories) {
      notes.error(`Tiene más de ${DATA_LIMITS.categories} categorías.`);
    }
    const itemCount = categories.reduce((sum, c) => sum + c.items.length, 0);
    if (itemCount > DATA_LIMITS.itemsPerMonth) {
      notes.error(`Tiene más de ${DATA_LIMITS.itemsPerMonth} partidas de gasto.`);
    }
  }

  notes.finish();
  return {
    recognized,
    data: { income: { planned, actual }, categories },
    warnings: notes.warnings,
    errors: notes.errors,
  };
}
