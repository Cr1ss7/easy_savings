import { z } from "zod";

/**
 * Variables de entorno PÚBLICAS (se incrustan en el bundle del navegador).
 * Nunca pongas aquí secretos. Las variables NEXT_PUBLIC_* deben leerse de forma
 * literal (process.env.NEXT_PUBLIC_X) para que Next.js las pueda incrustar.
 */

/** Detecta si alguien pegó por error una llave secreta en una variable pública. */
function looksLikeSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload?.role === "service_role";
    } catch {
      return false;
    }
  }
  return false;
}

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .url({ protocol: /^https?$/ })
    .refine(
      (url) => url.startsWith("https://") || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url),
      "NEXT_PUBLIC_SUPABASE_URL debe usar https (http solo para Supabase local)",
    ),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(20, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY falta o es inválida")
    .refine(
      (key) => !looksLikeSecretKey(key),
      "¡Peligro! Pusiste una llave SECRETA/service_role en una variable pública. Usa la publishable/anon key.",
    ),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

let cached: PublicEnv | undefined;

export function getPublicEnv(): PublicEnv {
  if (cached) return cached;
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Variables de entorno inválidas:\n${issues.join("\n")}\nRevisa .env.local`);
  }
  cached = parsed.data;
  return cached;
}
