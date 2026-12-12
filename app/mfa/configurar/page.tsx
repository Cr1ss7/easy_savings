import type { Metadata } from "next";

import { MfaShell } from "@/components/auth/mfa-shell";
import { TotpEnrollment } from "@/components/auth/totp-enrollment";
import { requireUser } from "@/lib/auth/session";
import { safeRedirectPath } from "@/lib/validation/auth";

export const metadata: Metadata = { title: "Configura la verificación en dos pasos" };

/** Paso obligatorio para cualquier cuenta sin MFA configurado. */
export default async function MfaEnrollPage({ searchParams }: PageProps<"/mfa/configurar">) {
  await requireUser({ allow: ["enroll"] });
  const next = safeRedirectPath((await searchParams).next);

  return (
    <MfaShell
      title="Protege tu cuenta"
      description="Para proteger tus datos financieros, la verificación en dos pasos es obligatoria. Solo tienes que configurarla una vez."
    >
      <TotpEnrollment next={next} startLabel="Empezar" />
      <p className="text-muted-foreground text-xs">
        Consejo: después podrás agregar una segunda app o dispositivo como respaldo en Seguridad,
        por si pierdes el teléfono.
      </p>
    </MfaShell>
  );
}
