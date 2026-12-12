import { savingsRate, topOverspentCategories, type BudgetSummary } from "@/lib/budget/calculations";
import { formatMoney, formatPercent } from "@/lib/budget/money";
import type { Analysis503020 } from "@/lib/finance/rule503020";

/**
 * Consejos automáticos a partir de los números del mes. Módulo PURO y
 * determinista (mismas cifras → mismos consejos). Reglas simples y explicables;
 * es información educativa, no asesoría financiera.
 */

export type TipTone = "warning" | "positive" | "info";

export interface Tip {
  id: string;
  tone: TipTone;
  text: string;
}

const TONE_ORDER: Record<TipTone, number> = { warning: 0, info: 1, positive: 2 };

/** Umbral para mencionar un sobregasto: al menos 10% y $1.00. */
const OVERSPEND_MIN_RATIO = 0.1;
const OVERSPEND_MIN_CENTS = 100;
const SAVINGS_GOAL = 0.2;
const SAVINGS_LOW = 0.1;

export function generateTips(
  summary: BudgetSummary,
  analysis: Analysis503020,
  currency = "USD",
  maxTips = 6,
): Tip[] {
  const money = (cents: number) => formatMoney(cents, currency);
  const tips: Tip[] = [];

  const hasActualData = summary.income.actual !== 0 || summary.costs.actual !== 0;
  if (!hasActualData) {
    return [
      {
        id: "sin-datos",
        tone: "info",
        text: "Aún no registras montos reales este mes. Cuando anotes tus ingresos y gastos reales, aquí verás consejos según tus números.",
      },
    ];
  }

  // 1. Saldo real negativo.
  if (summary.balance.actual < 0) {
    tips.push({
      id: "saldo-negativo",
      tone: "warning",
      text: `Este mes gastaste ${money(-summary.balance.actual)} más de lo que ganaste. Revisa qué gastos puedes reducir o posponer.`,
    });
  }

  // 2. Sobregasto por categoría ("Gastaste 27% más en Comida de lo previsto").
  for (const c of topOverspentCategories(summary, 3)) {
    if (c.overspend < OVERSPEND_MIN_CENTS) continue;
    if (c.overspendRatio === null) {
      tips.push({
        id: `sin-previsto-${c.id}`,
        tone: "warning",
        text: `Gastaste ${money(c.actual)} en ${c.name} sin haberlo previsto. Considera incluirlo en tu presupuesto del próximo mes.`,
      });
    } else if (c.overspendRatio >= OVERSPEND_MIN_RATIO) {
      tips.push({
        id: `sobregasto-${c.id}`,
        tone: "warning",
        text: `Gastaste ${formatPercent(c.overspendRatio)} más en ${c.name} de lo previsto (${money(c.overspend)} de más).`,
      });
    }
  }

  // 3. Ingresos por debajo de lo previsto.
  const incomeGap = summary.income.planned - summary.income.actual;
  if (
    summary.income.actual > 0 &&
    summary.income.planned > 0 &&
    incomeGap > summary.income.planned * 0.1
  ) {
    tips.push({
      id: "ingreso-bajo",
      tone: "info",
      text: `Tus ingresos reales fueron ${money(incomeGap)} menores de lo previsto. Ajustar el previsto te ayudará a planear con números realistas.`,
    });
  }

  // 4. Tasa de ahorro.
  const rate = savingsRate(summary);
  if (rate !== null) {
    if (rate >= SAVINGS_GOAL) {
      tips.push({
        id: "ahorro-meta",
        tone: "positive",
        text: `Tu tasa de ahorro es ${formatPercent(rate)}: alcanzaste la meta común del 20%. ¡Tu yo futuro te lo agradece!`,
      });
    } else if (rate < SAVINGS_LOW) {
      tips.push({
        id: "ahorro-bajo",
        tone: "warning",
        text: `Tu tasa de ahorro es ${formatPercent(rate)}. Una meta común es el 20%; empezar con un monto fijo apenas recibes tu ingreso ("págate primero") facilita llegar.`,
      });
    } else {
      tips.push({
        id: "ahorro-medio",
        tone: "info",
        text: `Tu tasa de ahorro es ${formatPercent(rate)}. Vas bien; la meta común es el 20%.`,
      });
    }
  }

  // 5. 50/30/20 (solo con base real y con ingresos).
  for (const bucket of analysis.buckets) {
    if (bucket.share === null || bucket.group === "saving") continue;
    if (bucket.share > bucket.target + 0.05) {
      tips.push({
        id: `regla-${bucket.group}`,
        tone: "warning",
        text: `Tus ${bucket.label.toLowerCase()} se llevan ${formatPercent(bucket.share)} de tus ingresos (la regla 50/30/20 sugiere ${formatPercent(bucket.target)}).`,
      });
    }
  }

  // 6. Gastaste menos de lo previsto.
  if (summary.spending.difference > 0 && summary.balance.actual >= 0) {
    tips.push({
      id: "bajo-presupuesto",
      tone: "positive",
      text: `Gastaste ${money(summary.spending.difference)} menos de lo previsto (sin contar ahorros). Podrías destinar esa diferencia a tu fondo de emergencia.`,
    });
  }

  return tips
    .map((tip, index) => ({ tip, index }))
    .sort((a, b) => TONE_ORDER[a.tip.tone] - TONE_ORDER[b.tip.tone] || a.index - b.index)
    .slice(0, maxTips)
    .map(({ tip }) => tip);
}
