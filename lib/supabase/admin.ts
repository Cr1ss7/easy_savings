import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/database.types";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";

/**
 * Cliente ADMIN (llave secreta) — SALTA RLS.
 * Solo para operaciones administrativas que no pueden hacerse con la sesión del
 * usuario (p. ej. eliminar su cuenta de auth.users). Siempre verifica primero la
 * identidad del usuario con el cliente normal y opera ÚNICAMENTE sobre su id.
 */
export function createSupabaseAdminClient() {
  const { SUPABASE_SECRET_KEY } = getServerEnv();
  if (!SUPABASE_SECRET_KEY) {
    throw new Error("Falta SUPABASE_SECRET_KEY (solo servidor) para operaciones administrativas.");
  }
  return createClient<Database>(getPublicEnv().NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
