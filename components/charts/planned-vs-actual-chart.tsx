"use client";

import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts";

import {
  AXIS_STROKE,
  AXIS_TICK,
  axisMoneyFormatter,
  ChartLegend,
  GRID_STROKE,
  TooltipBox,
  TooltipRow,
} from "@/components/charts/chart-parts";
import { formatMoney, formatSignedMoney } from "@/lib/budget/money";
import type { CategoryComparison } from "@/lib/budget/reports";

const PLANNED = "var(--chart-planned)";
const ACTUAL = "var(--chart-actual)";

/**
 * Previsto vs real por categoría: barras horizontales (los nombres largos se
 * leen bien en el celular), un solo tono en dos intensidades. Barras de 10px
 * (dos por categoría, juntas ≤ 24px), punta redondeada de 4px, base recta.
 */
export function PlannedVsActualChart({
  data,
  currency,
}: {
  data: CategoryComparison[];
  currency: string;
}) {
  const max = Math.max(1, ...data.flatMap((d) => [Math.abs(d.planned), Math.abs(d.actual)]));
  const tick = axisMoneyFormatter(max, currency);
  const height = data.length * 44 + 32;

  return (
    <div className="grid gap-3">
      <ChartLegend
        items={[
          { label: "Previsto", color: PLANNED },
          { label: "Real", color: ACTUAL },
        ]}
      />
      <BarChart
        responsive
        data={data}
        layout="vertical"
        barGap={2}
        barCategoryGap="28%"
        margin={{ top: 0, right: 8, bottom: 0, left: 0 }}
        style={{ width: "100%", height }}
      >
        <CartesianGrid horizontal={false} stroke={GRID_STROKE} />
        <XAxis
          type="number"
          tick={AXIS_TICK}
          tickFormatter={tick}
          stroke={AXIS_STROKE}
          tickLine={false}
          allowDecimals={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={112}
          tick={AXIS_TICK}
          stroke={AXIS_STROKE}
          tickLine={false}
          interval={0}
          tickFormatter={(name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name)}
        />
        <Tooltip
          cursor={{ fill: "var(--muted)", opacity: 0.5 }}
          content={({ active, payload }) => {
            const row = active
              ? (payload?.[0]?.payload as CategoryComparison | undefined)
              : undefined;
            if (!row) return null;
            return (
              <TooltipBox title={row.name}>
                <TooltipRow
                  color={PLANNED}
                  label="Previsto"
                  value={formatMoney(row.planned, currency)}
                />
                <TooltipRow color={ACTUAL} label="Real" value={formatMoney(row.actual, currency)} />
                <TooltipRow
                  label="Diferencia"
                  value={formatSignedMoney(row.planned - row.actual, currency)}
                />
                {row.overspent ? <p className="text-negative font-medium">⚠ Sobregasto</p> : null}
              </TooltipBox>
            );
          }}
        />
        <Bar
          dataKey="planned"
          name="Previsto"
          fill={PLANNED}
          maxBarSize={10}
          radius={[0, 4, 4, 0]}
          isAnimationActive={false}
        />
        <Bar
          dataKey="actual"
          name="Real"
          fill={ACTUAL}
          maxBarSize={10}
          radius={[0, 4, 4, 0]}
          isAnimationActive={false}
        />
      </BarChart>
    </div>
  );
}
