"use client";

import { useId, type ReactNode } from "react";

/** Campo de calculadora con etiqueta, ayuda y error accesibles. */
export function CalculatorField({
  label,
  value,
  onChange,
  error,
  hint,
  prefix,
  suffix,
  inputMode = "decimal",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: ReactNode;
  prefix?: string;
  suffix?: string;
  inputMode?: "decimal" | "numeric";
  placeholder?: string;
}) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return (
    // content-start: si la fila de la cuadrícula es más alta (por la ayuda del campo
    // vecino), las pistas no se estiran y el prefijo/sufijo queda centrado en el input.
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        {prefix ? (
          <span className="text-muted-foreground pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm">
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          maxLength={20}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={`border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 h-10 w-full rounded-lg border bg-transparent py-1 text-right text-base tabular-nums outline-none focus-visible:ring-3 aria-invalid:ring-3 sm:text-sm ${prefix ? "pl-6" : "pl-2.5"} ${suffix ? (suffix.length > 2 ? "pr-16" : "pr-8") : "pr-2.5"}`}
        />
        {suffix ? (
          <span className="text-muted-foreground pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm">
            {suffix}
          </span>
        ) : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}
