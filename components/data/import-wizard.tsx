"use client";

import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState } from "react";

import { importBudgetMonthAction } from "@/app/(app)/configuracion/datos/actions";
import { Button } from "@/components/ui/button";
import { sumCents } from "@/lib/budget/calculations";
import { formatMoney } from "@/lib/budget/money";
import {
  MAX_YEAR,
  MIN_YEAR,
  MONTH_NAMES,
  formatPeriod,
  periodPath,
  type Period,
} from "@/lib/budget/periods";
import type { BudgetStatus } from "@/lib/domain/types";
import { DATA_LIMITS, IMPORT_LIMITS } from "@/lib/excel/layout";
import { readBudgetWorkbook } from "@/lib/excel/read-workbook";
import type { ParsedSheet } from "@/lib/excel/types";
import { nameKey } from "@/lib/validation/text";

/**
 * Importación de un .xlsx en 3 pasos: elegir archivo → revisar → importar.
 *
 * El archivo se lee AQUÍ, en el navegador (nunca se sube). Al servidor se
 * envía cada mes por separado (JSON), donde se valida otra vez con Zod y se
 * guarda de forma atómica. Un mes que ya existe solo se reemplaza si el
 * usuario lo elige y lo confirma (sus filas anteriores quedan borradas
 * lógicamente, no se pierden en la base de datos).
 */

interface ExistingMonth {
  year: number;
  month: number;
  status: BudgetStatus;
}

interface Row {
  id: number;
  sheet: ParsedSheet;
  include: boolean;
  year: string;
  month: number | null;
  replace: boolean;
  result?: { ok: boolean; message: string };
}

type Phase = "pick" | "reading" | "review" | "importing" | "done";

/** Margen bajo el límite de cuerpo de las Server Actions (256 KB). */
const MAX_PAYLOAD_BYTES = 240 * 1024;

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-9 rounded-lg border bg-transparent px-2 text-base outline-none focus-visible:ring-3 disabled:opacity-50 sm:text-sm";

const periodKey = (p: Period) => `${p.year}-${p.month}`;

function rowPeriod(row: Row): Period | null {
  const year = Number(row.year);
  if (!/^\d{4}$/.test(row.year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  if (row.month === null || row.month < 1 || row.month > 12) return null;
  return { year, month: row.month };
}

export function ImportWizard({
  existing,
  categoryNames,
  today,
}: {
  existing: ExistingMonth[];
  categoryNames: string[];
  today: Period;
}) {
  const router = useRouter();
  const baseId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("pick");
  const [fileError, setFileError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  const existingByKey = useMemo(
    () => new Map(existing.map((m) => [periodKey(m), m.status] as const)),
    [existing],
  );

  // --- Estado derivado de cada hoja ---------------------------------------
  const analysis = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const period = rowPeriod(row);
      if (row.include && period) {
        counts.set(periodKey(period), (counts.get(periodKey(period)) ?? 0) + 1);
      }
    }
    const perRow = new Map<
      number,
      { period: Period | null; status: BudgetStatus | null; problem: string | null; ready: boolean }
    >();
    for (const row of rows) {
      const period = rowPeriod(row);
      const status = period ? (existingByKey.get(periodKey(period)) ?? null) : null;
      let problem: string | null = null;
      if (row.sheet.errors.length > 0) problem = row.sheet.errors[0];
      else if (!period) problem = "Elige el mes y el año de esta hoja.";
      else if ((counts.get(periodKey(period)) ?? 0) > 1) problem = "Otra hoja usa el mismo mes.";
      else if (status === "closed") problem = "Ese mes está cerrado. Reábrelo para reemplazarlo.";
      const ready = row.include && problem === null && (status === null || row.replace);
      perRow.set(row.id, { period, status, problem, ready });
    }

    const readyRows = rows.filter((r) => perRow.get(r.id)?.ready);
    const known = new Set(categoryNames.map(nameKey));
    const newCategories = new Map<string, string>();
    for (const row of readyRows) {
      for (const category of row.sheet.data.categories) {
        const key = nameKey(category.name);
        if (!known.has(key) && !newCategories.has(key)) newCategories.set(key, category.name);
      }
    }
    const tooManyCategories = known.size + newCategories.size > DATA_LIMITS.categories;
    const replacing = readyRows.filter((r) => perRow.get(r.id)?.status !== null).length;
    const blocked = rows.some((r) => r.include && perRow.get(r.id)?.problem);
    return { perRow, readyRows, newCategories, tooManyCategories, replacing, blocked };
  }, [rows, existingByKey, categoryNames]);

  // --- Acciones -------------------------------------------------------------
  async function onFile(file: File | undefined) {
    setFileError(null);
    if (!file) return;
    if (file.size > IMPORT_LIMITS.maxFileBytes) {
      setFileError("El archivo pesa más de 5 MB.");
      return;
    }
    setPhase("reading");
    try {
      const result = await readBudgetWorkbook(await file.arrayBuffer(), today);
      if (!result.ok) {
        setFileError(result.error);
        setPhase("pick");
        return;
      }
      const recognized = result.sheets.filter((s) => s.recognized);
      if (recognized.length === 0) {
        setFileError(
          "No encontramos ninguna hoja con la estructura de la plantilla (bloques de ingresos y tablas con “Costo previsto” y “Costo real”).",
        );
        setPhase("pick");
        return;
      }
      setRows(
        recognized.map((sheet, index) => ({
          id: index,
          sheet,
          include: sheet.errors.length === 0,
          year: sheet.period ? String(sheet.period.year) : "",
          month: sheet.period?.month ?? null,
          replace: false,
        })),
      );
      const skipped = result.sheets.filter((s) => !s.recognized).map((s) => s.sheetName);
      if (result.skippedSheets > 0) skipped.push(`y ${result.skippedSheets} hoja(s) más`);
      setIgnored(skipped);
      setConfirmReplace(false);
      setPhase("review");
    } catch {
      setFileError("No pudimos leer el archivo. Inténtalo de nuevo.");
      setPhase("pick");
    }
  }

  function update(id: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  async function runImport() {
    const queue = analysis.readyRows;
    setPhase("importing");
    setProgress({ done: 0, total: queue.length });
    for (const [index, row] of queue.entries()) {
      const info = analysis.perRow.get(row.id)!;
      const period = info.period!;
      const payload = {
        year: period.year,
        month: period.month,
        replace: info.status !== null,
        income: row.sheet.data.income,
        categories: row.sheet.data.categories,
      };
      let result: Row["result"];
      if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_PAYLOAD_BYTES) {
        result = { ok: false, message: "El mes es demasiado grande para importarlo." };
      } else {
        try {
          const response = await importBudgetMonthAction(payload);
          result = response.ok
            ? { ok: true, message: info.status ? "Reemplazado" : "Importado" }
            : {
                ok: false,
                message:
                  response.code === "conflict"
                    ? "Ese mes ya existe. Vuelve a cargar el archivo para elegir si lo reemplazas."
                    : response.error,
              };
        } catch {
          result = { ok: false, message: "No pudimos conectar. Inténtalo de nuevo." };
        }
      }
      update(row.id, { result });
      setProgress({ done: index + 1, total: queue.length });
    }
    setPhase("done");
    router.refresh();
  }

  function reset() {
    setRows([]);
    setIgnored([]);
    setFileError(null);
    setPhase("pick");
    if (fileRef.current) fileRef.current.value = "";
  }

  // --- Vista ------------------------------------------------------------------
  const fileId = `${baseId}-file`;
  const busy = phase === "reading" || phase === "importing";
  const imported = rows.filter((r) => r.result?.ok);
  const failed = rows.filter((r) => r.result && !r.result.ok);

  return (
    <div className="grid gap-4">
      {phase === "pick" || phase === "reading" ? (
        <div className="grid gap-2">
          <label htmlFor={fileId} className="text-sm font-medium">
            Archivo de Excel (.xlsx)
          </label>
          <input
            ref={fileRef}
            id={fileId}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy}
            aria-describedby={`${fileId}-help`}
            onChange={(event) => onFile(event.target.files?.[0])}
            className="file:bg-secondary file:text-secondary-foreground text-sm file:mr-3 file:rounded-md file:border-0 file:px-3 file:py-1.5 file:text-sm file:font-medium"
          />
          <p id={`${fileId}-help`} className="text-muted-foreground text-xs">
            Cada hoja se lee como un mes. El archivo se analiza en tu dispositivo: no se sube
            completo, solo los datos que confirmes. Máximo 5 MB.
          </p>
          {phase === "reading" ? (
            <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Leyendo el archivo…
            </p>
          ) : null}
          {fileError ? (
            <p role="alert" className="text-destructive flex items-start gap-2 text-sm">
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {fileError}
            </p>
          ) : null}
        </div>
      ) : null}

      {phase === "review" || phase === "importing" || phase === "done" ? (
        <>
          <ul className="grid gap-3">
            {rows.map((row) => {
              const info = analysis.perRow.get(row.id)!;
              const rid = `${baseId}-r${row.id}`;
              const items = row.sheet.data.categories.flatMap((c) => c.items);
              const locked = phase !== "review";
              return (
                <li key={row.id} className="rounded-lg border p-3">
                  <fieldset className="grid gap-2" disabled={locked}>
                    <legend className="sr-only">Hoja {row.sheet.sheetName}</legend>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <label className="flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          className="accent-primary size-4"
                          checked={row.include}
                          disabled={row.sheet.errors.length > 0}
                          onChange={(e) => update(row.id, { include: e.target.checked })}
                        />
                        <FileSpreadsheet
                          className="text-muted-foreground size-4"
                          aria-hidden="true"
                        />
                        <span className="break-all">{row.sheet.sheetName}</span>
                      </label>
                      <span className="flex items-center gap-2">
                        <label htmlFor={`${rid}-m`} className="sr-only">
                          Mes
                        </label>
                        <select
                          id={`${rid}-m`}
                          className={selectClass}
                          value={row.month ?? ""}
                          onChange={(e) =>
                            update(row.id, {
                              month: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                        >
                          <option value="">Mes…</option>
                          {MONTH_NAMES.map((name, i) => (
                            <option key={name} value={i + 1}>
                              {name}
                            </option>
                          ))}
                        </select>
                        <label htmlFor={`${rid}-y`} className="sr-only">
                          Año
                        </label>
                        <input
                          id={`${rid}-y`}
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="Año"
                          value={row.year}
                          onChange={(e) =>
                            update(row.id, { year: e.target.value.replace(/\D/g, "") })
                          }
                          className={`${selectClass} w-20`}
                        />
                      </span>
                    </div>

                    <p className="text-muted-foreground text-sm">
                      {row.sheet.data.categories.length} categorías · {items.length} partidas ·
                      ingresos previstos{" "}
                      {formatMoney(sumCents(row.sheet.data.income.planned.map((l) => l.amount)))} ·
                      gasto previsto {formatMoney(sumCents(items.map((i) => i.planned)))} · gasto
                      real {formatMoney(sumCents(items.map((i) => i.actual)))}
                      {row.sheet.yearInferred ? " · año deducido, revísalo" : ""}
                    </p>

                    {row.result ? (
                      <StatusLine ok={row.result.ok} text={row.result.message} />
                    ) : !row.include ? (
                      <p className="text-muted-foreground text-sm">No se importará.</p>
                    ) : info.problem ? (
                      <StatusLine ok={false} text={info.problem} />
                    ) : info.status === "open" ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                        <span>Ya tienes {formatPeriod(info.period!)}.</span>
                        <label htmlFor={`${rid}-mode`} className="sr-only">
                          Qué hacer con el mes existente
                        </label>
                        <select
                          id={`${rid}-mode`}
                          className={selectClass}
                          value={row.replace ? "replace" : "skip"}
                          onChange={(e) =>
                            update(row.id, { replace: e.target.value === "replace" })
                          }
                        >
                          <option value="skip">Omitir esta hoja</option>
                          <option value="replace">Reemplazar su contenido</option>
                        </select>
                      </div>
                    ) : (
                      <p className="text-sm">Mes nuevo: {formatPeriod(info.period!)}.</p>
                    )}

                    {row.sheet.warnings.length > 0 ? (
                      <details className="text-sm">
                        <summary className="cursor-pointer">
                          {row.sheet.warnings.length} aviso(s) al leer la hoja
                        </summary>
                        <ul className="text-muted-foreground mt-1 list-disc pl-5">
                          {row.sheet.warnings.map((warning, i) => (
                            <li key={i}>{warning}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </fieldset>
                </li>
              );
            })}
          </ul>

          {ignored.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              Hojas ignoradas (no tienen la estructura de la plantilla): {ignored.join(", ")}.
            </p>
          ) : null}

          {phase === "review" ? (
            <div className="grid gap-3">
              {analysis.newCategories.size > 0 ? (
                <p className="text-sm">
                  Se crearán {analysis.newCategories.size} categoría(s) nueva(s):{" "}
                  {[...analysis.newCategories.values()].join(", ")}. Las demás se asignan a tus
                  categorías por nombre.
                </p>
              ) : null}
              {analysis.tooManyCategories ? (
                <StatusLine
                  ok={false}
                  text={`Superarías el máximo de ${DATA_LIMITS.categories} categorías. Desmarca algunas hojas o renombra categorías en el archivo.`}
                />
              ) : null}
              {analysis.replacing > 0 ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5 size-4"
                    checked={confirmReplace}
                    onChange={(e) => setConfirmReplace(e.target.checked)}
                  />
                  Entiendo que se reemplazará el contenido de {analysis.replacing} mes(es) que ya
                  existen.
                </label>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={runImport}
                  disabled={
                    analysis.readyRows.length === 0 ||
                    analysis.blocked ||
                    analysis.tooManyCategories ||
                    (analysis.replacing > 0 && !confirmReplace)
                  }
                >
                  Importar {analysis.readyRows.length}{" "}
                  {analysis.readyRows.length === 1 ? "mes" : "meses"}
                </Button>
                <Button type="button" variant="outline" onClick={reset}>
                  Elegir otro archivo
                </Button>
              </div>
              {analysis.blocked ? (
                <p className="text-muted-foreground text-xs">
                  Corrige o desmarca las hojas con problemas para continuar.
                </p>
              ) : analysis.readyRows.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  No hay meses para importar: elige “Reemplazar su contenido” en los meses que ya
                  existen o marca otras hojas.
                </p>
              ) : null}
            </div>
          ) : null}

          <div aria-live="polite" className="text-sm">
            {phase === "importing" ? (
              <p className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Importando {progress.done} de {progress.total}…
              </p>
            ) : null}
            {phase === "done" ? (
              <div className="grid gap-2">
                <p className="font-medium">
                  {imported.length === 1
                    ? "Se importó 1 mes."
                    : `Se importaron ${imported.length} meses.`}
                  {failed.length > 0 ? ` ${failed.length} con error.` : ""}
                </p>
                {imported.length > 0 ? (
                  <ul className="flex flex-wrap gap-x-3 gap-y-1">
                    {imported.map((row) => {
                      const period = rowPeriod(row)!;
                      return (
                        <li key={row.id}>
                          <Link href={periodPath(period)} className="text-primary underline">
                            {formatPeriod(period)}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                <div>
                  <Button type="button" variant="outline" onClick={reset}>
                    Importar otro archivo
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

function StatusLine({ ok, text }: { ok: boolean; text: string }) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <p className={`flex items-start gap-2 text-sm ${ok ? "" : "text-destructive"}`}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">{ok ? "Listo: " : "Problema: "}</span>
        {text}
      </span>
    </p>
  );
}
