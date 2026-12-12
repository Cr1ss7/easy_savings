#!/usr/bin/env node
/**
 * Lanza las pruebas de integración contra Supabase LOCAL, leyendo las llaves de
 * `supabase status` (nunca de .env.local, para no tocar el proyecto real).
 */
import { execFileSync, spawnSync } from "node:child_process";

let status;
try {
  status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
} catch {
  console.error("Supabase local no está corriendo. Ejecuta primero: npm run db:start");
  process.exit(1);
}

const env = {
  ...process.env,
  SUPABASE_TEST_URL: status.API_URL,
  SUPABASE_TEST_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
  SUPABASE_TEST_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
};

const result = spawnSync("npx", ["vitest", "run", "--project", "integration"], {
  env,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
