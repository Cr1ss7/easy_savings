import type { Metadata } from "next";
import Link from "next/link";

import { DebtCalculator } from "@/components/education/debt-calculator";
import { EmergencyCalculator } from "@/components/education/emergency-calculator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { currentPeriod } from "@/lib/budget/periods";
import { lastPeriods, summaryFromTotals } from "@/lib/budget/reports";
import { getRepositories } from "@/lib/repositories";

export const metadata: Metadata = { title: "Calculadoras" };

/** Promedio entero de centavos (redondeado). */
function average(values: number[]): number {
  return values.length === 0 ? 0 : Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * Calculadoras de fondo de emergencia y de deuda. Corren en el navegador: no se
 * envía ni se guarda nada. Los valores sugeridos salen de los últimos 3 meses
 * con datos reales del usuario.
 */
export default async function CalculatorsPage() {
  await requireUser();
  const repos = await getRepositories();
  const window = lastPeriods(currentPeriod(), 3);
  const [totals, profile] = await Promise.all([
    repos.reports.totalsBetween(window[0], window[window.length - 1]),
    repos.profiles.getCurrent(),
  ]);
  const currency = profile?.currency ?? "USD";
  const summaries = totals.map(summaryFromTotals).filter((s) => s.spending.actual > 0);

  return (
    <div className="grid gap-6">
      <div>
        <Link href="/educacion" className="text-muted-foreground text-sm hover:underline">
          ← Educación financiera
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Calculadoras</h1>
        <p className="text-muted-foreground text-sm">
          Se calculan en tu dispositivo; lo que escribas aquí no se guarda.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Fondo de emergencia</h2>
          </CardTitle>
          <CardDescription>
            Dinero apartado para imprevistos (pérdida de empleo, salud, reparaciones). Se mide en
            meses de gastos que podrías cubrir sin ingresos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <EmergencyCalculator
            currency={currency}
            suggestedExpenses={average(summaries.map((s) => s.spending.actual))}
            suggestedContribution={average(summaries.map((s) => s.futureSelf.actual))}
            basedOnMonths={summaries.length}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>¿Cuánto me cuesta una deuda?</h2>
          </CardTitle>
          <CardDescription>
            Tiempo e intereses para pagar un préstamo o una tarjeta de crédito con un pago fijo
            mensual.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DebtCalculator currency={currency} />
        </CardContent>
      </Card>

      <p className="text-muted-foreground text-xs">
        Información educativa; no es asesoría financiera profesional.
      </p>
    </div>
  );
}
