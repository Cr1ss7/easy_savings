"use client";

import { Loader2 } from "lucide-react";
import { useId, useState, useTransition } from "react";

import { setCategoryGroupAction } from "@/app/(app)/presupuesto/actions";
import type { SpendingGroup } from "@/lib/domain/types";
import { GROUP_LABELS, GROUP_ORDER } from "@/lib/finance/rule503020";

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-9 rounded-lg border bg-transparent px-2 text-base outline-none focus-visible:ring-3 sm:text-sm";

/**
 * Ajuste del mapeo 50/30/20 por categoría. Cada cambio se guarda al momento
 * (Server Action con validación y verificación de pertenencia en el servidor) y
 * la página se vuelve a calcular. Afecta a todos los meses.
 */
export function GroupMapping({
  categories,
}: {
  categories: { id: string; name: string; group: SpendingGroup }[];
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [groups, setGroups] = useState(
    () => new Map(categories.map((c) => [c.id, c.group] as const)),
  );
  const baseId = useId();

  function change(id: string, group: SpendingGroup) {
    const previous = groups.get(id);
    setGroups((prev) => new Map(prev).set(id, group));
    setPendingId(id);
    setError(null);
    startTransition(async () => {
      const result = await setCategoryGroupAction({ id, group });
      if (!result.ok) {
        setError(result.error);
        if (previous) setGroups((prev) => new Map(prev).set(id, previous));
      }
      setPendingId(null);
    });
  }

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        Elige a qué parte de la regla pertenece cada categoría. El cambio se aplica a todos tus
        meses.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <ul className="grid gap-2 sm:grid-cols-2">
        {categories.map((category) => {
          const id = `${baseId}-${category.id}`;
          return (
            <li key={category.id} className="flex items-center justify-between gap-2">
              <label htmlFor={id} className="truncate text-sm">
                {category.name}
              </label>
              <span className="flex items-center gap-1.5">
                {isPending && pendingId === category.id ? (
                  <Loader2
                    className="text-muted-foreground size-4 animate-spin"
                    aria-label="Guardando"
                  />
                ) : null}
                <select
                  id={id}
                  value={groups.get(category.id)}
                  disabled={isPending && pendingId === category.id}
                  onChange={(event) => change(category.id, event.target.value as SpendingGroup)}
                  className={selectClass}
                >
                  {GROUP_ORDER.map((group) => (
                    <option key={group} value={group}>
                      {GROUP_LABELS[group]}
                    </option>
                  ))}
                </select>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
