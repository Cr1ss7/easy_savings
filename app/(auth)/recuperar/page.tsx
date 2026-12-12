import type { Metadata } from "next";
import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { RecoverForm } from "./recover-form";

export const metadata: Metadata = { title: "Recuperar contraseña" };

export default function RecoverPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Recuperar contraseña</h1>
        </CardTitle>
        <CardDescription>Te enviaremos un enlace para crear una contraseña nueva.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <RecoverForm />
        <p className="text-center text-sm">
          <Link href="/login" className="underline underline-offset-4">
            Volver a iniciar sesión
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
