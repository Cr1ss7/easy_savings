import type { ReactNode } from "react";

import { formatMoney } from "@/lib/budget/money";
import type { Cents } from "@/lib/domain/types";

/**
 * Piezas comunes de las gráficas. Reglas (guía de visualización):
 *  - El texto usa los colores de texto, NUNCA el color de la serie; la identidad
 *    la da la muestra de color junto al texto.
 *  - Leyenda siempre presente con 2+ series.
 *  - Ejes y cuadrícula recesivos (línea fina, sin guiones).
 */

export const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 12 } as const;
export const GRID_STROKE = "var(--chart-grid)";
export const AXIS_STROKE = "var(--chart-axis)";

/** Muestra de color + texto (leyendas y tooltips). */
export function Swatch({ color, shape = "square" }: { color: string; shape?: "square" | "line" }) {
  return shape === "line" ? (
    <span
      aria-hidden="true"
      className="inline-block h-0.5 w-3 shrink-0 rounded-full"
      style={{ background: color }}
    />
  ) : (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 rounded-sm"
      style={{ background: color }}
    />
  );
}

export function ChartLegend({
  items,
  shape,
}: {
  items: { label: string; color: string }[];
  shape?: "square" | "line";
}) {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <Swatch color={item.color} shape={shape} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function TooltipBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-popover text-popover-foreground ring-foreground/10 grid min-w-44 gap-1 rounded-lg px-3 py-2 text-xs shadow-md ring-1">
      <p className="font-medium">{title}</p>
      {children}
    </div>
  );
}

export function TooltipRow({
  color,
  label,
  value,
  shape,
}: {
  color?: string;
  label: string;
  value: string;
  shape?: "square" | "line";
}) {
  return (
    <p className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground flex items-center gap-1.5">
        {color ? <Swatch color={color} shape={shape} /> : null}
        {label}
      </span>
      <span className="font-medium tabular-nums">{value}</span>
    </p>
  );
}

const compactFormatters = new Map<string, Intl.NumberFormat>();

/**
 * Marcas del eje en dinero: completas por debajo de 10,000 ($1,500) y compactas
 * por encima ($12 mil). Un solo estilo por eje, decidido por el valor máximo.
 */
export function axisMoneyFormatter(maxAbsCents: Cents, currency: string) {
  if (Math.abs(maxAbsCents) < 1_000_000) {
    return (cents: number) =>
      formatMoney(Math.round(cents / 100) * 100, currency).replace(/\.00$/, "");
  }
  const key = currency;
  let fmt = compactFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat("es-SV", {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    });
    compactFormatters.set(key, fmt);
  }
  const f = fmt;
  return (cents: number) => f.format(cents / 100);
}
