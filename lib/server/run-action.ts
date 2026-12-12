import "server-only";

import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";

import type { ActionResult } from "@/lib/action-result";
import { consumeRateLimit, type RateLimitName } from "@/lib/auth/rate-limit";
import { requireUser } from "@/lib/auth/session";
import { getRepositories } from "@/lib/repositories";
import { RepositoryError } from "@/lib/repositories/errors";
import type { Repositories } from "@/lib/repositories/types";
import { firstIssue } from "@/lib/validation/budget";

/**
 * Envoltorio común de las Server Actions que escriben datos.
 *
 * Cada acción es un endpoint POST público: se trata como entrada NO confiable.
 *  1. requireUser(): sesión validada con getUser() + MFA (AAL2). No se confía
 *     en el proxy ni en que la página solo se muestre a usuarios con sesión.
 *  2. Validación Zod de TODO lo que llega.
 *  3. Limitador de intentos por usuario (anti-automatización).
 *  4. Repositorios atados al usuario de la sesión: el user_id nunca viene del
 *     cliente, y cada id que manda el cliente se verifica contra ese usuario.
 *  5. Errores: mensaje genérico en español; en logs solo el código (nunca
 *     montos, nombres ni otros datos financieros).
 */

const TOO_MANY = "Estás haciendo demasiados cambios seguidos. Espera un momento.";
const UNEXPECTED = "No pudimos guardar el cambio. Inténtalo de nuevo.";

export async function runAction<S extends z.ZodType, T>(
  scope: string,
  action: string,
  schema: S,
  input: unknown,
  fn: (repos: Repositories, data: z.output<S>) => Promise<T>,
  limit: RateLimitName,
): Promise<ActionResult<T>> {
  // Fuera del try: si no hay sesión, requireUser redirige a /login.
  const { user } = await requireUser();

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

  if (!(await consumeRateLimit(limit, user.id))) return { ok: false, error: TOO_MANY };

  try {
    const repos = await getRepositories();
    return { ok: true, data: await fn(repos, parsed.data) };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof RepositoryError) {
      if (error.code === "unknown") console.error(`[${scope}] ${action}: error de datos`);
      return { ok: false, error: error.message, code: error.code };
    }
    console.error(`[${scope}] ${action}: error inesperado`);
    return { ok: false, error: UNEXPECTED };
  }
}
