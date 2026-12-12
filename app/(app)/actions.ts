"use server";

import { redirect } from "next/navigation";

import { signOut, updatePassword } from "@/lib/auth/auth-service";
import { checkNewPassword, passwordProblemMessage } from "@/lib/auth/password-policy";
import { consumeRateLimit } from "@/lib/auth/rate-limit";
import { requireUser } from "@/lib/auth/session";
import { formString, type FormState } from "@/lib/forms";
import { fieldErrors, updatePasswordSchema } from "@/lib/validation/auth";

/**
 * Todas las acciones verifican la sesión otra vez en el servidor (requireUser),
 * sin confiar en el proxy ni en el cliente.
 */

const TOO_MANY = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";

export async function signOutAction(): Promise<void> {
  // Se permite cerrar sesión en cualquier punto del flujo de MFA.
  await requireUser({ allow: ["verified", "challenge", "enroll"] });
  await signOut("local");
  redirect("/login?aviso=sesion");
}

export async function signOutEverywhereAction(): Promise<void> {
  await requireUser();
  await signOut("global");
  redirect("/login?aviso=sesion");
}

export async function updatePasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireUser();

  const parsed = updatePasswordSchema.safeParse({
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error) };

  if (!(await consumeRateLimit("passwordUser", user.id))) {
    return { status: "error", message: TOO_MANY };
  }

  const problem = await checkNewPassword(parsed.data.password, {
    email: user.email ?? undefined,
    fullName: user.fullName,
  });
  if (problem) {
    return { status: "error", fieldErrors: { password: [passwordProblemMessage(problem)] } };
  }

  const result = await updatePassword(parsed.data.password);
  if (!result.ok) {
    const message = {
      same_password: "La nueva contraseña debe ser distinta de la actual.",
      reauthentication_needed:
        "Por seguridad, cierra sesión, vuelve a entrar y repite el cambio (tu sesión es antigua).",
      weak_password: "La contraseña no cumple la política de seguridad.",
      unknown: "No pudimos cambiar la contraseña. Inténtalo de nuevo.",
    }[result.reason];
    return { status: "error", message };
  }

  // Cierra las demás sesiones abiertas con la contraseña anterior.
  await signOut("others");
  return { status: "success", message: "Contraseña actualizada. Cerramos tus otras sesiones." };
}
