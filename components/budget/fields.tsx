"use client";

import { cn } from "cn";
import { useId, useState } from "react";

import { useAutosave } from "@/components/budget/save-tracker";
import type { ActionResult } from "@/lib/action-result";
import { formatAmountInput, parseMoneyInput } from "@/lib/budget/money";
import type { Cents } from "@/lib/domain/types";

/**
 * Campos de edición inline con autoguardado. La validación local solo mejora la
 * experiencia: el servidor vuelve a validar TODO con Zod.
 */

const inputBase =
  "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 disabled:bg-transparent disabled:border-transparent disabled:opacity-100 h-10 w-full min-w-0 rounded-lg border bg-transparent px-2.5 py-1 text-base outline-none focus-visible:ring-3 aria-invalid:ring-3 sm:h-9 sm:text-sm";

interface AmountInputProps {
  /** Clave única del campo (para el seguimiento de cambios pendientes). */
  fieldKey: string;
  label: string;
  value: Cents | null;
  disabled?: boolean;
  /** Muestra la etiqueta encima en móvil (en escritorio la dan los encabezados). */
  showLabelOnMobile?: boolean;
  /** Cambio local inmediato (recalcula totales en vivo). */
  onValueChange: (cents: Cents | null) => void;
  /** Guarda en el servidor el texto escrito (el servidor lo vuelve a parsear). */
  save: (raw: string) => Promise<ActionResult<unknown>>;
}

export function AmountInput({
  fieldKey,
  label,
  value,
  disabled,
  showLabelOnMobile = true,
  onValueChange,
  save,
}: AmountInputProps) {
  const id = useId();
  const [text, setText] = useState(() => formatAmountInput(value));
  const [error, setError] = useState<string | null>(null);
  const { schedule, flush, cancel } = useAutosave<string>(fieldKey, save);

  return (
    <div className="grid min-w-0 gap-1">
      <label
        htmlFor={id}
        className={cn(
          "text-muted-foreground text-xs",
          showLabelOnMobile ? "sm:sr-only" : "sr-only",
        )}
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder="0.00"
        maxLength={20}
        disabled={disabled}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(inputBase, "text-right tabular-nums")}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const parsed = parseMoneyInput(raw);
          if (!parsed.ok) {
            setError(parsed.error);
            cancel();
            return;
          }
          setError(null);
          onValueChange(parsed.value);
          schedule(raw);
        }}
        onBlur={() => {
          flush();
          const parsed = parseMoneyInput(text);
          if (parsed.ok) setText(formatAmountInput(parsed.value));
        }}
      />
      {error ? (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface NameInputProps {
  fieldKey: string;
  label: string;
  value: string;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  onValueChange: (name: string) => void;
  save: (name: string) => Promise<ActionResult<unknown>>;
}

const MAX_NAME = 80;

function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function NameInput({
  fieldKey,
  label,
  value,
  disabled,
  autoFocus,
  className,
  onValueChange,
  save,
}: NameInputProps) {
  const id = useId();
  const [text, setText] = useState(value);
  const [lastValid, setLastValid] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const { schedule, flush, cancel } = useAutosave<string>(fieldKey, save);

  return (
    <div className={cn("grid min-w-0 gap-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        maxLength={MAX_NAME}
        disabled={disabled}
        autoFocus={autoFocus}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(inputBase, "font-medium")}
        onFocus={(event) => {
          if (autoFocus) event.target.select();
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const name = cleanName(raw);
          if (name.length === 0) {
            setError("Escribe un nombre.");
            cancel();
            return;
          }
          setError(null);
          setLastValid(name);
          onValueChange(name);
          schedule(name);
        }}
        onBlur={() => {
          flush();
          // Si lo dejó vacío, vuelve al último nombre válido (ya guardado).
          setText(cleanName(text) || lastValid);
          setError(null);
        }}
      />
      {error ? (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}
