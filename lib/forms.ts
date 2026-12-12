/** Estado que devuelven las Server Actions a los formularios (useActionState). */
export interface FormState {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string[]>;
  /** Valores no sensibles para repoblar el formulario (nunca contraseñas). */
  values?: Record<string, string>;
}

export const initialFormState: FormState = { status: "idle" };

export function formString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}
