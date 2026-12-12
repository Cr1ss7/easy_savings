import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { MfaShell } from "@/components/auth/mfa-shell";
import { listVerifiedTotpFactors } from "@/lib/auth/auth-service";
import { requireUser } from "@/lib/auth/session";
import { safeRedirectPath } from "@/lib/validation/auth";

import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Verificación en dos pasos" };

export default async function MfaPage({ searchParams }: PageProps<"/mfa">) {
  await requireUser({ allow: ["challenge"] });
  const next = safeRedirectPath((await searchParams).next);

  const [factor] = await listVerifiedTotpFactors();
  if (!factor) redirect("/mfa/configurar");

  return (
    <MfaShell
      title="Verificación en dos pasos"
      description="Escribe el código de 6 dígitos de tu app autenticadora."
    >
      <MfaForm factorId={factor.id} next={next} />
    </MfaShell>
  );
}
