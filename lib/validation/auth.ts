import { z } from "zod";

/**
 * Esquemas de validación de autenticación (se ejecutan en el SERVIDOR dentro de
 * las Server Actions; el cliente nunca es la fuente de verdad).
 *
 * Política de contraseñas según NIST SP 800-63B rev. 4:
 *  - Mínimo 15 caracteres (contraseña como único factor).
 *  - Máximo ≥ 64: aceptamos hasta 72 bytes (límite real de bcrypt en Supabase).
 *  - SIN reglas de composición (mayúsculas/símbolos obligatorios) ni caducidad.
 *  - Se acepta cualquier carácter Unicode (incluidos espacios) y se normaliza NFKC.
 *  - Se compara contra listas de contraseñas filtradas/comunes (ver password-policy.ts).
 */
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_BYTES = 72;

const utf8Length = (value: string) => new TextEncoder().encode(value).length;

export const emailSchema = z
  .string({ error: "Escribe tu correo." })
  .trim()
  .toLowerCase()
  .max(254, "El correo es demasiado largo.")
  .pipe(z.email({ error: "Escribe un correo válido." }));

/** Contraseña existente (login): solo límites de tamaño, sin revelar la política. */
export const currentPasswordSchema = z
  .string({ error: "Escribe tu contraseña." })
  .min(1, "Escribe tu contraseña.")
  .transform((value) => value.normalize("NFKC"))
  .refine((value) => utf8Length(value) <= PASSWORD_MAX_BYTES, "La contraseña es demasiado larga.");

/** Contraseña nueva (registro / cambio). */
export const newPasswordSchema = z
  .string({ error: "Escribe una contraseña." })
  .transform((value) => value.normalize("NFKC"))
  .refine(
    (value) => [...value].length >= PASSWORD_MIN_LENGTH,
    `Usa al menos ${PASSWORD_MIN_LENGTH} caracteres. Una frase de varias palabras es ideal.`,
  )
  .refine(
    (value) => utf8Length(value) <= PASSWORD_MAX_BYTES,
    "La contraseña es demasiado larga (máximo 72 bytes).",
  );

export const fullNameSchema = z
  .string()
  .trim()
  .max(120, "El nombre es demasiado largo.")
  .transform((value) => (value.length ? value : null));

export const signInSchema = z.object({
  email: emailSchema,
  password: currentPasswordSchema,
});

export const signUpSchema = z
  .object({
    fullName: fullNameSchema,
    email: emailSchema,
    password: newPasswordSchema,
    confirmPassword: z.string().transform((value) => value.normalize("NFKC")),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Las contraseñas no coinciden.",
  });

export const recoverSchema = z.object({ email: emailSchema });

export const updatePasswordSchema = z
  .object({
    password: newPasswordSchema,
    confirmPassword: z.string().transform((value) => value.normalize("NFKC")),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Las contraseñas no coinciden.",
  });

export const totpCodeSchema = z
  .string({ error: "Escribe el código." })
  .trim()
  .regex(/^\d{6}$/, "El código tiene 6 dígitos.");

export const uuidSchema = z.uuid();

export const otpTypeSchema = z.enum(["email", "signup", "recovery", "email_change"]);

/**
 * Evita redirecciones abiertas: solo rutas internas absolutas ("/algo"),
 * nunca "//dominio", "/\\dominio" ni URLs con esquema.
 */
export function safeRedirectPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  try {
    const url = new URL(value, "http://localhost");
    if (url.origin !== "http://localhost") return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}

/** Convierte los errores de Zod en { campo: [mensajes] } para el formulario. */
export function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
