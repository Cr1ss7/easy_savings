import { ChevronLeft, ChevronRight, Download, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BudgetEditor } from "@/components/budget/budget-editor";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import {
  comparePeriods,
  formatPeriod,
  periodParam,
  periodPath,
  type Period,
} from "@/lib/budget/periods";
import { getRepositories } from "@/lib/repositories";
import { periodSchema } from "@/lib/validation/budget";

import { CreateBudgetForm } from "../../create-budget-form";
import { DeleteBudgetForm } from "./delete-budget-form";

type Props = PageProps<"/presupuesto/[year]/[month]">;

/** Los segmentos de la URL son entrada no confiable: solo enteros en rango. */
async function parsePeriod(props: Props): Promise<Period> {
  const params = await props.params;
  if (!/^\d{4}$/.test(params.year) || !/^\d{1,2}$/.test(params.month)) notFound();
  const parsed = periodSchema.safeParse(params);
  if (!parsed.success) notFound();
  return parsed.data;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  const parsed = periodSchema.safeParse(params);
  return { title: parsed.success ? formatPeriod(parsed.data) : "Presupuesto" };
}

export default async function BudgetMonthPage(props: Props) {
  await requireUser();
  const period = await parsePeriod(props);
  const repos = await getRepositories();
  const [detail, budgets, profile] = await Promise.all([
    repos.budgets.getByPeriod(period.year, period.month),
    repos.budgets.list(),
    repos.profiles.getCurrent(),
  ]);
  const title = formatPeriod(period);

  // Navegación entre meses existentes (la lista viene ordenada de reciente a antiguo).
  const older = budgets.find((b) => comparePeriods(b, period) < 0);
  const newer = [...budgets].reverse().find((b) => comparePeriods(b, period) > 0);

  return (
    <div className="grid gap-4">
      <nav aria-label="Meses" className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/presupuesto" className="text-muted-foreground text-sm hover:underline">
          ← Todos los meses
        </Link>
        <div className="flex items-center gap-1">
          {older ? (
            <Link
              href={periodPath(older)}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes anterior: ${formatPeriod(older)}`}
            >
              <ChevronLeft aria-hidden="true" />
              <span className="hidden sm:inline">{formatPeriod(older)}</span>
            </Link>
          ) : null}
          {newer ? (
            <Link
              href={periodPath(newer)}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes siguiente: ${formatPeriod(newer)}`}
            >
              <span className="hidden sm:inline">{formatPeriod(newer)}</span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </nav>

      <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
        {title}
        {detail?.budget.status === "closed" ? (
          <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-sm font-normal">
            <Lock className="size-3.5" aria-hidden="true" />
            Cerrado
          </span>
        ) : null}
      </h1>

      {detail ? (
        <>
          <BudgetEditor
            // Al cerrar/reabrir, el servidor vuelve a renderizar y el editor se
            // reinicia con el estado de solo lectura correcto.
            key={`${detail.budget.id}:${detail.budget.status}`}
            detail={detail}
            currency={profile?.currency ?? "USD"}
          />
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Download className="size-4" aria-hidden="true" />
            Descargar este mes:
            <a
              href={`/exportar?formato=xlsx&mes=${periodParam(period)}`}
              className="text-primary underline underline-offset-4"
            >
              Excel (.xlsx)
            </a>
            <a
              href={`/exportar?formato=csv&mes=${periodParam(period)}`}
              className="text-primary underline underline-offset-4"
            >
              CSV
            </a>
          </p>
          {detail.budget.status === "open" ? (
            <DeleteBudgetForm budgetId={detail.budget.id} label={title} />
          ) : null}
        </>
      ) : (
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>
              <h2>Este mes todavía no existe</h2>
            </CardTitle>
            <CardDescription>Créalo para empezar a registrar ingresos y gastos.</CardDescription>
          </CardHeader>
          <CardContent>
            <CreateBudgetForm
              defaultPeriod={period}
              hasPrevious={budgets.some((b) => comparePeriods(b, period) < 0)}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
