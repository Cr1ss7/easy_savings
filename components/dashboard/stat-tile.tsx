import { cn } from "cn";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";

import { formatMoney, formatSignedMoney } from "@/lib/budget/money";
import type { Cents } from "@/lib/domain/types";

/**
 * Tarjeta de cifra: etiqueta · valor · nota opcional. Con `tone="sign"` el valor
 * se pinta en verde/rojo según el signo y lleva icono + texto (el significado
 * nunca depende solo del color).
 */
export function StatTile({
  label,
  value,
  currency,
  tone = "neutral",
  signed = false,
  note,
}: {
  label: string;
  value: Cents;
  currency: string;
  tone?: "neutral" | "sign";
  signed?: boolean;
  note?: string;
}) {
  const positive = value > 0;
  const negative = value < 0;
  const Icon = positive ? TrendingUp : negative ? TrendingDown : Minus;
  const toneClass =
    tone === "sign" ? (positive ? "text-positive" : negative ? "text-negative" : "") : "";

  return (
    <div className="bg-card ring-foreground/10 grid content-start gap-1 rounded-xl p-4 ring-1">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className={cn("flex items-center gap-1.5 text-2xl font-semibold", toneClass)}>
        {tone === "sign" ? <Icon className="size-5 shrink-0" aria-hidden="true" /> : null}
        {signed ? formatSignedMoney(value, currency) : formatMoney(value, currency)}
      </p>
      {note ? <p className="text-muted-foreground text-xs">{note}</p> : null}
    </div>
  );
}
