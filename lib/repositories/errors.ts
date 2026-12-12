/**
 * Errores de dominio independientes del proveedor. Las implementaciones de
 * repositorio traducen los errores de su base de datos a estos códigos, y la
 * UI muestra mensajes en español sin filtrar detalles internos.
 */
export type RepositoryErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "budget_closed"
  | "limit_reached"
  | "validation"
  | "unknown";

const MESSAGES: Record<RepositoryErrorCode, string> = {
  unauthenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  forbidden: "No tienes permiso para realizar esta acción.",
  not_found: "No encontramos lo que buscabas.",
  conflict: "Ya existe un registro con esos datos.",
  budget_closed: "El mes está cerrado (solo lectura). Reábrelo para editarlo.",
  limit_reached: "Alcanzaste el máximo permitido de elementos aquí.",
  validation: "Algunos datos no son válidos.",
  unknown: "Ocurrió un error inesperado. Inténtalo de nuevo.",
};

export class RepositoryError extends Error {
  readonly code: RepositoryErrorCode;

  constructor(code: RepositoryErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "RepositoryError";
    this.code = code;
  }
}

/** Traduce un error de Postgres/PostgREST (campo `code` = SQLSTATE) a dominio. */
export function fromPostgresError(error: { code?: string } | null | undefined): RepositoryError {
  switch (error?.code) {
    case "BC001":
      return new RepositoryError("budget_closed", { cause: error });
    case "BC002":
      return new RepositoryError("limit_reached", { cause: error });
    case "23505":
      return new RepositoryError("conflict", { cause: error });
    case "42501":
    case "23503":
      return new RepositoryError("forbidden", { cause: error });
    case "P0002":
    case "PGRST116":
      return new RepositoryError("not_found", { cause: error });
    case "22023":
    case "23514":
    case "22P02":
    case "22003":
      return new RepositoryError("validation", { cause: error });
    default:
      return new RepositoryError("unknown", { cause: error });
  }
}
