import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { HistoryChart } from "@/components/charts/history-chart";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { formatMoney } from "@/lib/budget/money";
import {
  comparePeriods,
  currentPeriod,
  formatPeriod,
  MAX_YEAR,
  MIN_YEAR,
  parsePeriodParam,
  periodParam,
  periodPath,
  previousPeriod,
} from "@/lib/budget/periods";
import { buildHistory, lastPeriods } from "@/lib/budget/reports";
import type { Cents } from "@/lib/domain/types";
import { getRepositories } from "@/lib/repositories";

export const metadata: Metadata = { title: "Historial" };

const WINDOW = 12;

/**
 * Historial: tendencia de ingresos, gastos y saldo en 12 meses que terminan en
 * `?hasta=AAAA-MM` (validado) o en el mes actual.
 */
export default async function HistoryPage(props: PageProps<"/historial">) {
  await requireUser();
  const [repos, searchParams] = await Promise.all([getRepositories(), props.searchParams]);
  const now = currentPeriod();
  let end = parsePeriodParam(searchParams.hasta) ?? now;
  // La ventana completa debe caber en los años permitidos.
  if (end.year < MIN_YEAR + 1) end = { year: MIN_YEAR + 1, month: 1 };

  const window = lastPeriods(end, WINDOW);
  const [totals, profile] = await Promise.all([
    repos.reports.totalsBetween(window[0], window[window.length - 1]),
    repos.profiles.getCurrent(),
  ]);
  const currency = profile?.currency ?? "USD";
  const points = buildHistory(window, totals);
  const withData = points.filter((p) => p.hasData);

  // Ventana anterior: termina justo antes de la actual. Siguiente: 12 meses después.
  const prevEndParam = periodParam(previousPeriod(window[0]));
  const nextEnd = { year: end.year + 1, month: end.month };
  const canGoForward = comparePeriods(end, now) < 0 && nextEnd.year <= MAX_YEAR;
  const money = (cents: Cents | undefined) => formatMoney(cents ?? 0, currency);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Historial</h1>
          <p className="text-muted-foreground text-sm">
            {formatPeriod(window[0])} – {formatPeriod(end)}
          </p>
        </div>
        <nav aria-label="Cambiar periodo" className="flex items-center gap-1">
          <Link
            href={`/historial?hasta=${prevEndParam}`}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <ChevronLeft aria-hidden="true" />
            12 meses antes
          </Link>
          {canGoForward ? (
            <Link
              href={
                comparePeriods(nextEnd, now) >= 0
                  ? "/historial"
                  : `/historial?hasta=${periodParam(nextEnd)}`
              }
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              12 meses después
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : null}
        </nav>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Ingresos, gastos y saldo</h2>
          </CardTitle>
          <CardDescription>
            {withData.length === 0
              ? "No hay meses con presupuesto en este periodo."
              : `${withData.length} de ${WINDOW} meses con presupuesto. Los meses sin presupuesto aparecen como huecos.`}
          </CardDescription>
        </CardHeader>
        {withData.length > 0 ? (
          <CardContent>
            <HistoryChart points={points} currency={currency} />
          </CardContent>
        ) : null}
      </Card>

      {withData.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Detalle por mes</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm tabular-nums">
              <caption className="sr-only">
                Ingresos, gastos, saldo y ahorro reales (y previstos) por mes
              </caption>
              <thead className="text-muted-foreground text-xs">
                <tr>
                  <th scope="col" className="py-1 text-left font-normal">
                    Mes
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Ingresos
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Gastos
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Saldo real
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Saldo previsto
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Yo futuro
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...withData].reverse().map((p) => (
                  <tr key={`${p.year}-${p.month}`} className="border-t">
                    <th scope="row" className="py-2 text-left font-normal">
                      <Link href={periodPath(p)} className="hover:underline">
                        {formatPeriod(p)}
                      </Link>
                      {p.status === "closed" ? (
                        <span className="text-muted-foreground ml-1 text-xs">(cerrado)</span>
                      ) : null}
                    </th>
                    <td className="py-2 text-right">{money(p.income?.actual)}</td>
                    <td className="py-2 text-right">{money(p.costs?.actual)}</td>
                    <td
                      className={
                        (p.balance?.actual ?? 0) < 0
                          ? "text-negative py-2 text-right font-medium"
                          : "py-2 text-right font-medium"
                      }
                    >
                      {money(p.balance?.actual)}
                    </td>
                    <td className="text-muted-foreground py-2 text-right">
                      {money(p.balance?.planned)}
                    </td>
                    <td className="py-2 text-right">{money(p.futureSelf?.actual)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
