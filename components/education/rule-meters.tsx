import { CircleCheck, CircleHelp, TriangleAlert } from "lucide-react";

import { formatMoney, formatPercent } from "@/lib/budget/money";
import type { Analysis503020, BucketResult } from "@/lib/finance/rule503020";

/**
 * Lista de medidores 50/30/20: por grupo, nombre · barra · cifra, con una marca
 * en la meta. Relleno y pista del mismo tono; el estado (por encima / por debajo
 * de la meta) lo dicen un icono y un texto, nunca solo el color.
 */

function statusInfo(bucket: BucketResult) {
  switch (bucket.status) {
    case "over":
      return { Icon: TriangleAlert, text: "Por encima de la meta", className: "text-negative" };
    case "under":
      return { Icon: TriangleAlert, text: "Por debajo de la meta", className: "text-negative" };
    case "ok":
      return { Icon: CircleCheck, text: "Dentro de la meta", className: "text-positive" };
    default:
      return {
        Icon: CircleHelp,
        text: "Sin ingresos para comparar",
        className: "text-muted-foreground",
      };
  }
}

export function RuleMeters({ analysis, currency }: { analysis: Analysis503020; currency: string }) {
  return (
    <ul className="grid gap-5">
      {analysis.buckets.map((bucket) => {
        const { Icon, text, className } = statusInfo(bucket);
        const share = bucket.share ?? 0;
        const width = Math.max(0, Math.min(1, share)) * 100;
        return (
          <li key={bucket.group} className="grid gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="font-medium">
                {bucket.label}{" "}
                <span className="text-muted-foreground text-xs font-normal">
                  meta {formatPercent(bucket.target)}
                </span>
              </span>
              <span className="text-sm tabular-nums">
                <span className="font-semibold">{formatPercent(bucket.share)}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {formatMoney(bucket.amount, currency)}
                </span>
              </span>
            </div>
            <div
              role="meter"
              aria-label={`${bucket.label}: ${formatPercent(bucket.share)} de los ingresos (meta ${formatPercent(bucket.target)})`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(share * 100)}
              className="relative h-2.5 w-full rounded-full"
              style={{ background: "var(--meter-track)" }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${width}%`, background: "var(--meter-fill)" }}
              />
              <span
                aria-hidden="true"
                className="bg-foreground absolute -top-1 h-4.5 w-0.5 rounded-full"
                style={{ left: `calc(${bucket.target * 100}% - 1px)` }}
              />
            </div>
            <p className={`flex items-center gap-1 text-xs ${className}`}>
              <Icon className="size-3.5" aria-hidden="true" />
              {text}
              {share > 1 ? (
                <span className="text-muted-foreground">(supera tus ingresos)</span>
              ) : null}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
