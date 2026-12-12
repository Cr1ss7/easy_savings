import { ChevronRight, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import {
  comparePeriods,
  currentPeriod,
  formatPeriod,
  nextPeriod,
  periodPath,
  type Period,
} from "@/lib/budget/periods";
import { getRepositories } from "@/lib/repositories";

import { CreateBudgetForm } from "./create-budget-form";

export const metadata: Metadata = { title: "Presupuesto" };

export default async function BudgetListPage(props: PageProps<"/presupuesto">) {
  await requireUser();
  const [repos, searchParams] = await Promise.all([getRepositories(), props.searchParams]);
  const budgets = await repos.budgets.list();

  // Sugerencia: el mes actual si no existe; si ya existe, el siguiente libre.
  const taken = new Set(budgets.map((b) => `${b.year}-${b.month}`));
  let suggestion: Period = currentPeriod();
  const latest = budgets[0];
  if (latest && comparePeriods(latest, suggestion) >= 0) suggestion = nextPeriod(latest);
  while (taken.has(`${suggestion.year}-${suggestion.month}`)) suggestion = nextPeriod(suggestion);

  const deleted = searchParams.aviso === "eliminado";

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Presupuesto</h1>
        <Link href="/configuracion/datos" className="text-primary text-sm hover:underline">
          Importar o exportar Excel
        </Link>
      </div>

      {deleted ? (
        <Alert role="status">
          <AlertDescription className="text-foreground">Mes eliminado.</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <section aria-labelledby="meses-titulo" className="grid content-start gap-3">
          <h2 id="meses-titulo" className="text-lg font-semibold">
            Tus meses
          </h2>
          {budgets.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Todavía no tienes ningún mes. Crea el primero con el formulario.
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {budgets.map((budget) => (
                <li key={budget.id}>
                  <Link
                    href={periodPath(budget)}
                    className="hover:bg-muted focus-visible:ring-ring/50 flex items-center justify-between gap-3 px-4 py-3 outline-none focus-visible:ring-3"
                  >
                    <span className="font-medium">{formatPeriod(budget)}</span>
                    <span className="text-muted-foreground flex items-center gap-2 text-sm">
                      {budget.status === "closed" ? (
                        <>
                          <Lock className="size-3.5" aria-hidden="true" />
                          Cerrado
                        </>
                      ) : (
                        "Abierto"
                      )}
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Card className="self-start">
          <CardHeader>
            <CardTitle>
              <h2>Crear mes</h2>
            </CardTitle>
            <CardDescription>Igual que duplicar la hoja del mes anterior en Excel.</CardDescription>
          </CardHeader>
          <CardContent>
            <CreateBudgetForm defaultPeriod={suggestion} hasPrevious={budgets.length > 0} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
