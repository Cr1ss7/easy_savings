"use client";

import { useActionState } from "react";

import { FormField, PasswordField } from "@/components/forms/form-field";
import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import { initialFormState, type FormState } from "@/lib/forms";

import { signInAction } from "../actions";

export function LoginForm({
  next,
  notice,
}: {
  next: string;
  notice?: { tone: "error" | "success"; text: string };
}) {
  const [state, action] = useActionState(signInAction, initialFormState);
  const shown: FormState =
    state.status === "idle" && notice
      ? { status: notice.tone === "error" ? "error" : "success", message: notice.text }
      : state;

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={shown} />
      <input type="hidden" name="next" value={next} />
      <FormField
        label="Correo electrónico"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        errors={state.fieldErrors?.email}
      />
      <PasswordField
        label="Contraseña"
        name="password"
        autoComplete="current-password"
        required
        errors={state.fieldErrors?.password}
      />
      <SubmitButton pendingText="Entrando…">Entrar</SubmitButton>
    </form>
  );
}
