"use client";

import { useActionState, useId } from "react";

import { FormMessage, SubmitButton } from "@/components/forms/form-status";
import { Input } from "@/components/ui/input";
import { initialFormState } from "@/lib/forms";

import { deleteBudgetAction } from "../../actions";

/**
 * Eliminar un mes (borrado lógico). Operación destructiva: exige escribir
 * ELIMINAR, y el servidor lo vuelve a comprobar.
 */
export function DeleteBudgetForm({ budgetId, label }: { budgetId: string; label: string }) {
  const [state, formAction] = useActionState(deleteBudgetAction, initialFormState);
  const id = useId();
  return (
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer text-sm font-medium">Eliminar este mes</summary>
      <form action={formAction} className="mt-4 grid max-w-sm gap-3">
        <p className="text-muted-foreground text-sm">
          Se eliminará <strong className="text-foreground">{label}</strong> con todos sus ingresos y
          partidas. Si el mes está cerrado, primero reábrelo.
        </p>
        <input type="hidden" name="budgetId" value={budgetId} />
        <div className="grid gap-1.5">
          <label htmlFor={id} className="text-sm">
            Escribe <strong>ELIMINAR</strong> para confirmar
          </label>
          <Input
            id={id}
            name="confirm"
            autoComplete="off"
            autoCapitalize="characters"
            required
            className="h-10"
          />
        </div>
        <FormMessage state={state} />
        <SubmitButton variant="destructive" pendingText="Eliminando…">
          Eliminar mes
        </SubmitButton>
      </form>
    </details>
  );
}
