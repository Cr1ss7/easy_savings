"use client";

import { useActionState, useId } from "react";

import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import { MAX_YEAR, MIN_YEAR, MONTH_NAMES, type Period } from "@/lib/budget/periods";
import { initialFormState } from "@/lib/forms";

import { createBudgetAction } from "./actions";

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-10 w-full rounded-lg border bg-transparent px-2.5 text-base outline-none focus-visible:ring-3 sm:text-sm";

/**
 * Formulario para crear un mes. Por defecto copia el mes anterior más reciente
 * (categorías, partidas y montos PREVISTOS; los reales quedan en blanco).
 * El servidor decide cuál es "el anterior": el cliente no envía ningún id.
 */
export function CreateBudgetForm({
  defaultPeriod,
  hasPrevious,
}: {
  defaultPeriod: Period;
  hasPrevious: boolean;
}) {
  const [state, formAction] = useActionState(createBudgetAction, initialFormState);
  const id = useId();
  const year = state.values?.year ?? String(defaultPeriod.year);
  const month = state.values?.month ?? String(defaultPeriod.month);
  const source = state.values?.source ?? (hasPrevious ? "previous" : "template");

  return (
    <form action={formAction} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-month`} className="text-sm font-medium">
            Mes
          </label>
          <select id={`${id}-month`} name="month" defaultValue={month} className={selectClass}>
            {MONTH_NAMES.map((name, index) => (
              <option key={name} value={index + 1}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-year`} className="text-sm font-medium">
            Año
          </label>
          <input
            id={`${id}-year`}
            name="year"
            type="number"
            inputMode="numeric"
            min={MIN_YEAR}
            max={MAX_YEAR}
            step={1}
            required
            defaultValue={year}
            className={selectClass}
          />
        </div>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">¿Cómo quieres empezarlo?</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="source"
            value="previous"
            defaultChecked={source === "previous"}
            disabled={!hasPrevious}
            className="mt-0.5 size-4"
          />
          <span>
            <span className="font-medium">A partir del mes anterior</span>
            <span className="text-muted-foreground block">
              Copia categorías, partidas y montos previstos. Los reales quedan en blanco.
              {!hasPrevious ? " (Aún no tienes meses anteriores.)" : null}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="source"
            value="template"
            defaultChecked={source === "template"}
            className="mt-0.5 size-4"
          />
          <span>
            <span className="font-medium">Desde la plantilla por defecto</span>
            <span className="text-muted-foreground block">
              Las 12 categorías con sus partidas, sin montos.
            </span>
          </span>
        </label>
      </fieldset>

      <SubmitButton pendingText="Creando…">Crear mes</SubmitButton>
    </form>
  );
}
