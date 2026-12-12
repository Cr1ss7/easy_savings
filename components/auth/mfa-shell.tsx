import { Wallet } from "lucide-react";
import type { ReactNode } from "react";

import { signOutAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Marco común de las pantallas de MFA (fuera del área privada). */
export function MfaShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-2 text-lg font-semibold">
        <Wallet className="size-6" aria-hidden="true" />
        <span>Mis Finanzas</span>
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl">{title}</h1>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {children}
          <form action={signOutAction}>
            <Button type="submit" variant="ghost" className="w-full">
              Cancelar y cerrar sesión
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
