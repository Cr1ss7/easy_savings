"use server";

import { redirect } from "next/navigation";

import { verifyEmailOtp } from "@/lib/auth/auth-service";
import { formString } from "@/lib/forms";
import { otpTypeSchema, safeRedirectPath } from "@/lib/validation/auth";

const DEFAULT_NEXT = {
  email: "/",
  signup: "/",
  recovery: "/actualizar-contrasena",
  email_change: "/configuracion/seguridad",
} as const;

export async function confirmEmailAction(formData: FormData): Promise<void> {
  const type = otpTypeSchema.safeParse(formString(formData, "type"));
  const tokenHash = formString(formData, "token_hash");

  if (!type.success || !/^[A-Za-z0-9_-]{10,200}$/.test(tokenHash)) {
    redirect("/login?aviso=enlace");
  }

  const ok = await verifyEmailOtp(type.data, tokenHash);
  if (!ok) redirect("/login?aviso=enlace");

  // Recuperación: siempre a cambiar contraseña, sin importar el "next" recibido.
  const next =
    type.data === "recovery"
      ? DEFAULT_NEXT.recovery
      : safeRedirectPath(formString(formData, "next"), DEFAULT_NEXT[type.data]);
  redirect(next);
}
