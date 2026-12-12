"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";

import {
  AXIS_STROKE,
  AXIS_TICK,
  axisMoneyFormatter,
  ChartLegend,
  GRID_STROKE,
  TooltipBox,
  TooltipRow,
} from "@/components/charts/chart-parts";
import { formatMoney } from "@/lib/budget/money";
import type { HistoryPoint } from "@/lib/budget/reports";

const SERIES = [
  { key: "income", label: "Ingresos", color: "var(--chart-series-1)" },
  { key: "costs", label: "Gastos", color: "var(--chart-series-2)" },
  { key: "balance", label: "Saldo", color: "var(--chart-series-3)" },
] as const;

type Mode = "actual" | "planned";

/**
 * Tendencia de ingresos, gastos y saldo (últimos 12 meses). Un solo eje (todo
 * en la misma moneda). Líneas de 2px, puntos de 8px con anillo del color de la
 * superficie, cruz + tooltip al pasar el cursor. Los meses sin presupuesto son
 * huecos (no se dibujan como 0). La tabla de la página es la vista accesible.
 */
export function HistoryChart({ points, currency }: { points: HistoryPoint[]; currency: string }) {
  const [mode, setMode] = useState<Mode>("actual");

  const data = points.map((p) => ({
    label: p.label,
    hasData: p.hasData,
    income: p.income ? p.income[mode] : null,
    costs: p.costs ? p.costs[mode] : null,
    balance: p.balance ? p.balance[mode] : null,
  }));
  const max = Math.max(
    1,
    ...data.flatMap((d) => [d.income, d.costs, d.balance].map((v) => Math.abs(v ?? 0))),
  );
  const tick = axisMoneyFormatter(max, currency);
  const hasNegative = data.some((d) => (d.balance ?? 0) < 0);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ChartLegend items={SERIES.map((s) => ({ label: s.label, color: s.color }))} shape="line" />
        <div
          role="group"
          aria-label="Montos a mostrar"
          className="bg-muted inline-flex rounded-lg p-0.5 text-xs"
        >
          {(
            [
              ["actual", "Real"],
              ["planned", "Previsto"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className="focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:text-foreground text-muted-foreground rounded-md px-2.5 py-1 font-medium outline-none focus-visible:ring-3 aria-pressed:shadow-sm"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <LineChart
        responsive
        data={data}
        margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
        style={{ width: "100%", height: 300 }}
      >
        <CartesianGrid vertical={false} stroke={GRID_STROKE} />
        <XAxis
          dataKey="label"
          tick={AXIS_TICK}
          stroke={AXIS_STROKE}
          tickLine={false}
          interval="preserveStartEnd"
        />
        <YAxis
          tick={AXIS_TICK}
          tickFormatter={tick}
          stroke={AXIS_STROKE}
          tickLine={false}
          axisLine={false}
          width={72}
          allowDecimals={false}
        />
        {hasNegative ? <ReferenceLine y={0} stroke={AXIS_STROKE} /> : null}
        <Tooltip
          cursor={{ stroke: AXIS_STROKE, strokeWidth: 1 }}
          content={({ active, payload, label }) => {
            const row = active
              ? (payload?.[0]?.payload as (typeof data)[number] | undefined)
              : undefined;
            if (!row) return null;
            return (
              <TooltipBox title={`${label ?? ""} · ${mode === "actual" ? "real" : "previsto"}`}>
                {row.hasData ? (
                  SERIES.map((s) => (
                    <TooltipRow
                      key={s.key}
                      color={s.color}
                      shape="line"
                      label={s.label}
                      value={formatMoney(row[s.key], currency)}
                    />
                  ))
                ) : (
                  <p className="text-muted-foreground">Sin presupuesto este mes</p>
                )}
              </TooltipBox>
            );
          }}
        />
        {SERIES.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.label}
            // Rectas entre meses: una curva sugeriría valores intermedios que no existen.
            type="linear"
            stroke={s.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={{ r: 4, fill: s.color, stroke: "var(--card)", strokeWidth: 2 }}
            activeDot={{ r: 6, fill: s.color, stroke: "var(--card)", strokeWidth: 2 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </div>
  );
}
