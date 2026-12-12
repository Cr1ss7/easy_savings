/**
 * Estructura de la plantilla "Presupuesto mensual personal" (la misma que usa
 * el Excel original). La comparten la exportación (que la escribe) y la
 * importación (que la busca), así que un archivo exportado se puede volver a
 * importar sin cambios. Módulo puro.
 */

export const LABELS = {
  title: "Presupuesto mensual personal",
  plannedIncome: "Ingresos mensuales previstos",
  actualIncome: "Ingreso mensual real",
  incomeTotal: "Total de ingresos mensuales",
  amount: "Monto",
  planned: "Costo previsto",
  actual: "Costo real",
  difference: "Diferencia",
  subtotal: "Subtotal",
  plannedBalance: "Saldo previsto",
  actualBalance: "Saldo real",
  balanceDifference: "Diferencia de saldo",
  plannedCostTotal: "Costo total previsto",
  actualCostTotal: "Costo real total",
  costDifferenceTotal: "Diferencia total",
} as const;

/** Formato de número de las celdas de dinero (USD, 2 decimales). */
export const MONEY_FORMAT = '"$"#,##0.00;-"$"#,##0.00';

/** Límites de lectura (protegen el navegador de archivos gigantes o maliciosos). */
export const IMPORT_LIMITS = {
  /** Tamaño máximo del archivo. Una plantilla real pesa decenas de KB. */
  maxFileBytes: 5 * 1024 * 1024,
  /** Hojas que se analizan (cada una es un mes). */
  maxSheets: 120,
  /** Filas y columnas que se leen de cada hoja. */
  maxRows: 600,
  maxCols: 40,
  /** Avisos que se guardan por hoja (el resto se resume). */
  maxWarnings: 15,
} as const;

/** Mismos límites que la base de datos (private.enforce_row_limits). */
export const DATA_LIMITS = {
  categories: 50,
  itemsPerMonth: 300,
  incomeLinesPerKind: 30,
} as const;
