"use client";

import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/forms";

export function FormMessage({ state }: { state: FormState }) {
  if (!state.message) return null;
  const isError = state.status === "error";
  return (
    <Alert
      variant={isError ? "destructive" : "default"}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
    >
      {isError ? <CircleAlert /> : <CircleCheck />}
      <AlertDescription className={isError ? undefined : "text-foreground"}>
        {state.message}
      </AlertDescription>
    </Alert>
  );
}

export function SubmitButton({
  children,
  pendingText = "Procesando…",
  variant,
}: {
  children: ReactNode;
  pendingText?: string;
  variant?: "default" | "outline" | "destructive" | "secondary";
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      className="h-10 w-full"
      disabled={pending}
      aria-disabled={pending}
      variant={variant}
    >
      {pending ? (
        <>
          <Loader2 className="animate-spin" aria-hidden="true" />
          {pendingText}
        </>
      ) : (
        children
      )}
    </Button>
  );
}
