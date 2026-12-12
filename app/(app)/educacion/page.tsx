import {
  BookOpen,
  Calculator,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Info,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { GroupMapping } from "@/components/education/group-mapping";
import { RuleMeters } from "@/components/education/rule-meters";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { budgetInputFromDetail, calculateBudget, savingsRate } from "@/lib/budget/calculations";
import { formatMoney, formatPercent } from "@/lib/budget/money";
import {
  comparePeriods,
  currentPeriod,
  formatPeriod,
  parsePeriodParam,
  periodParam,
  periodPath,
  type Period,
} from "@/lib/budget/periods";
import type { BudgetDetail, SpendingGroup } from "@/lib/domain/types";
import { analyze503020 } from "@/lib/finance/rule503020";
import { generateTips, type TipTone } from "@/lib/finance/tips";
import { getRepositories } from "@/lib/repositories";

export const metadata: Metadata = { title: "Educación financiera" };

const TONE: Record<TipTone, { Icon: typeof Info; label: string; className: string }> = {
  warning: { Icon: TriangleAlert, label: "Atención", className: "text-negative" },
  info: { Icon: Info, label: "Dato", className: "text-muted-foreground" },
  positive: { Icon: CircleCheck, label: "Bien", className: "text-positive" },
};

/**
 * Educación financiera del mes: tasa de ahorro, regla 50/30/20 (con mapeo
 * ajustable) y consejos automáticos. `?mes=AAAA-MM` y `?base=previsto` se
 * validan; cualquier otro valor se ignora.
 */
export default async function EducationPage(props: PageProps<"/educacion">) {
  await requireUser();
  const [repos, searchParams] = await Promise.all([getRepositories(), props.searchParams]);
  const [profile, budgets, liveCategories] = await Promise.all([
    repos.profiles.getCurrent(),
    repos.budgets.list(),
    repos.categories.list(),
  ]);
  const currency = profile?.currency ?? "USD";
  const now = currentPeriod();
  const requested = parsePeriodParam(searchParams.mes);
  const fallback = budgets.find((b) => comparePeriods(b, now) <= 0) ?? budgets[0];
  const hasCurrent = budgets.some((b) => comparePeriods(b, now) === 0);
  const period: Period = requested ?? (hasCurrent || !fallback ? now : fallback);
  const basis = searchParams.base === "previsto" ? "planned" : "actual";

  const detail = await repos.budgets.getByPeriod(period.year, period.month);
  const older = budgets.find((b) => comparePeriods(b, period) < 0);
  const newer = [...budgets].reverse().find((b) => comparePeriods(b, period) > 0);
  const query = (p: Period, base = basis) =>
    `/educacion?mes=${periodParam(p)}${base === "planned" ? "&base=previsto" : ""}`;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Educación financiera</h1>
          <p className="text-muted-foreground text-sm">Tus números de {formatPeriod(period)}</p>
        </div>
        <nav aria-label="Cambiar de mes" className="flex items-center gap-1">
          {older ? (
            <Link
              href={query(older)}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes anterior: ${formatPeriod(older)}`}
            >
              <ChevronLeft aria-hidden="true" />
              <span className="hidden sm:inline">{formatPeriod(older)}</span>
            </Link>
          ) : null}
          {newer ? (
            <Link
              href={query(newer)}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              aria-label={`Mes siguiente: ${formatPeriod(newer)}`}
            >
              <span className="hidden sm:inline">{formatPeriod(newer)}</span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : null}
        </nav>
      </div>

      {!detail ? (
        <Card className="max-w-lg">
          <CardHeader>
            <CardTitle>
              <h2>Aún no hay presupuesto para {formatPeriod(period)}</h2>
            </CardTitle>
            <CardDescription>
              Crea el mes para ver tu análisis. Mientras tanto, puedes usar las calculadoras y el
              glosario.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href={periodPath(period)} className={buttonVariants({ variant: "outline" })}>
              Crear el mes
            </Link>
          </CardContent>
        </Card>
      ) : (
        <MonthAnalysis
          detail={detail}
          currency={currency}
          basis={basis}
          liveCategories={liveCategories.map((c) => ({ id: c.id, name: c.name, group: c.group }))}
          hrefActual={query(period, "actual")}
          hrefPlanned={query(period, "planned")}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/educacion/calculadoras"
          className="bg-card ring-foreground/10 hover:bg-muted focus-visible:ring-ring/50 grid gap-1 rounded-xl p-4 ring-1 outline-none focus-visible:ring-3"
        >
          <span className="flex items-center gap-2 font-medium">
            <Calculator className="size-4" aria-hidden="true" />
            Calculadoras
          </span>
          <span className="text-muted-foreground text-sm">
            Fondo de emergencia y cuánto tardas en pagar una deuda.
          </span>
        </Link>
        <Link
          href="/educacion/glosario"
          className="bg-card ring-foreground/10 hover:bg-muted focus-visible:ring-ring/50 grid gap-1 rounded-xl p-4 ring-1 outline-none focus-visible:ring-3"
        >
          <span className="flex items-center gap-2 font-medium">
            <BookOpen className="size-4" aria-hidden="true" />
            Glosario
          </span>
          <span className="text-muted-foreground text-sm">
            Presupuesto, saldo, interés compuesto, fondo de emergencia y más.
          </span>
        </Link>
      </div>

      <p className="text-muted-foreground text-xs">
        Información educativa con fines de aprendizaje; no es asesoría financiera profesional.
      </p>
    </div>
  );
}

function MonthAnalysis({
  detail,
  currency,
  basis,
  liveCategories,
  hrefActual,
  hrefPlanned,
}: {
  detail: BudgetDetail;
  currency: string;
  basis: "actual" | "planned";
  liveCategories: { id: string; name: string; group: SpendingGroup }[];
  hrefActual: string;
  hrefPlanned: string;
}) {
  const summary = calculateBudget(budgetInputFromDetail(detail));
  const groups = new Map(detail.categories.map((c) => [c.id, c.group] as const));
  const analysis = analyze503020(summary, groups, basis);
  const tips = generateTips(summary, analyze503020(summary, groups, "actual"), currency);
  const rate = savingsRate(summary);
  const money = (cents: number) => formatMoney(cents, currency);

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Tasa de ahorro</h2>
            </CardTitle>
            <CardDescription>Ahorro real ÷ ingreso real del mes.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <p className="text-5xl font-semibold">{formatPercent(rate)}</p>
            <p className="text-muted-foreground text-sm">
              {rate === null
                ? "Registra tus ingresos reales para calcularla."
                : `Le pagaste ${money(summary.futureSelf.actual)} a tu yo futuro de ${money(summary.income.actual)} que ganaste. Una meta común es el 20%.`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Regla 50/30/20</h2>
            </CardTitle>
            <CardDescription>
              Parte de tus ingresos {basis === "actual" ? "reales" : "previstos"} (
              {money(analysis.income)}) que va a necesidades, deseos y ahorro.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div
              role="group"
              aria-label="Base del análisis"
              className="bg-muted inline-flex justify-self-start rounded-lg p-0.5 text-xs"
            >
              <Link
                href={hrefActual}
                aria-current={basis === "actual" ? "true" : undefined}
                className="aria-[current]:bg-background aria-[current]:text-foreground text-muted-foreground rounded-md px-2.5 py-1 font-medium aria-[current]:shadow-sm"
              >
                Real
              </Link>
              <Link
                href={hrefPlanned}
                aria-current={basis === "planned" ? "true" : undefined}
                className="aria-[current]:bg-background aria-[current]:text-foreground text-muted-foreground rounded-md px-2.5 py-1 font-medium aria-[current]:shadow-sm"
              >
                Previsto
              </Link>
            </div>
            <RuleMeters analysis={analysis} currency={currency} />
            <p className="text-muted-foreground border-t pt-3 text-sm">
              {analysis.unallocated >= 0 ? "Sin asignar (sobrante): " : "Gastaste de más: "}
              <span className="text-foreground font-medium tabular-nums">
                {money(Math.abs(analysis.unallocated))}
              </span>
              {analysis.unallocatedShare !== null
                ? ` (${formatPercent(Math.abs(analysis.unallocatedShare))} de tus ingresos)`
                : null}
            </p>
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                Ajustar qué es necesidad, deseo o ahorro
              </summary>
              <div className="mt-3">
                <GroupMapping categories={liveCategories} />
              </div>
            </details>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Consejos para ti</h2>
          </CardTitle>
          <CardDescription>Generados a partir de tus números reales de este mes.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-3">
            {tips.map((tip) => {
              const { Icon, label, className } = TONE[tip.tone];
              return (
                <li key={tip.id} className="flex items-start gap-3 text-sm">
                  <span
                    className={`flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium ${className}`}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    <span className="w-16">{label}</span>
                  </span>
                  <span>{tip.text}</span>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
