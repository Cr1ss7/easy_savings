"use client";

import { useActionState } from "react";

import { FormField } from "@/components/forms/form-field";
import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import {
  confirmTotpEnrollmentAction,
  startTotpEnrollmentAction,
  type EnrollState,
} from "@/app/mfa/actions";
import { initialFormState } from "@/lib/forms";

/**
 * Alta de una app autenticadora en dos pasos (formularios normales: funciona
 * también sin JavaScript).
 */
export function TotpEnrollment({
  next = "/",
  startLabel = "Configurar app autenticadora",
}: {
  next?: string;
  startLabel?: string;
}) {
  const [enrollment, start] = useActionState<EnrollState, FormData>(
    startTotpEnrollmentAction,
    initialFormState,
  );
  const [state, confirm] = useActionState(confirmTotpEnrollmentAction, initialFormState);

  if (state.status === "success") return <FormMessage state={state} />;

  if (!enrollment.factorId || !enrollment.qrCode) {
    return (
      <form action={start} className="grid gap-3">
        <FormMessage state={enrollment} />
        <SubmitButton pendingText="Preparando…">{startLabel}</SubmitButton>
      </form>
    );
  }

  return (
    <div className="grid gap-4">
      <ol className="grid list-decimal gap-1 pl-5 text-sm">
        <li>
          Instala una app autenticadora (Google Authenticator, Microsoft Authenticator, 1Password…).
        </li>
        <li>Escanea este código QR con la app.</li>
        <li>Escribe el código de 6 dígitos que te muestra.</li>
      </ol>
      {/* El QR es un SVG en data: URL generado por Supabase (no es una URL remota). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={enrollment.qrCode}
        alt="Código QR para configurar la app autenticadora"
        width={180}
        height={180}
        className="rounded-lg bg-white p-2"
      />
      <details className="text-sm">
        <summary className="cursor-pointer">¿No puedes escanear? Escribe esta clave</summary>
        <code
          data-testid="totp-secret"
          className="bg-muted mt-2 block rounded p-2 font-mono break-all select-all"
        >
          {enrollment.secret}
        </code>
      </details>
      <form action={confirm} className="grid gap-4" noValidate>
        <FormMessage state={state} />
        <input type="hidden" name="factorId" value={enrollment.factorId} />
        <input type="hidden" name="next" value={next} />
        <FormField
          label="Código de 6 dígitos"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          errors={state.fieldErrors?.code}
        />
        <SubmitButton pendingText="Verificando…">Confirmar y activar</SubmitButton>
      </form>
    </div>
  );
}
