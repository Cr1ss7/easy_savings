import type { Metadata } from "next";
import Link from "next/link";

import { removeTotpFactorAction } from "@/app/mfa/actions";
import { TotpEnrollment } from "@/components/auth/totp-enrollment";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listVerifiedTotpFactors } from "@/lib/auth/auth-service";
import { requireUser } from "@/lib/auth/session";

import { signOutEverywhereAction } from "../../actions";

export const metadata: Metadata = { title: "Seguridad" };

const dateFormat = new Intl.DateTimeFormat("es-SV", { dateStyle: "medium" });

export default async function SecurityPage() {
  const { user } = await requireUser();
  const factors = await listVerifiedTotpFactors();
  const canRemove = factors.length > 1;

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Seguridad</h1>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Verificación en dos pasos</h2>
          </CardTitle>
          <CardDescription>
            Obligatoria para proteger tus datos financieros. Te recomendamos registrar una segunda
            app o dispositivo de respaldo: si pierdes el único que tienes, no podrás entrar.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ul className="grid gap-2">
            {factors.map((factor) => (
              <li
                key={factor.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
              >
                <span>
                  ✅ {factor.friendlyName ?? "App autenticadora"} · desde{" "}
                  {dateFormat.format(new Date(factor.createdAt))}
                </span>
                {canRemove ? (
                  <form action={removeTotpFactorAction}>
                    <input type="hidden" name="factorId" value={factor.id} />
                    <Button type="submit" variant="outline" size="sm">
                      Eliminar
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          {!canRemove ? (
            <p className="text-muted-foreground text-xs">
              Para cambiar de app, primero agrega la nueva y luego elimina la anterior.
            </p>
          ) : null}
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Agregar otra app autenticadora (respaldo)
            </summary>
            <div className="mt-4">
              <TotpEnrollment next="/configuracion/seguridad" startLabel="Agregar app" />
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Contraseña y sesiones</h2>
          </CardTitle>
          <CardDescription>Cuenta: {user.email}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Link href="/actualizar-contrasena" className={buttonVariants({ variant: "outline" })}>
            Cambiar contraseña
          </Link>
          <form action={signOutEverywhereAction}>
            <Button type="submit" variant="outline">
              Cerrar sesión en todos los dispositivos
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
