import type { RepositoryErrorCode } from "@/lib/repositories/errors";

/**
 * Resultado de las Server Actions que se llaman desde código de cliente
 * (autoguardado, agregar/eliminar/reordenar). Solo lleva lo que la UI necesita:
 * nunca filas crudas de la base de datos ni detalles internos de errores
 * (`code` es un código de dominio genérico, no un SQLSTATE).
 */
export type ActionResult<T = null> =
  { ok: true; data: T } | { ok: false; error: string; code?: RepositoryErrorCode };
