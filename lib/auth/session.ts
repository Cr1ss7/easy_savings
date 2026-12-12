import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { mfaPath, mfaStatusFrom, type MfaStatus } from "@/lib/auth/mfa";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Capa de sesión (Data Access Layer de autenticación).
 *
 * Usa `supabase.auth.getUser()`, que valida el token CONTRA el servidor de Auth
 * (detecta sesiones revocadas, usuarios eliminados o tokens manipulados).
 * Nunca se usa `getSession()` para autorizar.
 *
 * MFA es obligatorio (ver lib/auth/mfa.ts). `cache()` memoriza el resultado
 * solo durante la petición actual.
 */

export type { MfaStatus };

export interface SessionUser {
  id: string;
  email: string | null;
  fullName: string | null;
}

export interface AuthContext {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  user: SessionUser | null;
  mfa: MfaStatus;
}

export const getAuthContext = cache(async (): Promise<AuthContext> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) {
    return { supabase, user: null, mfa: "enroll" };
  }

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  const metadataName = data.user.user_metadata?.full_name;
  return {
    supabase,
    user: {
      id: data.user.id,
      email: data.user.email ?? null,
      fullName: typeof metadataName === "string" ? metadataName : null,
    },
    mfa: mfaStatusFrom(aal),
  };
});

/**
 * Exige un usuario autenticado y con MFA verificado (por defecto).
 * Úsalo al inicio de CADA página privada, Server Action y Route Handler.
 * `allow` solo se amplía en las pantallas del propio flujo de MFA.
 */
export async function requireUser(options: { allow?: MfaStatus[] } = {}) {
  const allow = options.allow ?? ["verified"];
  const ctx = await getAuthContext();
  if (!ctx.user) redirect("/login");
  if (!allow.includes(ctx.mfa)) {
    redirect(ctx.mfa === "verified" ? "/" : mfaPath(ctx.mfa));
  }
  return { ...ctx, user: ctx.user };
}
