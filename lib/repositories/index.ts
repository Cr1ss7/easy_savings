import "server-only";

import { cache } from "react";

import { getAuthContext } from "@/lib/auth/session";
import { RepositoryError } from "@/lib/repositories/errors";
import {
  SupabaseBudgetItemRepository,
  SupabaseBudgetRepository,
  SupabaseCategoryRepository,
  SupabaseIncomeItemRepository,
} from "@/lib/repositories/supabase/budget-repository";
import { SupabaseProfileRepository } from "@/lib/repositories/supabase/profile-repository";
import { SupabaseReportRepository } from "@/lib/repositories/supabase/report-repository";
import type { Repositories } from "@/lib/repositories/types";

/**
 * Punto ÚNICO de acceso a datos desde Server Components y Server Actions.
 *
 *  - Verifica la sesión contra el servidor de Auth (getUser) y que el MFA esté
 *    completo si el usuario lo activó.
 *  - Devuelve repositorios atados al usuario autenticado: el user_id SIEMPRE
 *    sale de la sesión, nunca del cliente.
 *  - `cache()` lo memoriza solo durante la petición actual (no entre usuarios).
 *
 * Para migrar a AWS, sustituye el cuerpo por la creación de los repositorios de
 * RDS y la verificación del token de Cognito.
 */
export const getRepositories = cache(async (): Promise<Repositories> => {
  const { supabase, user, mfa } = await getAuthContext();

  if (!user) throw new RepositoryError("unauthenticated");
  // MFA obligatorio (además, RLS exige aal2 en la BD).
  if (mfa !== "verified") throw new RepositoryError("forbidden");

  return {
    userId: user.id,
    profiles: new SupabaseProfileRepository(supabase, user.id),
    budgets: new SupabaseBudgetRepository(supabase, user.id),
    incomeItems: new SupabaseIncomeItemRepository(supabase, user.id),
    budgetItems: new SupabaseBudgetItemRepository(supabase, user.id),
    categories: new SupabaseCategoryRepository(supabase, user.id),
    reports: new SupabaseReportRepository(supabase, user.id),
  };
});
