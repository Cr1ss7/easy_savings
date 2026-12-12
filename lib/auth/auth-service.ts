import "server-only";

import type { EmailOtpType } from "@supabase/supabase-js";

import { getAuthContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Servicio de autenticación: ÚNICO lugar que habla con Supabase Auth.
 * Para migrar a AWS Cognito se reescribe este archivo y `session.ts`.
 *
 * Los resultados son genéricos a propósito para no revelar si una cuenta existe
 * (evita enumeración de usuarios). Los detalles se registran sin datos personales.
 */

type Fail<R extends string> = { ok: false; reason: R };
type Ok<T = object> = { ok: true } & T;

function logAuthError(operation: string, error: { code?: string; status?: number }) {
  console.warn(`[auth] ${operation} falló`, { code: error.code, status: error.status });
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<Ok | Fail<"invalid" | "unconfirmed" | "rate_limited" | "unknown">> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return { ok: true };
  if (error.code === "email_not_confirmed") return { ok: false, reason: "unconfirmed" };
  if (error.code === "invalid_credentials") return { ok: false, reason: "invalid" };
  if (error.status === 429) return { ok: false, reason: "rate_limited" };
  logAuthError("signIn", error);
  return { ok: false, reason: "unknown" };
}

export async function signUp(input: {
  email: string;
  password: string;
  fullName: string | null;
}): Promise<Ok | Fail<"weak_password" | "rate_limited" | "unknown">> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signUp({
    email: input.email,
    password: input.password,
    options: { data: input.fullName ? { full_name: input.fullName } : {} },
  });
  // Si el correo ya existe, Supabase responde "éxito" sin enviar nada nuevo:
  // mostramos el mismo mensaje en ambos casos (no se revela si la cuenta existe).
  if (!error || error.code === "user_already_exists" || error.code === "email_exists") {
    return { ok: true };
  }
  if (error.code === "weak_password") return { ok: false, reason: "weak_password" };
  if (error.status === 429) return { ok: false, reason: "rate_limited" };
  logAuthError("signUp", error);
  return { ok: false, reason: "unknown" };
}

export async function requestPasswordReset(email: string): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) logAuthError("resetPassword", error);
}

export async function verifyEmailOtp(type: EmailOtpType, tokenHash: string): Promise<boolean> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) logAuthError("verifyOtp", error);
  return !error;
}

export async function updatePassword(
  password: string,
): Promise<Ok | Fail<"same_password" | "reauthentication_needed" | "weak_password" | "unknown">> {
  const { supabase } = await getAuthContext();
  const { error } = await supabase.auth.updateUser({ password });
  if (!error) return { ok: true };
  if (error.code === "same_password") return { ok: false, reason: "same_password" };
  if (error.code === "reauthentication_needed") {
    return { ok: false, reason: "reauthentication_needed" };
  }
  if (error.code === "weak_password") return { ok: false, reason: "weak_password" };
  logAuthError("updatePassword", error);
  return { ok: false, reason: "unknown" };
}

/** local = este dispositivo · global = todos · others = todos menos este. */
export async function signOut(scope: "local" | "global" | "others" = "local"): Promise<void> {
  const { supabase } = await getAuthContext();
  const { error } = await supabase.auth.signOut({ scope });
  if (error) logAuthError("signOut", error);
}

// ---------------------------------------------------------------------------
// MFA (TOTP: Google Authenticator, Microsoft Authenticator, 1Password, etc.)
// ---------------------------------------------------------------------------

export interface TotpFactor {
  id: string;
  friendlyName: string | null;
  createdAt: string;
}

export async function listVerifiedTotpFactors(): Promise<TotpFactor[]> {
  const { supabase } = await getAuthContext();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) {
    logAuthError("listFactors", error);
    return [];
  }
  return data.totp
    .filter((factor) => factor.status === "verified")
    .map((factor) => ({
      id: factor.id,
      friendlyName: factor.friendly_name ?? null,
      createdAt: factor.created_at,
    }));
}

/** Inicia el alta de TOTP. Elimina antes altas a medias (no verificadas). */
export async function enrollTotp(): Promise<
  Ok<{ factorId: string; qrCode: string; secret: string }> | Fail<"unknown">
> {
  const { supabase } = await getAuthContext();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const factor of factors?.all ?? []) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `App autenticadora ${new Date().toISOString().slice(0, 10)}`,
  });
  if (error || !data) {
    if (error) logAuthError("mfaEnroll", error);
    return { ok: false, reason: "unknown" };
  }
  return { ok: true, factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Verifica un código TOTP (alta o inicio de sesión) y eleva la sesión a AAL2. */
export async function verifyTotp(
  factorId: string,
  code: string,
): Promise<Ok | Fail<"invalid_code" | "unknown">> {
  const { supabase } = await getAuthContext();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (!error) return { ok: true };
  if (error.code === "mfa_verification_failed" || error.code === "mfa_challenge_expired") {
    return { ok: false, reason: "invalid_code" };
  }
  logAuthError("mfaVerify", error);
  return { ok: false, reason: "unknown" };
}

export async function unenrollTotp(factorId: string): Promise<boolean> {
  const { supabase } = await getAuthContext();
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) logAuthError("mfaUnenroll", error);
  return !error;
}
