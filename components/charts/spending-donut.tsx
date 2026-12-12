"use client";

import { Pie, PieChart, Tooltip } from "recharts";

import { Swatch, TooltipBox, TooltipRow } from "@/components/charts/chart-parts";
import { formatMoney, formatPercent } from "@/lib/budget/money";
import type { DonutSlice } from "@/lib/budget/reports";
import type { Cents } from "@/lib/domain/types";

/** Orden FIJO de la paleta categórica; "Otras" siempre en gris. */
const SLOT_COLORS = [
  "var(--chart-cat-1)",
  "var(--chart-cat-2)",
  "var(--chart-cat-3)",
  "var(--chart-cat-4)",
  "var(--chart-cat-5)",
];
const OTHER_COLOR = "var(--chart-other)";

function colorFor(slice: DonutSlice, index: number): string {
  return slice.isOther ? OTHER_COLOR : SLOT_COLORS[index % SLOT_COLORS.length];
}

/**
 * Distribución del gasto real (dona, como pide la plantilla). Para no depender
 * de leer ángulos ni del color, la leyenda al lado lista cada parte con su monto
 * y porcentaje (hace de "vista de tabla"). Separación de 2px entre porciones.
 */
export function SpendingDonut({
  slices,
  total,
  currency,
}: {
  slices: DonutSlice[];
  total: Cents;
  currency: string;
}) {
  const data = slices.map((slice, index) => ({ ...slice, fill: colorFor(slice, index) }));

  return (
    <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,13rem)_1fr]">
      <div className="relative mx-auto aspect-square w-full max-w-52">
        <PieChart responsive style={{ width: "100%", height: "100%" }}>
          <Pie
            data={data}
            dataKey="amount"
            nameKey="name"
            innerRadius="62%"
            outerRadius="100%"
            stroke="var(--card)"
            strokeWidth={2}
            startAngle={90}
            endAngle={-270}
            isAnimationActive={false}
          />
          <Tooltip
            content={({ active, payload }) => {
              const row = active
                ? (payload?.[0]?.payload as (typeof data)[number] | undefined)
                : undefined;
              if (!row) return null;
              return (
                <TooltipBox title={row.name}>
                  <TooltipRow
                    color={row.fill}
                    label="Gasto real"
                    value={formatMoney(row.amount, currency)}
                  />
                  <TooltipRow label="Parte del total" value={formatPercent(row.share)} />
                </TooltipBox>
              );
            }}
          />
        </PieChart>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-muted-foreground text-xs">Total real</span>
          <span className="text-base font-semibold">{formatMoney(total, currency)}</span>
        </div>
      </div>

      <table className="w-full text-sm">
        <caption className="sr-only">Distribución del gasto real por categoría</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Categoría</th>
            <th scope="col">Monto</th>
            <th scope="col">Parte</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.key} className="border-b last:border-0">
              <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                <span className="flex min-w-0 items-center gap-2">
                  <Swatch color={row.fill} />
                  <span className="truncate" title={row.name}>
                    {row.name}
                  </span>
                </span>
              </th>
              <td className="py-1.5 text-right tabular-nums">
                {formatMoney(row.amount, currency)}
              </td>
              <td className="text-muted-foreground w-14 py-1.5 text-right tabular-nums">
                {formatPercent(row.share)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
