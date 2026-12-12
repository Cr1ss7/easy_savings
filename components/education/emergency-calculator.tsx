"use client";

import { useState } from "react";

import { CalculatorField } from "@/components/education/calculator-field";
import { formatAmountInput, formatMoney, parseMoneyInput } from "@/lib/budget/money";
import type { Cents } from "@/lib/domain/types";
import { formatDuration } from "@/lib/finance/debt";
import { emergencyFund, MAX_TARGET_MONTHS, MIN_TARGET_MONTHS } from "@/lib/finance/emergency";

const monthsFormat = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });

/**
 * Calculadora de fondo de emergencia: cuántos meses de gastos cubre lo que
 * tienes ahorrado y cuánto te falta para la meta. Los valores iniciales vienen
 * de tus últimos meses (gasto sin ahorros y lo que le pagaste a tu yo futuro).
 */
export function EmergencyCalculator({
  currency,
  suggestedExpenses,
  suggestedContribution,
  basedOnMonths,
}: {
  currency: string;
  suggestedExpenses: Cents;
  suggestedContribution: Cents;
  basedOnMonths: number;
}) {
  const [savedText, setSavedText] = useState("");
  const [expensesText, setExpensesText] = useState(formatAmountInput(suggestedExpenses || null));
  const [targetText, setTargetText] = useState("6");
  const [contributionText, setContributionText] = useState(
    formatAmountInput(suggestedContribution || null),
  );
  const money = (cents: number) => formatMoney(cents, currency);

  const saved = parseMoneyInput(savedText);
  const expenses = parseMoneyInput(expensesText);
  const contribution = parseMoneyInput(contributionText);
  const targetMonths = /^\d{1,2}$/.test(targetText.trim()) ? Number(targetText.trim()) : NaN;

  const NEGATIVE = "No puede ser negativo.";
  const savedError = !saved.ok ? saved.error : (saved.value ?? 0) < 0 ? NEGATIVE : null;
  const expensesError = !expenses.ok
    ? expenses.error
    : !expenses.value || expenses.value <= 0
      ? "Escribe cuánto gastas al mes."
      : null;
  const contributionError = !contribution.ok
    ? contribution.error
    : (contribution.value ?? 0) < 0
      ? NEGATIVE
      : null;
  const targetError =
    Number.isInteger(targetMonths) &&
    targetMonths >= MIN_TARGET_MONTHS &&
    targetMonths <= MAX_TARGET_MONTHS
      ? null
      : `Elige entre ${MIN_TARGET_MONTHS} y ${MAX_TARGET_MONTHS} meses.`;

  const ready = !savedError && !expensesError && !contributionError && !targetError && expenses.ok;
  const result = ready
    ? emergencyFund({
        saved: (saved.ok && saved.value) || 0,
        monthlyExpenses: expenses.ok && expenses.value ? expenses.value : 0,
        targetMonths,
        monthlyContribution: (contribution.ok && contribution.value) || 0,
      })
    : null;
  const progress =
    result && result.monthsCovered !== null ? Math.min(1, result.monthsCovered / targetMonths) : 0;

  return (
    <div className="grid gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <CalculatorField
          label="Ahorro disponible para emergencias"
          prefix="$"
          value={savedText}
          onChange={setSavedText}
          error={savedError}
          placeholder="0.00"
        />
        <CalculatorField
          label="Gasto mensual"
          prefix="$"
          value={expensesText}
          onChange={setExpensesText}
          error={expensesError}
          hint={
            basedOnMonths > 0
              ? `Promedio de tus últimos ${basedOnMonths === 1 ? "mes" : `${basedOnMonths} meses`} (sin contar ahorros).`
              : "Lo que gastas en un mes normal."
          }
        />
        <CalculatorField
          label="Meta (meses de gastos)"
          suffix="meses"
          inputMode="numeric"
          value={targetText}
          onChange={setTargetText}
          error={targetError}
          hint="Lo habitual es entre 3 y 6 meses."
        />
        <CalculatorField
          label="Aporte mensual al fondo"
          prefix="$"
          value={contributionText}
          onChange={setContributionText}
          error={contributionError}
          placeholder="0.00"
        />
      </div>

      <div role="status" aria-live="polite" className="bg-muted/50 grid gap-4 rounded-xl p-4">
        {!result ? (
          <p className="text-muted-foreground text-sm">Completa los datos para ver el resultado.</p>
        ) : (
          <>
            <div className="grid gap-1.5">
              <p className="text-sm">
                Tu fondo cubre{" "}
                <span className="text-xl font-semibold">
                  {result.monthsCovered === null ? "—" : monthsFormat.format(result.monthsCovered)}
                </span>{" "}
                {result.monthsCovered === 1 ? "mes" : "meses"} de gastos (meta: {targetMonths}).
              </p>
              <div
                role="meter"
                aria-label="Avance hacia la meta del fondo de emergencia"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                className="h-2.5 w-full rounded-full"
                style={{ background: "var(--meter-track)" }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${progress * 100}%`, background: "var(--meter-fill)" }}
                />
              </div>
            </div>
            <dl className="grid gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground text-xs">Meta</dt>
                <dd className="text-lg font-semibold">{money(result.target)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Te falta</dt>
                <dd className="text-lg font-semibold">{money(result.missing)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Tiempo para llegar</dt>
                <dd className="text-lg font-semibold">
                  {result.monthsToGoal === 0
                    ? "¡Ya llegaste!"
                    : result.monthsToGoal === null
                      ? "Define un aporte mensual"
                      : formatDuration(result.monthsToGoal)}
                </dd>
              </div>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}
