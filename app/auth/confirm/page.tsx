import type { Metadata } from "next";
import { Wallet } from "lucide-react";

import { SubmitButton } from "@/components/forms/form-status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { otpTypeSchema, safeRedirectPath } from "@/lib/validation/auth";

import { confirmEmailAction } from "./actions";

export const metadata: Metadata = { title: "Confirmar", referrer: "no-referrer" };

const COPY = {
  email: { title: "Confirma tu correo", button: "Confirmar mi correo" },
  signup: { title: "Confirma tu correo", button: "Confirmar mi correo" },
  recovery: { title: "Restablecer contraseña", button: "Continuar" },
  email_change: { title: "Confirmar nuevo correo", button: "Confirmar el cambio" },
} as const;

/**
 * Los enlaces de los correos llegan aquí. No se verifica en el GET: el usuario
 * pulsa un botón (POST). Así los escáneres de enlaces de los proveedores de correo
 * no consumen el token de un solo uso.
 */
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const params = await searchParams;
  const type = otpTypeSchema.safeParse(params.type);
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : "";
  const valid = type.success && /^[A-Za-z0-9_-]{10,200}$/.test(tokenHash);
  const copy = valid ? COPY[type.data] : null;

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-2 text-lg font-semibold">
        <Wallet className="size-6" aria-hidden="true" />
        <span>Mis Finanzas</span>
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl">{copy?.title ?? "Enlace no válido"}</h1>
          </CardTitle>
          <CardDescription>
            {copy
              ? "Pulsa el botón para continuar."
              : "El enlace está incompleto o es incorrecto. Solicita uno nuevo."}
          </CardDescription>
        </CardHeader>
        {copy && type.success ? (
          <CardContent>
            <form action={confirmEmailAction} className="grid gap-4">
              <input type="hidden" name="token_hash" value={tokenHash} />
              <input type="hidden" name="type" value={type.data} />
              <input type="hidden" name="next" value={safeRedirectPath(params.next)} />
              <SubmitButton pendingText="Verificando…">{copy.button}</SubmitButton>
            </form>
          </CardContent>
        ) : null}
      </Card>
    </main>
  );
}
