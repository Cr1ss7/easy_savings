import type { Metadata } from "next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";

import { UpdatePasswordForm } from "./update-password-form";

export const metadata: Metadata = { title: "Cambiar contraseña" };

export default async function UpdatePasswordPage() {
  await requireUser();
  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Nueva contraseña</h1>
        </CardTitle>
        <CardDescription>Al guardarla se cerrarán tus otras sesiones abiertas.</CardDescription>
      </CardHeader>
      <CardContent>
        <UpdatePasswordForm />
      </CardContent>
    </Card>
  );
}
