import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";

import { consumeRateLimit } from "@/lib/auth/rate-limit";
import { requireUser } from "@/lib/auth/session";
import { APP_TIME_ZONE, parsePeriodParam, periodParam } from "@/lib/budget/periods";
import type { BudgetDetail } from "@/lib/domain/types";
import { budgetCsv } from "@/lib/excel/csv";
import { budgetWorkbook } from "@/lib/excel/write-workbook";
import { getRepositories } from "@/lib/repositories";
import { RepositoryError } from "@/lib/repositories/errors";

/**
 * Descarga de datos: GET /exportar?formato=xlsx|csv[&mes=AAAA-MM]
 *
 *  - Sin `mes`: todos los meses (hasta 120) en un .xlsx, una hoja por mes.
 *  - Con `mes`: solo ese mes, en .xlsx o .csv.
 *
 * Seguridad:
 *  - requireUser() en el propio handler (no se confía solo en el proxy).
 *  - Solo datos del usuario de la sesión (repositorio + RLS).
 *  - Parámetros validados con listas cerradas; nunca se reflejan en la respuesta.
 *  - Rechaza peticiones iniciadas desde otro sitio (Sec-Fetch-Site): una página
 *    ajena no puede disparar descargas ni consultas pesadas en tu nombre.
 *  - Limitador por usuario; `Cache-Control: no-store` (datos financieros que
 *    ningún proxy ni el navegador deben guardar en caché).
 *  - Los errores redirigen a la página de datos con un código fijo.
 */

export const dynamic = "force-dynamic";

const MAX_MONTHS = 120;
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type Notice = "invalido" | "limite" | "no-existe" | "sin-meses" | "error";

function back(notice: Notice): Response {
  // Location relativa: no depende de la cabecera Host.
  return new Response(null, {
    status: 303,
    headers: { Location: `/configuracion/datos?aviso=${notice}`, "Cache-Control": "no-store" },
  });
}

function today(): string {
  // "2026-12-07" en la zona horaria de la app.
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(new Date());
}

export async function GET(request: NextRequest): Promise<Response> {
  const { user } = await requireUser();

  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return new Response("Solicitud no permitida.", { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const format = params.get("formato");
  if (format !== "xlsx" && format !== "csv") return back("invalido");
  const monthParam = params.get("mes");
  const period = monthParam === null ? null : parsePeriodParam(monthParam);
  if (monthParam !== null && !period) return back("invalido");
  if (format === "csv" && !period) return back("invalido");

  if (!(await consumeRateLimit("dataExport", user.id))) return back("limite");

  let details: BudgetDetail[];
  try {
    const repos = await getRepositories();
    if (period) {
      const detail = await repos.budgets.getByPeriod(period.year, period.month);
      if (!detail) return back("no-existe");
      details = [detail];
    } else {
      // list() viene del más reciente al más antiguo: se toman los últimos 120
      // y se ordenan cronológicamente (una hoja por mes).
      const budgets = (await repos.budgets.list()).slice(0, MAX_MONTHS).reverse();
      if (budgets.length === 0) return back("sin-meses");
      details = await repos.budgets.getDetails(budgets.map((b) => b.id));
      if (details.length === 0) return back("sin-meses");
    }
  } catch (error) {
    unstable_rethrow(error);
    const code = error instanceof RepositoryError ? error.code : "unexpected";
    console.error(`[exportar] error al leer datos (${code})`);
    return back("error");
  }

  const stamp = period ? periodParam(period) : `completo-${today()}`;
  const headers = {
    "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="presupuesto-${stamp}.${format}"`,
  };

  if (format === "csv") {
    return new Response(budgetCsv(details[0]), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" },
    });
  }
  return new Response(budgetWorkbook(details), {
    headers: { ...headers, "Content-Type": XLSX_TYPE },
  });
}
