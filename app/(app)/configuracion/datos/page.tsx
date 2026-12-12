import { Download } from "lucide-react";
import type { Metadata } from "next";

import { ImportWizard } from "@/components/data/import-wizard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { currentPeriod, formatPeriod, periodParam } from "@/lib/budget/periods";
import { getRepositories } from "@/lib/repositories";

export const metadata: Metadata = { title: "Datos y Excel" };

/** Avisos que manda /exportar al fallar. Lista cerrada: el parámetro nunca se muestra tal cual. */
const NOTICES: Record<string, string> = {
  invalido: "La descarga no es válida. Elige el formato y el mes otra vez.",
  limite: "Hiciste muchas descargas seguidas. Espera un rato y vuelve a intentarlo.",
  "no-existe": "Ese mes no existe o fue eliminado.",
  "sin-meses": "Todavía no tienes meses para exportar.",
  error: "No pudimos generar el archivo. Inténtalo de nuevo.",
};

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-9 rounded-lg border bg-transparent px-2 text-base outline-none focus-visible:ring-3 sm:text-sm";

export default async function DataPage(props: PageProps<"/configuracion/datos">) {
  await requireUser();
  const [repos, searchParams] = await Promise.all([getRepositories(), props.searchParams]);
  const [budgets, categories] = await Promise.all([repos.budgets.list(), repos.categories.list()]);

  const noticeKey = typeof searchParams.aviso === "string" ? searchParams.aviso : null;
  const notice = noticeKey && Object.hasOwn(NOTICES, noticeKey) ? NOTICES[noticeKey] : null;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Datos y Excel</h1>

      {notice ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Exportar</h2>
          </CardTitle>
          <CardDescription>
            Descarga tus meses con la misma estructura de tu plantilla de Excel (fórmulas
            incluidas). Es también tu respaldo personal: guárdalo en un lugar seguro, contiene tus
            datos financieros.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          {budgets.length === 0 ? (
            <p className="text-muted-foreground text-sm">Todavía no tienes meses para exportar.</p>
          ) : (
            <>
              <div className="grid gap-1.5">
                <a
                  href="/exportar?formato=xlsx"
                  className={buttonVariants({ className: "justify-self-start" })}
                >
                  <Download aria-hidden="true" />
                  Descargar todo (.xlsx)
                </a>
                <p className="text-muted-foreground text-xs">
                  Una hoja por mes ({Math.min(budgets.length, 120)}{" "}
                  {budgets.length === 1 ? "mes" : "meses"}
                  {budgets.length > 120 ? ", los 120 más recientes" : ""}).
                </p>
              </div>
              <form method="get" action="/exportar" className="grid gap-2">
                <label htmlFor="export-month" className="text-sm font-medium">
                  Un solo mes
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select id="export-month" name="mes" className={selectClass}>
                    {budgets.map((budget) => (
                      <option key={budget.id} value={periodParam(budget)}>
                        {formatPeriod(budget)}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" name="formato" value="xlsx" variant="outline">
                    Excel (.xlsx)
                  </Button>
                  <Button type="submit" name="formato" value="csv" variant="outline">
                    CSV
                  </Button>
                </div>
              </form>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Importar desde Excel</h2>
          </CardTitle>
          <CardDescription>
            Sube tu archivo actual o uno exportado desde aquí. Las categorías y partidas se asignan
            por nombre; podrás revisar cada hoja antes de guardar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ImportWizard
            existing={budgets.map((b) => ({ year: b.year, month: b.month, status: b.status }))}
            categoryNames={categories.map((c) => c.name)}
            today={currentPeriod()}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Respaldos</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground grid gap-2 text-sm">
          <p>
            Tus datos se guardan en la base de datos en la nube cada vez que editas; nada queda solo
            en este dispositivo. Los meses y partidas que eliminas se borran de forma lógica y
            pueden recuperarse desde la base de datos.
          </p>
          <p>
            Como respaldo personal, descarga “todo (.xlsx)” una vez al mes. El README del proyecto
            explica también los respaldos del proveedor de base de datos.
          </p>
        </CardContent>
      </Card>
    </>
  );
}
