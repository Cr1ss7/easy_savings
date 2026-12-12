import type { Period } from "@/lib/budget/periods";
import type { Cents } from "@/lib/domain/types";

/** Valor de una celda tal como lo entrega el lector (sin fórmulas ni estilos). */
export type GridCell = string | number | boolean | Date | null | undefined;
export type Grid = GridCell[][];

export interface ImportedIncomeLine {
  name: string;
  amount: Cents | null;
}

export interface ImportedItem {
  name: string;
  planned: Cents | null;
  actual: Cents | null;
}

export interface ImportedCategory {
  name: string;
  items: ImportedItem[];
}

/** Contenido de un mes listo para importar (lo que se envía al servidor). */
export interface ImportedBudget {
  income: { planned: ImportedIncomeLine[]; actual: ImportedIncomeLine[] };
  categories: ImportedCategory[];
}

/** Resultado de analizar una hoja. */
export interface ParsedSheet {
  /** Nombre de la hoja en el archivo (solo se muestra; nunca se envía). */
  sheetName: string;
  /** Mes deducido del nombre de la hoja (null si no se pudo). */
  period: Period | null;
  /** El año no estaba en el nombre de la hoja y se dedujo. */
  yearInferred: boolean;
  /** Se encontró al menos un bloque de ingresos o una tabla de gastos. */
  recognized: boolean;
  data: ImportedBudget;
  /** Avisos que no impiden importar (montos ilegibles, nombres recortados…). */
  warnings: string[];
  /** Problemas que impiden importar la hoja (p. ej. supera los límites). */
  errors: string[];
}
