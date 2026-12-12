"use client";

import { useActionState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import { initialFormState } from "@/lib/forms";

import { verifyMfaAction } from "./actions";

export function MfaForm({ factorId, next }: { factorId: string; next: string }) {
  const [state, action] = useActionState(verifyMfaAction, initialFormState);
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="factorId" value={factorId} />
      <input type="hidden" name="next" value={next} />
      <FormField
        label="Código de 6 dígitos"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        autoFocus
        errors={state.fieldErrors?.code}
      />
      <SubmitButton pendingText="Verificando…">Verificar</SubmitButton>
    </form>
  );
}
