import "server-only";

import { z } from "zod";

/**
 * Variables de entorno SOLO DE SERVIDOR. `server-only` hace fallar el build si
 * algún componente de cliente importa este módulo, así la llave secreta nunca
 * llega al navegador.
 */
const serverEnvSchema = z.object({
  // Llave secreta (sb_secret_...) o service_role legacy. Salta RLS: úsala solo
  // para operaciones administrativas puntuales (p. ej. eliminar la cuenta).
  SUPABASE_SECRET_KEY: z.string().min(20).optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || undefined,
  });
  if (!parsed.success) {
    throw new Error("Variables de entorno de servidor inválidas. Revisa .env.local");
  }
  return parsed.data;
}
