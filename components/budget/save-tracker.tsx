"use client";

import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { ActionResult } from "@/lib/action-result";

/**
 * Seguimiento del autoguardado del editor:
 *  - cuenta las peticiones en curso y los cambios aún en espera (debounce),
 *  - muestra "Guardando…", "Guardado" o el error,
 *  - avisa al cerrar la pestaña si hay cambios sin guardar,
 *  - permite vaciar todos los pendientes antes de una acción (p. ej. cerrar el mes).
 *
 * Next.js despacha las Server Actions EN SERIE por cliente: los guardados llegan
 * al servidor en el mismo orden en que se hicieron (el último valor gana).
 */

type Status = "idle" | "saving" | "saved" | "error";

interface SaveTrackerValue {
  status: Status;
  error: string | null;
  /** Ejecuta una Server Action y refleja su estado en el indicador. */
  track: <T>(call: () => Promise<ActionResult<T>>) => Promise<ActionResult<T>>;
  /** Registra una función que guarda de inmediato lo pendiente de un campo. */
  registerFlush: (flush: () => void) => () => void;
  /** Marca un campo con cambios pendientes (en espera del debounce). */
  setDirty: (key: string, dirty: boolean) => void;
  flushAll: () => void;
}

const SaveTrackerContext = createContext<SaveTrackerValue | null>(null);

const OFFLINE = "No hay conexión con el servidor. Tus últimos cambios no se guardaron.";

export function SaveTrackerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [inFlight, setInFlight] = useState(0);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const flushers = useRef(new Set<() => void>());
  const dirty = useRef(new Set<string>());
  const inFlightRef = useRef(0);

  const track = useCallback(
    async <T,>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> => {
      inFlightRef.current += 1;
      setInFlight(inFlightRef.current);
      setStatus("saving");
      let result: ActionResult<T>;
      try {
        result = await call();
      } catch {
        result = { ok: false, error: OFFLINE };
      }
      inFlightRef.current -= 1;
      setInFlight(inFlightRef.current);
      if (result.ok) {
        setError(null);
        if (inFlightRef.current === 0) setStatus("saved");
      } else {
        setError(result.error);
        setStatus("error");
        // Alguien cerró el mes (p. ej. en otra pestaña): recarga en solo lectura.
        if (result.code === "budget_closed") {
          startTransition(() => router.refresh());
        }
      }
      return result;
    },
    [router],
  );

  const registerFlush = useCallback((flush: () => void) => {
    flushers.current.add(flush);
    return () => {
      flushers.current.delete(flush);
    };
  }, []);

  const setDirty = useCallback((key: string, isDirty: boolean) => {
    if (isDirty) dirty.current.add(key);
    else dirty.current.delete(key);
  }, []);

  const flushAll = useCallback(() => {
    for (const flush of [...flushers.current]) flush();
  }, []);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current.size > 0 || inFlightRef.current > 0) {
        flushAll();
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [flushAll]);

  const value = useMemo(
    () => ({
      status: inFlight > 0 ? ("saving" as const) : status,
      error,
      track,
      registerFlush,
      setDirty,
      flushAll,
    }),
    [inFlight, status, error, track, registerFlush, setDirty, flushAll],
  );

  return <SaveTrackerContext.Provider value={value}>{children}</SaveTrackerContext.Provider>;
}

export function useSaveTracker(): SaveTrackerValue {
  const ctx = useContext(SaveTrackerContext);
  if (!ctx) throw new Error("useSaveTracker debe usarse dentro de <SaveTrackerProvider>");
  return ctx;
}

/**
 * Guardado con debounce para un campo. `schedule(valor)` reinicia el
 * temporizador; `flush()` guarda ya (al salir del campo o al desmontar).
 */
export function useAutosave<V>(
  key: string,
  save: (value: V) => Promise<ActionResult<unknown>>,
  delayMs = 700,
) {
  const { track, registerFlush, setDirty } = useSaveTracker();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ value: V } | null>(null);
  const saveRef = useRef(save);

  useEffect(() => {
    saveRef.current = save;
  });

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setDirty(key, false);
    void track(() => saveRef.current(next.value));
  }, [key, setDirty, track]);

  const schedule = useCallback(
    (value: V) => {
      pending.current = { value };
      setDirty(key, true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, delayMs);
    },
    [delayMs, flush, key, setDirty],
  );

  /** Descarta lo pendiente sin guardarlo (p. ej. si el valor volvió a ser inválido). */
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    setDirty(key, false);
  }, [key, setDirty]);

  useEffect(() => {
    const unregister = registerFlush(flush);
    return () => {
      unregister();
      flush(); // al desmontar no se pierde lo escrito
    };
  }, [flush, registerFlush]);

  return { schedule, flush, cancel };
}

export function SaveIndicator() {
  const { status, error } = useSaveTracker();
  return (
    <p
      role="status"
      aria-live="polite"
      className="flex min-h-6 items-center gap-1.5 text-sm"
      data-status={status}
    >
      {status === "saving" ? (
        <>
          <Loader2 className="text-muted-foreground size-4 animate-spin" aria-hidden="true" />
          <span className="text-muted-foreground">Guardando…</span>
        </>
      ) : status === "saved" ? (
        <>
          <CircleCheck className="text-positive size-4" aria-hidden="true" />
          <span className="text-muted-foreground">Guardado</span>
        </>
      ) : status === "error" ? (
        <>
          <CircleAlert className="text-destructive size-4" aria-hidden="true" />
          <span className="text-destructive">{error}</span>
        </>
      ) : (
        <span className="text-muted-foreground">Los cambios se guardan solos</span>
      )}
    </p>
  );
}
