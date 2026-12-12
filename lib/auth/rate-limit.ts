import "server-only";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";

import { getServerEnv } from "@/lib/env.server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Limitador de intentos contra fuerza bruta y abuso de correo.
 *
 * Por qué hace falta además del de Supabase: las llamadas a Auth salen desde el
 * servidor (Vercel), así que Supabase ve la IP del servidor y no la del atacante.
 * Aquí limitamos por cuenta (correo) y por IP real del cliente.
 *
 * Las claves se guardan como HMAC-SHA256 (nunca correo ni IP en claro).
 */

export const RATE_LIMITS = {
  signInEmail: { limit: 10, windowSeconds: 15 * 60 },
  signInIp: { limit: 30, windowSeconds: 15 * 60 },
  signUpIp: { limit: 5, windowSeconds: 60 * 60 },
  recoverEmail: { limit: 3, windowSeconds: 60 * 60 },
  recoverIp: { limit: 10, windowSeconds: 60 * 60 },
  mfaUser: { limit: 10, windowSeconds: 15 * 60 },
  passwordUser: { limit: 5, windowSeconds: 15 * 60 },
  // Escrituras del presupuesto (autoguardado incluido): ~2 por segundo sostenido.
  budgetWrite: { limit: 600, windowSeconds: 5 * 60 },
  // Crear o eliminar meses: operaciones más pesadas.
  budgetCreate: { limit: 30, windowSeconds: 60 * 60 },
  // Importar de Excel: 1 llamada por mes importado (un archivo de 10 años = 120).
  budgetImport: { limit: 150, windowSeconds: 60 * 60 },
  // Exportar: lee muchos meses de una vez (consulta pesada).
  dataExport: { limit: 30, windowSeconds: 60 * 60 },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;

/** IP del cliente según el proxy de la plataforma (Vercel fija x-forwarded-for). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip") || "unknown";
}

function hmacKey(name: RateLimitName, subject: string, secret: string): string {
  const digest = createHmac("sha256", secret).update(`${name}:${subject}`).digest("hex");
  return `${name}:${digest}`;
}

/**
 * Consume un intento. Devuelve true si está permitido.
 * Sin SUPABASE_SECRET_KEY: en desarrollo se omite con aviso; en producción falla
 * cerrado (no se permite operar sin protección contra fuerza bruta).
 */
export async function consumeRateLimit(name: RateLimitName, subject: string): Promise<boolean> {
  const { SUPABASE_SECRET_KEY } = getServerEnv();
  if (!SUPABASE_SECRET_KEY) {
    if (process.env.NODE_ENV === "production") {
      console.error("[rate-limit] Falta SUPABASE_SECRET_KEY: se bloquea la operación.");
      return false;
    }
    console.warn(
      "[rate-limit] SUPABASE_SECRET_KEY no configurada: limitador desactivado (solo dev).",
    );
    return true;
  }

  const { limit, windowSeconds } = RATE_LIMITS[name];
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("consume_rate_limit", {
    p_key: hmacKey(name, subject, SUPABASE_SECRET_KEY),
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit] Error del limitador", { code: error.code });
    return process.env.NODE_ENV !== "production";
  }
  return data === true;
}

export async function resetRateLimit(name: RateLimitName, subject: string): Promise<void> {
  const { SUPABASE_SECRET_KEY } = getServerEnv();
  if (!SUPABASE_SECRET_KEY) return;
  const admin = createSupabaseAdminClient();
  await admin.rpc("reset_rate_limit", { p_key: hmacKey(name, subject, SUPABASE_SECRET_KEY) });
}
