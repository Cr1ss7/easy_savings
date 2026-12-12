"use server";

import { redirect } from "next/navigation";

import { requestPasswordReset, signInWithPassword, signUp } from "@/lib/auth/auth-service";
import { checkNewPassword, passwordProblemMessage } from "@/lib/auth/password-policy";
import { consumeRateLimit, getClientIp, resetRateLimit } from "@/lib/auth/rate-limit";
import { formString, type FormState } from "@/lib/forms";
import {
  fieldErrors,
  recoverSchema,
  safeRedirectPath,
  signInSchema,
  signUpSchema,
} from "@/lib/validation/auth";

const TOO_MANY = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
const GENERIC = "No pudimos completar la solicitud. Inténtalo de nuevo en unos minutos.";

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = formString(formData, "email");
  const parsed = signInSchema.safeParse({ email, password: formString(formData, "password") });
  if (!parsed.success) {
    return { status: "error", fieldErrors: fieldErrors(parsed.error), values: { email } };
  }

  const ip = await getClientIp();
  const [byEmail, byIp] = await Promise.all([
    consumeRateLimit("signInEmail", parsed.data.email),
    consumeRateLimit("signInIp", ip),
  ]);
  if (!byEmail || !byIp) return { status: "error", message: TOO_MANY, values: { email } };

  const result = await signInWithPassword(parsed.data.email, parsed.data.password);
  if (!result.ok) {
    const message =
      result.reason === "invalid"
        ? "Correo o contraseña incorrectos."
        : result.reason === "unconfirmed"
          ? "Debes confirmar tu correo antes de entrar. Revisa tu bandeja de entrada."
          : result.reason === "rate_limited"
            ? TOO_MANY
            : GENERIC;
    return { status: "error", message, values: { email } };
  }

  await resetRateLimit("signInEmail", parsed.data.email);
  // Si tiene MFA, el proxy lo enviará a /mfa antes de llegar al destino.
  redirect(safeRedirectPath(formString(formData, "next")));
}

export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = {
    email: formString(formData, "email"),
    fullName: formString(formData, "fullName"),
  };
  const parsed = signUpSchema.safeParse({
    ...values,
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  }

  if (!(await consumeRateLimit("signUpIp", await getClientIp()))) {
    return { status: "error", message: TOO_MANY, values };
  }

  const problem = await checkNewPassword(parsed.data.password, {
    email: parsed.data.email,
    fullName: parsed.data.fullName,
  });
  if (problem) {
    return {
      status: "error",
      fieldErrors: { password: [passwordProblemMessage(problem)] },
      values,
    };
  }

  const result = await signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    fullName: parsed.data.fullName,
  });
  if (!result.ok) {
    if (result.reason === "weak_password") {
      return {
        status: "error",
        fieldErrors: { password: ["La contraseña no cumple la política de seguridad."] },
        values,
      };
    }
    return {
      status: "error",
      message: result.reason === "rate_limited" ? TOO_MANY : GENERIC,
      values,
    };
  }

  return {
    status: "success",
    message:
      "Te enviamos un enlace de confirmación. Revisa tu correo (y la carpeta de spam) para activar tu cuenta.",
  };
}

export async function recoverAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = formString(formData, "email");
  const parsed = recoverSchema.safeParse({ email });
  if (!parsed.success) {
    return { status: "error", fieldErrors: fieldErrors(parsed.error), values: { email } };
  }

  const [byEmail, byIp] = await Promise.all([
    consumeRateLimit("recoverEmail", parsed.data.email),
    consumeRateLimit("recoverIp", await getClientIp()),
  ]);
  if (!byEmail || !byIp) return { status: "error", message: TOO_MANY, values: { email } };

  await requestPasswordReset(parsed.data.email);

  // Mismo mensaje exista o no la cuenta (evita enumeración de usuarios).
  return {
    status: "success",
    message:
      "Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña. Caduca en 1 hora.",
  };
}
