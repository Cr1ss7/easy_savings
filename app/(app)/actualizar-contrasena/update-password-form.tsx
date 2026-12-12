"use client";

import Link from "next/link";
import { useActionState } from "react";

import { PasswordField } from "@/components/forms/form-field";
import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import { initialFormState } from "@/lib/forms";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation/auth";

import { updatePasswordAction } from "../actions";

export function UpdatePasswordForm() {
  const [state, action] = useActionState(updatePasswordAction, initialFormState);

  if (state.status === "success") {
    return (
      <div className="grid gap-4">
        <FormMessage state={state} />
        <Link href="/" className="text-center text-sm underline underline-offset-4">
          Ir al inicio
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <PasswordField
        label="Nueva contraseña"
        name="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        hint={`Mínimo ${PASSWORD_MIN_LENGTH} caracteres. Una frase de varias palabras es ideal.`}
        errors={state.fieldErrors?.password}
      />
      <PasswordField
        label="Repite la contraseña"
        name="confirmPassword"
        autoComplete="new-password"
        required
        errors={state.fieldErrors?.confirmPassword}
      />
      <SubmitButton pendingText="Guardando…">Guardar contraseña</SubmitButton>
    </form>
  );
}
