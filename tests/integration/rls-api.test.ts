/**
 * Pruebas de control de acceso POR API (PostgREST real de Supabase local):
 * el usuario B no puede leer, editar ni borrar datos del usuario A, y una sesión
 * sin el segundo factor (AAL1) no accede a nada (MFA obligatorio en la BD).
 *
 * Ejecutar con:  npm run test:integration   (requiere `npm run db:start`)
 * Se niega a correr contra algo que no sea Supabase local.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/db/database.types";

import { totp } from "../helpers/totp";

const url = process.env.SUPABASE_TEST_URL ?? "";
const publishableKey = process.env.SUPABASE_TEST_PUBLISHABLE_KEY ?? "";
const secretKey = process.env.SUPABASE_TEST_SECRET_KEY ?? "";

if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  throw new Error("Las pruebas de integración solo pueden correr contra Supabase LOCAL.");
}

type Db = SupabaseClient<Database>;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin: Db = createClient<Database>(url, secretKey, options);
const anon: Db = createClient<Database>(url, publishableKey, options);

const PASSWORD = "prueba integracion segura 2026";
const suffix = Date.now();
const users = {
  a: { email: `a.${suffix}@test.local`, id: "", client: null as unknown as Db },
  b: { email: `b.${suffix}@test.local`, id: "", client: null as unknown as Db },
};
let budgetA = "";

async function signInPasswordOnly(email: string): Promise<Db> {
  const client = createClient<Database>(url, publishableKey, options);
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return client;
}

/** Crea el usuario, inicia sesión y completa el MFA obligatorio (sesión AAL2). */
async function createSignedInUser(email: string) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Prueba" },
  });
  if (error) throw error;
  const client = await signInPasswordOnly(email);
  const { data: factor, error: enrollError } = await client.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "pruebas",
  });
  if (enrollError) throw enrollError;
  const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: totp(factor.totp.secret),
  });
  if (verifyError) throw verifyError;
  return { id: data.user.id, client };
}

beforeAll(async () => {
  Object.assign(users.a, await createSignedInUser(users.a.email));
  Object.assign(users.b, await createSignedInUser(users.b.email));
  const { data, error } = await users.a.client.rpc("create_budget", { p_year: 2026, p_month: 12 });
  if (error) throw error;
  budgetA = data;
});

afterAll(async () => {
  // Cerrar el mes primero comprueba que eliminar la cuenta funciona aunque haya meses cerrados.
  await users.a.client?.from("budgets").update({ status: "closed" }).eq("id", budgetA);
  for (const user of Object.values(users)) {
    if (user.id) await admin.auth.admin.deleteUser(user.id);
  }
});

describe("alta de usuario", () => {
  it("crea perfil y plantilla de 12 categorías", async () => {
    const { data: categories } = await users.a.client.from("categories").select("id");
    expect(categories).toHaveLength(12);
    const { data: profile } = await users.a.client.from("profiles").select("full_name").single();
    expect(profile?.full_name).toBe("Prueba");
  });
});

describe("aislamiento entre usuarios (A vs B)", () => {
  it("B no puede LEER los meses ni partidas de A", async () => {
    const { data: budgets } = await users.b.client.from("budgets").select("id").eq("id", budgetA);
    expect(budgets).toEqual([]);
    const { data: items } = await users.b.client
      .from("budget_items")
      .select("id")
      .eq("budget_id", budgetA);
    expect(items).toEqual([]);
    const { data: profiles } = await users.b.client.from("profiles").select("id");
    expect(profiles?.map((p) => p.id)).toEqual([users.b.id]);
  });

  it("B no puede EDITAR datos de A", async () => {
    const { data } = await users.b.client
      .from("budget_items")
      .update({ actual_amount: 999 })
      .eq("budget_id", budgetA)
      .select("id");
    expect(data).toEqual([]);

    const { data: profileUpdate } = await users.b.client
      .from("profiles")
      .update({ full_name: "Hackeado" })
      .eq("id", users.a.id)
      .select("id");
    expect(profileUpdate).toEqual([]);

    const { data: check } = await users.a.client
      .from("budget_items")
      .select("actual_amount")
      .eq("budget_id", budgetA)
      .not("actual_amount", "is", null);
    expect(check).toEqual([]);
  });

  it("B no puede BORRAR datos de A (ni nadie borra físicamente)", async () => {
    const { error } = await users.b.client.from("budgets").delete().eq("id", budgetA);
    expect(error?.code).toBe("42501");
    const { error: ownError } = await users.a.client.from("budgets").delete().eq("id", budgetA);
    expect(ownError?.code).toBe("42501");
  });

  it("B no puede crear filas dentro del mes de A", async () => {
    const asB = await users.b.client.from("income_items").insert({
      budget_id: budgetA,
      user_id: users.b.id,
      kind: "actual",
      name: "Intruso",
    });
    expect(asB.error).not.toBeNull();

    const impersonating = await users.b.client.from("income_items").insert({
      budget_id: budgetA,
      user_id: users.a.id,
      kind: "actual",
      name: "Intruso",
    });
    expect(impersonating.error?.code).toBe("42501");
  });

  it("B no puede copiar un mes de A con create_budget", async () => {
    const { error } = await users.b.client.rpc("create_budget", {
      p_year: 2027,
      p_month: 1,
      p_source_budget_id: budgetA,
    });
    expect(error?.code).toBe("P0002");
  });

  it("nadie puede reasignar el dueño de una fila", async () => {
    const { error } = await users.a.client
      .from("budget_items")
      .update({ user_id: users.b.id } as never)
      .eq("budget_id", budgetA);
    expect(error?.code).toBe("42501");
  });
});

describe("MFA obligatorio a nivel de base de datos", () => {
  it("con solo la contraseña (AAL1) no se ven ni los datos propios", async () => {
    const aal1 = await signInPasswordOnly(users.a.email);
    const { data: budgets } = await aal1.from("budgets").select("id");
    expect(budgets).toEqual([]);
    const { data: profiles } = await aal1.from("profiles").select("id");
    expect(profiles).toEqual([]);
  });

  it("con solo la contraseña (AAL1) no se puede escribir", async () => {
    const aal1 = await signInPasswordOnly(users.a.email);
    const { error } = await aal1.rpc("create_budget", { p_year: 2030, p_month: 1 });
    expect(error?.code).toBe("42501");
    const { data } = await aal1
      .from("budget_items")
      .update({ actual_amount: 1 })
      .eq("budget_id", budgetA)
      .select("id");
    expect(data).toEqual([]);
  });
});

describe("accesos sin sesión y funciones internas", () => {
  it("anon no puede leer ninguna tabla", async () => {
    for (const table of ["profiles", "budgets", "budget_items", "categories"] as const) {
      const { error } = await anon.from(table).select("id").limit(1);
      expect(error?.code, table).toBe("42501");
    }
  });

  it("ni anon ni un usuario pueden usar el limitador de intentos", async () => {
    const args = { p_key: "test:xxxxxxxx", p_limit: 1000, p_window_seconds: 60 };
    expect((await anon.rpc("consume_rate_limit", args)).error).not.toBeNull();
    expect((await users.a.client.rpc("consume_rate_limit", args)).error).not.toBeNull();
  });
});
