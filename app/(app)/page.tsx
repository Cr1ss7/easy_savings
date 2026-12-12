import { ChevronLeft, ChevronRight, Pencil, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PlannedVsActualChart } from "@/components/charts/planned-vs-actual-chart";
import { SpendingDonut } from "@/components/charts/spending-donut";
import { StatTile } from "@/components/dashboard/stat-tile";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import {
  budgetInputFromDetail,
  calculateBudget,
  topOverspentCategories,
} from "@/lib/budget/calculations";
import { formatMoney, formatPercent, formatSignedMoney } from "@/lib/budget/money";
import {
  comparePeriods,
  currentPeriod,
  formatPeriod,
  parsePeriodParam,
  periodParam,
  periodPath,
  type Period,
} from "@/lib/budget/periods";
import { categoryComparison, donutSlices } from "@/lib/budget/reports";
import type { BudgetDetail } from "@/lib/domain/types";
import { getRepositories } from "@/lib/repositories";

export const metadata: Metadata = { title: "Inicio" };

/**
 * Dashboard del mes. `?mes=AAAA-MM` elige el mes (validado; si no es válido se
 * ignora). Sin parámetro: el mes actual si existe; si no, el más reciente.
 */
export default async function DashboardPage(props: PageProps<"/">) {
  await requireUser();
  const [repos, searchParams] = await Promise.all([getRepositories(), props.searchParams]);
  const [profile, budgets] = await Promise.all([repos.profiles.getCurrent(), repos.budgets.list()]);
  const currency = profile?.currency ?? "USD";
  const now = currentPeriod();

  const requested = parsePeriodParam(searchParams.mes);
  const fallback = budgets.find((b) => comparePeriods(b, now) <= 0) ?? budgets[0];
  const hasCurrent = budgets.some((b) => comparePeriods(b, now) === 0);
  const period: Period = requested ?? (hasCurrent || !fallback ? now : fallback);

  const detail = await repos.budgets.getByPeriod(period.year, period.month);
  const older = budgets.find((b) => comparePeriods(b, period) < 0);
  const newer = [...budgets].reverse().find((b) => comparePeriods(b, period) > 0);
  const title = formatPeriod(period);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-sm">
            Hola{profile?.fullName ? `, ${profile.fullName}` : ""} 👋
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Resumen de {title}</h1>
        </div>
        <nav aria-label="Cambiar de mes" className="flex items-center gap-1">
          {older ? (
            <Link
              href={`/?mes=${periodParam(older)}`}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes anterior: ${formatPeriod(older)}`}
            >
              <ChevronLeft aria-hidden="true" />
              <span className="hidden sm:inline">{formatPeriod(older)}</span>
            </Link>
          ) : null}
          {newer ? (
            <Link
              href={`/?mes=${periodParam(newer)}`}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes siguiente: ${formatPeriod(newer)}`}
            >
              <span className="hidden sm:inline">{formatPeriod(newer)}</span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : null}
          <Link href={periodPath(period)} className={buttonVariants({ size: "sm" })}>
            <Pencil aria-hidden="true" />
            {detail ? "Editar el mes" : "Crear el mes"}
          </Link>
        </nav>
      </div>

      {detail ? (
        <MonthDashboard detail={detail} currency={currency} />
      ) : (
        <EmptyMonth title={title} />
      )}
    </div>
  );
}

function EmptyMonth({ title }: { title: string }) {
  return (
    <Card className="max-w-lg">
      <CardHeader>
        <CardTitle>
          <h2>Aún no hay presupuesto para {title}</h2>
        </CardTitle>
        <CardDescription>
          Créalo (puedes copiar el mes anterior) y aquí verás tus saldos y gráficas.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/presupuesto" className={buttonVariants({ variant: "outline" })}>
          Ir a mis meses
        </Link>
      </CardContent>
    </Card>
  );
}

function MonthDashboard({ detail, currency }: { detail: BudgetDetail; currency: string }) {
  const summary = calculateBudget(budgetInputFromDetail(detail));
  const comparison = categoryComparison(summary);
  const slices = donutSlices(summary);
  const top = topOverspentCategories(summary, 3);
  const money = (cents: number) => formatMoney(cents, currency);

  return (
    <>
      <section aria-label="Saldos del mes" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Saldo previsto"
          value={summary.balance.planned}
          currency={currency}
          tone="sign"
        />
        <StatTile
          label="Saldo real"
          value={summary.balance.actual}
          currency={currency}
          tone="sign"
        />
        <StatTile
          label="Diferencia de saldo"
          value={summary.balance.difference}
          currency={currency}
          tone="sign"
          signed
          note={
            summary.balance.difference >= 0
              ? "Te fue igual o mejor de lo previsto"
              : "Te fue peor de lo previsto"
          }
        />
        <StatTile
          label="Pagué a mi yo futuro"
          value={summary.futureSelf.actual}
          currency={currency}
          note={`Previsto: ${money(summary.futureSelf.planned)}`}
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Previsto vs real por categoría</h2>
          </CardTitle>
          <CardDescription>
            Gastos previstos {money(summary.costs.planned)} · reales {money(summary.costs.actual)}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {comparison.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Todavía no hay montos en las categorías de este mes.
            </p>
          ) : (
            <>
              <PlannedVsActualChart data={comparison} currency={currency} />
              <details className="text-sm">
                <summary className="text-muted-foreground cursor-pointer">Ver como tabla</summary>
                <table className="mt-2 w-full tabular-nums">
                  <caption className="sr-only">Previsto, real y diferencia por categoría</caption>
                  <thead className="text-muted-foreground text-xs">
                    <tr>
                      <th scope="col" className="py-1 text-left font-normal">
                        Categoría
                      </th>
                      <th scope="col" className="py-1 text-right font-normal">
                        Previsto
                      </th>
                      <th scope="col" className="py-1 text-right font-normal">
                        Real
                      </th>
                      <th scope="col" className="py-1 text-right font-normal">
                        Diferencia
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.map((row) => (
                      <tr key={row.id} className="border-t">
                        <th scope="row" className="py-1.5 text-left font-normal">
                          {row.name}
                        </th>
                        <td className="py-1.5 text-right">{money(row.planned)}</td>
                        <td className="py-1.5 text-right">{money(row.actual)}</td>
                        <td className="py-1.5 text-right">
                          {formatSignedMoney(row.planned - row.actual, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Distribución del gasto real</h2>
            </CardTitle>
            <CardDescription>
              Incluye lo que te pagaste a ti (ahorros e inversiones).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {slices.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Aún no registras gastos reales este mes.
              </p>
            ) : (
              <SpendingDonut slices={slices} total={summary.costs.actual} currency={currency} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Mayores sobregastos</h2>
            </CardTitle>
            <CardDescription>Categorías donde el real superó lo previsto.</CardDescription>
          </CardHeader>
          <CardContent>
            {top.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                ¡Bien! Ninguna categoría supera lo previsto.
              </p>
            ) : (
              <ol className="grid gap-3">
                {top.map((c, index) => (
                  <li key={c.id} className="grid grid-cols-[auto_1fr_auto] items-start gap-3">
                    <span className="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-full text-xs font-medium">
                      {index + 1}
                    </span>
                    <span>
                      <span className="block font-medium">{c.name}</span>
                      <span className="text-muted-foreground text-xs">
                        Previsto {money(c.planned)} · real {money(c.actual)}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="text-negative flex items-center justify-end gap-1 font-semibold tabular-nums">
                        <TriangleAlert className="size-4" aria-hidden="true" />+{money(c.overspend)}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {c.overspendRatio === null
                          ? "sin previsto"
                          : `${formatPercent(c.overspendRatio)} más`}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="text-sm">
        <Link href="/historial" className="text-muted-foreground hover:text-foreground underline">
          Ver la tendencia de los últimos 12 meses →
        </Link>
      </p>
    </>
  );
}
