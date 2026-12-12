import type { Metadata } from "next";
import Link from "next/link";

import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Glosario" };

interface Term {
  id: string;
  term: string;
  definition: string;
  example?: string;
}

/** Contenido educativo (estático, en orden alfabético). */
const TERMS: Term[] = [
  {
    id: "ahorro",
    term: "Ahorro",
    definition:
      "La parte de tu ingreso que no gastas y apartas para el futuro: metas, emergencias o jubilación.",
  },
  {
    id: "deuda",
    term: "Deuda",
    definition:
      "Dinero que debes y tendrás que devolver, casi siempre con intereses. Un préstamo o el saldo de una tarjeta de crédito son deudas.",
  },
  {
    id: "diferencia",
    term: "Diferencia (previsto − real)",
    definition:
      "Lo que planeaste gastar menos lo que gastaste de verdad. Si es positiva, gastaste menos de lo previsto; si es negativa, te pasaste.",
    example: "Previsto $50 y real $63.57 → diferencia −$13.57.",
  },
  {
    id: "fondo-de-emergencia",
    term: "Fondo de emergencia",
    definition:
      "Dinero guardado solo para imprevistos (perder el empleo, una enfermedad, una reparación urgente). Se recomienda que cubra entre 3 y 6 meses de gastos y que esté disponible rápido.",
  },
  {
    id: "gasto-fijo",
    term: "Gasto fijo y gasto variable",
    definition:
      "Un gasto fijo cuesta casi lo mismo cada mes (alquiler, internet). Uno variable cambia según lo que consumes (comida, salidas, combustible). Los variables son los más fáciles de ajustar.",
  },
  {
    id: "inflacion",
    term: "Inflación",
    definition:
      "El aumento general de los precios con el tiempo. Con inflación, el mismo dinero compra menos cosas; por eso el dinero guardado sin rendimiento pierde valor.",
  },
  {
    id: "ingreso",
    term: "Ingreso (previsto y real)",
    definition:
      "El dinero que recibes: salario, ventas, ingresos adicionales. El previsto es lo que esperas recibir; el real, lo que de verdad recibiste.",
  },
  {
    id: "interes",
    term: "Interés",
    definition:
      "El precio del dinero en el tiempo: lo que pagas por usar dinero prestado o lo que ganas por prestarlo (por ejemplo, en una cuenta de ahorro).",
  },
  {
    id: "interes-compuesto",
    term: "Interés compuesto",
    definition:
      "Ganar (o pagar) intereses sobre los intereses ya acumulados. A tu favor hace crecer el ahorro cada vez más rápido; en una deuda, la hace crecer si no la pagas.",
    example: "$1,000 al 5% anual compuesto durante 10 años se convierten en unos $1,628.89.",
  },
  {
    id: "jubilacion",
    term: "Jubilación (pensión)",
    definition:
      "Los ingresos para cuando dejes de trabajar. En El Salvador, las cotizaciones obligatorias van a una AFP; ahorrar por tu cuenta además ayuda a mantener tu nivel de vida.",
  },
  {
    id: "pagate-primero",
    term: "Págate primero (tu yo futuro)",
    definition:
      "Apartar el ahorro apenas recibes tu ingreso, como si fuera un gasto más, en lugar de ahorrar lo que sobre al final del mes. En esta app, “Ahorros o inversiones” es el dinero que le pagas a tu yo futuro.",
  },
  {
    id: "pago-minimo",
    term: "Pago mínimo de la tarjeta",
    definition:
      "La cantidad más baja que el banco te deja pagar sin atrasarte. Pagar solo el mínimo alarga mucho la deuda y multiplica los intereses: usa la calculadora de deuda para verlo.",
  },
  {
    id: "presupuesto",
    term: "Presupuesto",
    definition:
      "Un plan de cuánto vas a recibir y en qué vas a gastar tu dinero en un periodo (aquí, un mes). Compararlo con lo real te dice si vas según el plan.",
  },
  {
    id: "regla-50-30-20",
    term: "Regla 50/30/20",
    definition:
      "Una guía sencilla para repartir el ingreso: alrededor del 50% para necesidades (vivienda, comida, transporte), 30% para deseos (salidas, entretenimiento) y 20% para ahorro o pagar deudas. Es un punto de partida, no una ley.",
  },
  {
    id: "saldo",
    term: "Saldo",
    definition:
      "Lo que queda después de restar tus gastos a tus ingresos. Saldo previsto = ingresos previstos − gastos previstos; saldo real = ingresos reales − gastos reales.",
  },
  {
    id: "sobregasto",
    term: "Sobregasto",
    definition:
      "Cuando el gasto real de una partida o categoría supera lo previsto. En el editor esas filas se marcan en rojo.",
  },
  {
    id: "tasa-de-ahorro",
    term: "Tasa de ahorro",
    definition:
      "El porcentaje de tu ingreso que ahorras: ahorro real ÷ ingreso real. Una meta común es el 20%.",
    example: "Si ganaste $1,000 y ahorraste $150, tu tasa de ahorro es 15%.",
  },
  {
    id: "tasa-de-interes-anual",
    term: "Tasa de interés anual",
    definition:
      "El porcentaje de interés que se cobra o se paga en un año. En tarjetas de crédito suele ser alta; compara siempre la tasa antes de endeudarte y revisa también comisiones y seguros.",
  },
];

export default async function GlossaryPage() {
  await requireUser();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <div>
        <Link href="/educacion" className="text-muted-foreground text-sm hover:underline">
          ← Educación financiera
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Glosario</h1>
        <p className="text-muted-foreground text-sm">Conceptos básicos de finanzas personales.</p>
      </div>

      <nav aria-label="Términos del glosario">
        <ul className="flex flex-wrap gap-2 text-sm">
          {TERMS.map((t) => (
            <li key={t.id}>
              <a
                href={`#${t.id}`}
                className="bg-muted hover:bg-muted/70 focus-visible:ring-ring/50 inline-block rounded-md px-2 py-1 outline-none focus-visible:ring-3"
              >
                {t.term}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <dl className="grid gap-5">
        {TERMS.map((t) => (
          <div key={t.id} id={t.id} className="scroll-mt-20 border-b pb-5 last:border-0">
            <dt className="text-base font-semibold">{t.term}</dt>
            <dd className="text-muted-foreground mt-1 text-sm leading-relaxed">{t.definition}</dd>
            {t.example ? (
              <dd className="mt-2 text-sm">
                <span className="font-medium">Ejemplo: </span>
                {t.example}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>

      <p className="text-muted-foreground text-xs">
        Información educativa; no es asesoría financiera profesional.
      </p>
    </div>
  );
}
