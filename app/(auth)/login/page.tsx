import type { Metadata } from "next";
import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeRedirectPath } from "@/lib/validation/auth";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Iniciar sesión" };

const NOTICES: Record<string, { tone: "error" | "success"; text: string }> = {
  enlace: { tone: "error", text: "El enlace no es válido o ya caducó. Solicita uno nuevo." },
  confirmado: { tone: "success", text: "¡Correo confirmado! Ya puedes iniciar sesión." },
  sesion: { tone: "success", text: "Cerraste sesión correctamente." },
  contrasena: { tone: "success", text: "Contraseña actualizada. Inicia sesión de nuevo." },
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeRedirectPath(params.next);
  const notice = typeof params.aviso === "string" ? NOTICES[params.aviso] : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Iniciar sesión</h1>
        </CardTitle>
        <CardDescription>Entra para ver y editar tu presupuesto.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <LoginForm next={next} notice={notice} />
        <div className="grid gap-1 text-center text-sm">
          <Link href="/recuperar" className="underline underline-offset-4">
            ¿Olvidaste tu contraseña?
          </Link>
          <p className="text-muted-foreground">
            ¿No tienes cuenta?{" "}
            <Link href="/registro" className="text-foreground underline underline-offset-4">
              Regístrate
            </Link>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
