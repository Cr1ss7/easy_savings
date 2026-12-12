"use client";

import { useState } from "react";

import { CalculatorField } from "@/components/education/calculator-field";
import { formatMoney, parseMoneyInput } from "@/lib/budget/money";
import { currentPeriod, formatPeriod, type Period } from "@/lib/budget/periods";
import { formatDuration, MAX_DEBT_CENTS, parseRateInput, simulateDebt } from "@/lib/finance/debt";

function addMonths({ year, month }: Period, count: number): Period {
  const index = year * 12 + (month - 1) + count;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * Calculadora de deuda: cuánto tiempo y cuánto interés cuesta pagar un préstamo
 * o una tarjeta con una cuota fija. Todo se calcula en el navegador.
 */
export function DebtCalculator({ currency }: { currency: string }) {
  const [balanceText, setBalanceText] = useState("2,000.00");
  const [rateText, setRateText] = useState("34.99");
  const [paymentText, setPaymentText] = useState("100.00");
  const money = (cents: number) => formatMoney(cents, currency);

  const balance = parseMoneyInput(balanceText);
  const rate = parseRateInput(rateText);
  const payment = parseMoneyInput(paymentText);

  const balanceError = !balance.ok
    ? balance.error
    : balance.value === null || balance.value <= 0
      ? "Escribe cuánto debes."
      : balance.value > MAX_DEBT_CENTS
        ? "El máximo es $10,000,000.00."
        : null;
  const paymentError = !payment.ok
    ? payment.error
    : payment.value === null || payment.value <= 0
      ? "Escribe cuánto pagas al mes."
      : null;
  const rateError = rateText.trim() === "" ? "Escribe la tasa anual." : rate.ok ? null : rate.error;

  const ready = !balanceError && !paymentError && !rateError && balance.ok && payment.ok && rate.ok;
  const result = ready
    ? simulateDebt({
        balance: balance.value!,
        annualRateBp: rate.bp,
        monthlyPayment: payment.value!,
      })
    : null;

  return (
    <div className="grid gap-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <CalculatorField
          label="Lo que debes"
          prefix="$"
          value={balanceText}
          onChange={setBalanceText}
          error={balanceError}
        />
        <CalculatorField
          label="Tasa de interés anual"
          suffix="%"
          value={rateText}
          onChange={setRateText}
          error={rateError}
          hint="Búscala en tu estado de cuenta (tasa nominal anual)."
        />
        <CalculatorField
          label="Pago mensual"
          prefix="$"
          value={paymentText}
          onChange={setPaymentText}
          error={paymentError}
        />
      </div>

      <div role="status" aria-live="polite" className="bg-muted/50 rounded-xl p-4">
        {!result ? (
          <p className="text-muted-foreground text-sm">
            Completa los tres datos para ver el resultado.
          </p>
        ) : result.ok ? (
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground text-xs">Tiempo para pagarla</dt>
              <dd className="text-xl font-semibold">{formatDuration(result.months)}</dd>
              <dd className="text-muted-foreground text-xs">
                Terminarías en {formatPeriod(addMonths(currentPeriod(), result.months))}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Intereses que pagarías</dt>
              <dd className="text-negative text-xl font-semibold">{money(result.totalInterest)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Total pagado</dt>
              <dd className="text-xl font-semibold">{money(result.totalPaid)}</dd>
              <dd className="text-muted-foreground text-xs">
                Último pago: {money(result.lastPayment)}
              </dd>
            </div>
          </dl>
        ) : result.reason === "payment_too_low" ? (
          <p className="text-negative text-sm font-medium">
            Con ese pago nunca terminarías: no alcanza ni para el interés del mes. Necesitas pagar
            más de {money((result.minimumPayment ?? 1) - 1)} al mes.
          </p>
        ) : result.reason === "too_long" ? (
          <p className="text-negative text-sm font-medium">
            Con ese pago tardarías más de 50 años. Intenta con un pago mayor.
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">Revisa los datos.</p>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Estimación: interés mensual = tasa anual ÷ 12 sobre el saldo. Tu banco puede usar otro
        método y cobrar comisiones o seguros, así que el resultado real puede variar.
      </p>
    </div>
  );
}
