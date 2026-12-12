"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  enrollTotp,
  listVerifiedTotpFactors,
  unenrollTotp,
  verifyTotp,
} from "@/lib/auth/auth-service";
import { consumeRateLimit } from "@/lib/auth/rate-limit";
import { requireUser } from "@/lib/auth/session";
import { formString, type FormState } from "@/lib/forms";
import { fieldErrors, safeRedirectPath, totpCodeSchema, uuidSchema } from "@/lib/validation/auth";

/**
 * Acciones de MFA (obligatorio). Cada una vuelve a verificar la sesión y solo
 * se permite en el estado de MFA que le corresponde.
 */

const TOO_MANY = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";

// ---------------------------------------------------------------------------
// Inicio de sesión: segundo factor
// ---------------------------------------------------------------------------

export async function verifyMfaAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user } = await requireUser({ allow: ["challenge"] });

  const code = totpCodeSchema.safeParse(formString(formData, "code"));
  if (!code.success) return { status: "error", fieldErrors: fieldErrors(code.error) };

  const factorId = uuidSchema.safeParse(formString(formData, "factorId"));
  const factors = await listVerifiedTotpFactors();
  if (!factorId.success || !factors.some((factor) => factor.id === factorId.data)) {
    return { status: "error", message: "Solicitud inválida. Recarga la página." };
  }

  if (!(await consumeRateLimit("mfaUser", user.id))) {
    return { status: "error", message: TOO_MANY };
  }

  const result = await verifyTotp(factorId.data, code.data);
  if (!result.ok) {
    return { status: "error", fieldErrors: { code: ["Código incorrecto o caducado."] } };
  }
  redirect(safeRedirectPath(formString(formData, "next")));
}

// ---------------------------------------------------------------------------
// Alta de una app autenticadora (obligatoria la primera vez; opcional como respaldo)
// ---------------------------------------------------------------------------

export interface EnrollState extends FormState {
  factorId?: string;
  qrCode?: string;
  secret?: string;
}

export async function startTotpEnrollmentAction(
  _prev: EnrollState,
  _formData: FormData,
): Promise<EnrollState> {
  await requireUser({ allow: ["verified", "enroll"] });
  const result = await enrollTotp();
  if (!result.ok) {
    return { status: "error", message: "No pudimos iniciar la activación. Inténtalo de nuevo." };
  }
  return {
    status: "idle",
    factorId: result.factorId,
    qrCode: result.qrCode,
    secret: result.secret,
  };
}

export async function confirmTotpEnrollmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, mfa } = await requireUser({ allow: ["verified", "enroll"] });

  const factorId = uuidSchema.safeParse(formString(formData, "factorId"));
  const code = totpCodeSchema.safeParse(formString(formData, "code"));
  if (!factorId.success) return { status: "error", message: "Solicitud inválida." };
  if (!code.success) return { status: "error", fieldErrors: fieldErrors(code.error) };

  if (!(await consumeRateLimit("mfaUser", user.id))) {
    return { status: "error", message: TOO_MANY };
  }

  // Supabase solo acepta factores del propio usuario (lo comprueba el servidor de Auth).
  const result = await verifyTotp(factorId.data, code.data);
  if (!result.ok) {
    return {
      status: "error",
      fieldErrors: { code: ["Código incorrecto o caducado. Revisa la hora de tu teléfono."] },
    };
  }

  // Primera configuración (obligatoria): la sesión ya es AAL2, entra a la app.
  if (mfa === "enroll") redirect(safeRedirectPath(formString(formData, "next")));

  revalidatePath("/configuracion/seguridad");
  return { status: "success", message: "App autenticadora agregada como respaldo." };
}

/** Elimina una app autenticadora. Nunca la última: el MFA es obligatorio. */
export async function removeTotpFactorAction(formData: FormData): Promise<void> {
  await requireUser();
  const factorId = uuidSchema.safeParse(formString(formData, "factorId"));
  if (!factorId.success) return;

  const factors = await listVerifiedTotpFactors();
  if (factors.length < 2 || !factors.some((factor) => factor.id === factorId.data)) return;

  await unenrollTotp(factorId.data);
  revalidatePath("/configuracion/seguridad");
}
