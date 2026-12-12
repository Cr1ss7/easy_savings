/**
 * Pruebas del cambio de grupo 50/30/20 de una categoría (Fase 6) contra el
 * PostgREST real de Supabase local, con dos usuarios con sesión AAL2:
 *  - A cambia el grupo de su categoría y se guarda; valores fuera del enum o
 *    categorías borradas se rechazan.
 *  - B (con sus repositorios, con el userId de A o con PostgREST directo) no
 *    puede cambiar el grupo de una categoría de A.
 *
 * Ejecutar con:  npm run test:integration   (requiere `npm run db:start`)
 * Se niega a correr contra algo que no sea Supabase local.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/db/database.types";
import type { SpendingGroup } from "@/lib/domain/types";
import { RepositoryError, type RepositoryErrorCode } from "@/lib/repositories/errors";
import { SupabaseCategoryRepository } from "@/lib/repositories/supabase/budget-repository";
import { setCategoryGroupSchema } from "@/lib/validation/budget";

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

const PASSWORD = "prueba integracion segura 2026";
const suffix = Date.now();

const users = {
  a: { email: `group.a.${suffix}@test.local`, id: "", client: null as unknown as Db },
  b: { email: `group.b.${suffix}@test.local`, id: "", client: null as unknown as Db },
};

/** Crea el usuario, inicia sesión y completa el MFA obligatorio (sesión AAL2). */
async function createSignedInUser(email: string) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  const client = createClient<Database>(url, publishableKey, options);
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (signInError) throw signInError;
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

/** Espera que la promesa falle con un RepositoryError del código indicado. */
async function expectRepoError(promise: Promise<unknown>, code: RepositoryErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `se esperaba RepositoryError(${code})`).toBeInstanceOf(RepositoryError);
  expect((error as RepositoryError).code).toBe(code);
}

/** Grupo guardado en la BD, leído por A (dueño). */
async function groupOfA(categoryId: string): Promise<SpendingGroup> {
  const { data, error } = await users.a.client
    .from("categories")
    .select("group_503020")
    .eq("id", categoryId)
    .single();
  if (error) throw error;
  return data.group_503020;
}

let repoA: SupabaseCategoryRepository;
let repoB: SupabaseCategoryRepository;
let comidaId = "";

beforeAll(async () => {
  Object.assign(users.a, await createSignedInUser(users.a.email));
  Object.assign(users.b, await createSignedInUser(users.b.email));
  repoA = new SupabaseCategoryRepository(users.a.client, users.a.id);
  repoB = new SupabaseCategoryRepository(users.b.client, users.b.id);
  const comida = (await repoA.list()).find((c) => c.name === "Comida");
  if (!comida) throw new Error("A no tiene la categoría por defecto Comida");
  comidaId = comida.id;
});

afterAll(async () => {
  for (const user of Object.values(users)) {
    if (user.id) await admin.auth.admin.deleteUser(user.id);
  }
});

describe("setCategoryGroupSchema", () => {
  const id = "3f1c2a9e-6b1d-4c8e-9a2f-1b2c3d4e5f60";

  it("acepta un uuid y un grupo válido", () => {
    for (const group of ["need", "want", "saving"]) {
      expect(setCategoryGroupSchema.safeParse({ id, group })).toEqual({
        success: true,
        data: { id, group },
      });
    }
  });

  it("rechaza ids que no son uuid", () => {
    for (const bad of ["", "1", "comida", "' or 1=1 --", `${id}x`, null, 123]) {
      expect(setCategoryGroupSchema.safeParse({ id: bad, group: "want" }).success).toBe(false);
    }
  });

  it("rechaza grupos desconocidos", () => {
    for (const bad of ["xxx", "NEED", "", "deseo", null, 1]) {
      expect(setCategoryGroupSchema.safeParse({ id, group: bad }).success).toBe(false);
    }
  });

  it("descarta campos extra como user_id", () => {
    const parsed = setCategoryGroupSchema.safeParse({
      id,
      group: "want",
      user_id: "00000000-0000-0000-0000-000000000000",
    });
    expect(parsed.success && parsed.data).toEqual({ id, group: "want" });
  });
});

describe("A: cambia el grupo de su categoría", () => {
  it("Comida empieza como necesidad", async () => {
    expect(await groupOfA(comidaId)).toBe("need");
  });

  it("setGroup(want) se guarda y se lee de vuelta", async () => {
    const updated = await repoA.setGroup(comidaId, "want");
    expect(updated).toMatchObject({ id: comidaId, name: "Comida", group: "want" });
    expect(await groupOfA(comidaId)).toBe("want");
    expect((await repoA.list()).find((c) => c.id === comidaId)?.group).toBe("want");
  });

  it("un grupo fuera del enum por PostgREST directo falla (22P02) y no cambia nada", async () => {
    const { data, error } = await users.a.client
      .from("categories")
      .update({ group_503020: "xxx" as unknown as SpendingGroup })
      .eq("id", comidaId)
      .select("id");
    expect(data).toBeNull();
    expect(error?.code).toBe("22P02");
    expect(await groupOfA(comidaId)).toBe("want");
  });

  it("un grupo fuera del enum por el repositorio → validation", async () => {
    await expectRepoError(
      repoA.setGroup(comidaId, "xxx" as unknown as SpendingGroup),
      "validation",
    );
    expect(await groupOfA(comidaId)).toBe("want");
  });

  it("setGroup sobre una categoría borrada → not_found", async () => {
    const added = await repoA.add({ name: `Temporal ${suffix}` });
    await repoA.softDelete(added.id);
    await expectRepoError(repoA.setGroup(added.id, "saving"), "not_found");
    expect(await groupOfA(added.id)).toBe("need");
  });

  it("setGroup con un id inexistente → not_found", async () => {
    await expectRepoError(
      repoA.setGroup("3f1c2a9e-6b1d-4c8e-9a2f-1b2c3d4e5f60", "want"),
      "not_found",
    );
  });
});

describe("B no puede cambiar el grupo de una categoría de A", () => {
  it("B con SU repositorio → not_found", async () => {
    await expectRepoError(repoB.setGroup(comidaId, "saving"), "not_found");
  });

  it("B con un repositorio construido con el userId de A (bug simulado) → not_found", async () => {
    const spoofed = new SupabaseCategoryRepository(users.b.client, users.a.id);
    await expectRepoError(spoofed.setGroup(comidaId, "saving"), "not_found");
  });

  it("B por PostgREST directo: el UPDATE no afecta filas (RLS)", async () => {
    const { data, error } = await users.b.client
      .from("categories")
      .update({ group_503020: "saving" })
      .eq("id", comidaId)
      .select("id, group_503020");
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("B tampoco puede leer la categoría de A", async () => {
    const { data, error } = await users.b.client.from("categories").select("id").eq("id", comidaId);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("B sí puede cambiar el grupo de SU propia categoría (control positivo)", async () => {
    const own = (await repoB.list()).find((c) => c.name === "Comida");
    expect(own).toBeDefined();
    expect(own!.id).not.toBe(comidaId);
    expect((await repoB.setGroup(own!.id, "saving")).group).toBe("saving");
  });

  it("el grupo de la categoría de A no cambió", async () => {
    expect(await groupOfA(comidaId)).toBe("want");
  });
});
