/**
 * Pruebas de los repositorios del editor de presupuesto (Fase 4) contra el
 * PostgREST real de Supabase local, con dos usuarios con sesión AAL2:
 *  - A recorre el flujo completo del editor (crear mes, editar montos en
 *    centavos exactos, partidas, ingresos, categorías, cerrar/reabrir, copiar).
 *  - B, con SUS repositorios, no puede leer ni modificar nada de A usando los
 *    ids de A (todo termina en `not_found`, sin revelar si el id existe).
 *  - B instanciando los repositorios con el userId de A (bug simulado en el
 *    servidor) tampoco puede: RLS usa el JWT, no el id que recibe el repositorio.
 *
 * Ejecutar con:  npm run test:integration   (requiere `npm run db:start`)
 * Se niega a correr contra algo que no sea Supabase local.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/db/database.types";
import type { BudgetDetail } from "@/lib/domain/types";
import { RepositoryError, type RepositoryErrorCode } from "@/lib/repositories/errors";
import {
  SupabaseBudgetItemRepository,
  SupabaseBudgetRepository,
  SupabaseCategoryRepository,
  SupabaseIncomeItemRepository,
} from "@/lib/repositories/supabase/budget-repository";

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

function repositories(client: Db, userId: string) {
  return {
    budgets: new SupabaseBudgetRepository(client, userId),
    incomeItems: new SupabaseIncomeItemRepository(client, userId),
    budgetItems: new SupabaseBudgetItemRepository(client, userId),
    categories: new SupabaseCategoryRepository(client, userId),
  };
}
type Repos = ReturnType<typeof repositories>;

const users = {
  a: { email: `repo.a.${suffix}@test.local`, id: "", client: null as unknown as Db },
  b: { email: `repo.b.${suffix}@test.local`, id: "", client: null as unknown as Db },
};
let a: Repos;
let b: Repos;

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

async function getDetail(repos: Repos, year: number, month: number): Promise<BudgetDetail> {
  const detail = await repos.budgets.getByPeriod(year, month);
  if (!detail) throw new Error(`No existe el mes ${month}/${year}`);
  return detail;
}

function itemsOf(detail: BudgetDetail, categoryId: string) {
  return detail.items
    .filter((i) => i.categoryId === categoryId)
    .sort((x, y) => x.sortOrder - y.sortOrder);
}

function categoryByName(detail: BudgetDetail, name: string) {
  const category = detail.categories.find((c) => c.name === name);
  if (!category) throw new Error(`No existe la categoría ${name}`);
  return category;
}

/** Foto completa de los datos de A (para comprobar que B no cambió nada). */
async function snapshotA(): Promise<string> {
  const [dec, jan, categories, budgets] = await Promise.all([
    a.budgets.getByPeriod(2026, 12),
    a.budgets.getByPeriod(2027, 1),
    a.categories.list(),
    a.budgets.list(),
  ]);
  return JSON.stringify({ dec, jan, categories, budgets });
}

beforeAll(async () => {
  Object.assign(users.a, await createSignedInUser(users.a.email));
  Object.assign(users.b, await createSignedInUser(users.b.email));
  a = repositories(users.a.client, users.a.id);
  b = repositories(users.b.client, users.b.id);
});

afterAll(async () => {
  for (const user of Object.values(users)) {
    if (user.id) await admin.auth.admin.deleteUser(user.id);
  }
});

// Estado compartido entre pruebas (corren en orden dentro del archivo).
let decId = "";
let janId = "";

describe("A: flujo completo del editor", () => {
  it("crea el mes desde la plantilla y lo lee completo", async () => {
    decId = await a.budgets.create({ year: 2026, month: 12, sourceBudgetId: null });
    const detail = await getDetail(a, 2026, 12);
    expect(detail.budget.id).toBe(decId);
    expect(detail.budget.status).toBe("open");
    expect(detail.categories).toHaveLength(12);
    expect(detail.incomeItems).toHaveLength(4);
    expect(detail.items).toHaveLength(57);
  });

  it("no permite crear dos veces el mismo mes (conflict)", async () => {
    await expectRepoError(
      a.budgets.create({ year: 2026, month: 12, sourceBudgetId: null }),
      "conflict",
    );
  });

  it("guarda y lee montos en centavos exactos", async () => {
    const detail = await getDetail(a, 2026, 12);
    const alimentos = detail.items.find((i) => i.name === "Alimentos")!;
    const updated = await a.budgetItems.update(alimentos.id, { planned: 5000, actual: 6357 });
    expect(updated).toMatchObject({ planned: 5000, actual: 6357 });

    const income = detail.incomeItems.find((i) => i.kind === "planned" && i.name === "Ingreso 1")!;
    await a.incomeItems.update(income.id, { amount: 105965 });
    const actualIncome = detail.incomeItems.find((i) => i.kind === "actual")!;
    await a.incomeItems.update(actualIncome.id, { amount: 100001 });

    const reread = await getDetail(a, 2026, 12);
    expect(reread.items.find((i) => i.id === alimentos.id)).toMatchObject({
      planned: 5000,
      actual: 6357,
    });
    expect(reread.incomeItems.find((i) => i.id === income.id)?.amount).toBe(105965);
    expect(reread.incomeItems.find((i) => i.id === actualIncome.id)?.amount).toBe(100001);
  });

  it("deja un monto en blanco (null) distinto de 0", async () => {
    const detail = await getDetail(a, 2026, 12);
    const cine = detail.items.find((i) => i.name === "Cine")!;
    await a.budgetItems.update(cine.id, { planned: 0, actual: null });
    const reread = await getDetail(a, 2026, 12);
    expect(reread.items.find((i) => i.id === cine.id)).toMatchObject({ planned: 0, actual: null });
  });

  it("agrega, reordena y borra partidas", async () => {
    const detail = await getDetail(a, 2026, 12);
    const comida = categoryByName(detail, "Comida");
    const before = itemsOf(detail, comida.id);

    const added = await a.budgetItems.add({ budgetId: decId, categoryId: comida.id, name: "Café" });
    expect(added).toMatchObject({ name: "Café", planned: null, actual: null });
    expect(added.sortOrder).toBeGreaterThan(before[before.length - 1].sortOrder);

    const reversed = [added.id, ...before.map((i) => i.id).reverse()];
    await a.budgetItems.reorder(decId, comida.id, reversed);
    const reordered = itemsOf(await getDetail(a, 2026, 12), comida.id);
    expect(reordered.map((i) => i.id)).toEqual(reversed);
    expect(reordered.map((i) => i.sortOrder)).toEqual([0, 1, 2, 3]);

    await a.budgetItems.softDelete(added.id);
    const after = await getDetail(a, 2026, 12);
    expect(after.items.some((i) => i.id === added.id)).toBe(false);
    await expectRepoError(a.budgetItems.softDelete(added.id), "not_found");
    await expectRepoError(a.budgetItems.update(added.id, { actual: 1 }), "not_found");
  });

  it("reordenar con una lista parcial o repetida falla sin cambiar nada", async () => {
    const detail = await getDetail(a, 2026, 12);
    const comida = categoryByName(detail, "Comida");
    const ids = itemsOf(detail, comida.id).map((i) => i.id);
    await expectRepoError(a.budgetItems.reorder(decId, comida.id, ids.slice(1)), "not_found");
    await expectRepoError(
      a.budgetItems.reorder(decId, comida.id, [ids[0], ids[0], ...ids.slice(2)]),
      "validation",
    );
    expect(itemsOf(await getDetail(a, 2026, 12), comida.id).map((i) => i.id)).toEqual(ids);
  });

  it("agrega, reordena y borra líneas de ingreso", async () => {
    const added = await a.incomeItems.add({ budgetId: decId, kind: "planned", name: "Bono" });
    expect(added).toMatchObject({ kind: "planned", name: "Bono", amount: null });

    const planned = (await getDetail(a, 2026, 12)).incomeItems
      .filter((i) => i.kind === "planned")
      .sort((x, y) => x.sortOrder - y.sortOrder);
    expect(planned.map((i) => i.id)).toContain(added.id);

    const reversed = planned.map((i) => i.id).reverse();
    await a.incomeItems.reorder(decId, "planned", reversed);
    const reordered = (await getDetail(a, 2026, 12)).incomeItems
      .filter((i) => i.kind === "planned")
      .sort((x, y) => x.sortOrder - y.sortOrder);
    expect(reordered.map((i) => i.id)).toEqual(reversed);

    await a.incomeItems.softDelete(added.id);
    const after = await getDetail(a, 2026, 12);
    expect(after.incomeItems.some((i) => i.id === added.id)).toBe(false);
    await expectRepoError(a.incomeItems.update(added.id, { name: "Otro" }), "not_found");
  });

  it("agrega, renombra, reordena y borra categorías", async () => {
    const added = await a.categories.add({ name: "Viajes" });
    expect(added).toMatchObject({ name: "Viajes", isDefault: false, deletedAt: null });

    const renamed = await a.categories.rename(added.id, "Viajes y paseos");
    expect(renamed.name).toBe("Viajes y paseos");

    const listed = await a.categories.list();
    expect(listed).toHaveLength(13);
    const reversed = listed.map((c) => c.id).reverse();
    await a.categories.reorder(reversed);
    expect((await a.categories.list()).map((c) => c.id)).toEqual(reversed);

    const item = await a.budgetItems.add({
      budgetId: decId,
      categoryId: added.id,
      name: "Pasajes",
    });

    await a.categories.softDelete(added.id);
    expect((await a.categories.list()).some((c) => c.id === added.id)).toBe(false);
    const detail = await getDetail(a, 2026, 12);
    expect(detail.items.some((i) => i.id === item.id)).toBe(false);
    expect(detail.categories.some((c) => c.id === added.id)).toBe(false);

    await expectRepoError(
      a.budgetItems.add({ budgetId: decId, categoryId: added.id, name: "X" }),
      "not_found",
    );
    await expectRepoError(a.categories.rename(added.id, "Otra"), "not_found");
    await expectRepoError(a.categories.softDelete(added.id), "not_found");
  });

  it("un mes cerrado es de solo lectura y se puede reabrir", async () => {
    const closed = await a.budgets.setStatus(decId, "closed");
    expect(closed.status).toBe("closed");
    expect(closed.closedAt).not.toBeNull();

    const detail = await getDetail(a, 2026, 12);
    const item = detail.items[0];
    const comida = categoryByName(detail, "Comida");
    await expectRepoError(a.budgetItems.update(item.id, { actual: 100 }), "budget_closed");
    await expectRepoError(
      a.incomeItems.update(detail.incomeItems[0].id, { amount: 1 }),
      "budget_closed",
    );
    await expectRepoError(
      a.budgetItems.add({ budgetId: decId, categoryId: comida.id, name: "X" }),
      "budget_closed",
    );
    await expectRepoError(
      a.incomeItems.add({ budgetId: decId, kind: "actual", name: "X" }),
      "budget_closed",
    );
    await expectRepoError(a.budgets.updateNotes(decId, "x"), "budget_closed");
    expect((await getDetail(a, 2026, 12)).items.find((i) => i.id === item.id)?.actual).toBe(
      item.actual,
    );

    const reopened = await a.budgets.setStatus(decId, "open");
    expect(reopened.status).toBe("open");
    expect(reopened.closedAt).toBeNull();
    await a.budgets.updateNotes(decId, "Notas de diciembre");
    expect((await getDetail(a, 2026, 12)).budget.notes).toBe("Notas de diciembre");
  });

  it("findLatestBefore encuentra el mes anterior más reciente", async () => {
    expect((await a.budgets.findLatestBefore(2027, 1))?.id).toBe(decId);
    expect((await a.budgets.findLatestBefore(2030, 6))?.id).toBe(decId);
    expect(await a.budgets.findLatestBefore(2026, 12)).toBeNull();
  });

  it("crear a partir del mes anterior copia lo previsto y deja lo real en blanco", async () => {
    janId = await a.budgets.create({ year: 2027, month: 1, sourceBudgetId: decId });
    const dec = await getDetail(a, 2026, 12);
    const jan = await getDetail(a, 2027, 1);

    expect(jan.items).toHaveLength(dec.items.length);
    expect(jan.items.find((i) => i.name === "Alimentos")).toMatchObject({
      planned: 5000,
      actual: null,
    });
    expect(jan.items.every((i) => i.actual === null)).toBe(true);
    expect(
      jan.incomeItems.find((i) => i.kind === "planned" && i.name === "Ingreso 1")?.amount,
    ).toBe(105965);
    expect(jan.incomeItems.filter((i) => i.kind === "actual").every((i) => i.amount === null)).toBe(
      true,
    );

    const list = await a.budgets.list();
    expect(list.map((m) => m.id)).toEqual([janId, decId]);
  });
});

describe("B con SUS repositorios contra los ids de A", () => {
  let before = "";
  let dec: BudgetDetail;
  let bBudgetId = "";
  let bCategoryId = "";

  beforeAll(async () => {
    dec = await getDetail(a, 2026, 12);
    before = await snapshotA();
    bBudgetId = await b.budgets.create({ year: 2026, month: 12, sourceBudgetId: null });
    bCategoryId = (await b.categories.list())[0].id;
  });

  it("B no ve el mes de A (getByPeriod devuelve el suyo, nunca el de A)", async () => {
    const own = await b.budgets.getByPeriod(2026, 12);
    expect(own?.budget.id).toBe(bBudgetId);
    expect(await b.budgets.getByPeriod(2027, 1)).toBeNull();
    expect((await b.budgets.list()).map((m) => m.id)).toEqual([bBudgetId]);
    const ownIds = new Set([
      ...own!.items.map((i) => i.id),
      ...own!.incomeItems.map((i) => i.id),
      ...own!.categories.map((c) => c.id),
    ]);
    expect(dec.items.some((i) => ownIds.has(i.id))).toBe(false);
    expect(dec.categories.some((c) => ownIds.has(c.id))).toBe(false);
  });

  it("B no puede editar ni borrar partidas de A", async () => {
    const item = dec.items[0];
    await expectRepoError(b.budgetItems.update(item.id, { actual: 999 }), "not_found");
    await expectRepoError(b.budgetItems.update(item.id, { name: "Hackeada" }), "not_found");
    await expectRepoError(b.budgetItems.softDelete(item.id), "not_found");
  });

  it("B no puede editar ni borrar líneas de ingreso de A", async () => {
    const income = dec.incomeItems[0];
    await expectRepoError(b.incomeItems.update(income.id, { amount: 1 }), "not_found");
    await expectRepoError(b.incomeItems.softDelete(income.id), "not_found");
  });

  it("B no puede cerrar, editar ni borrar el mes de A", async () => {
    await expectRepoError(b.budgets.setStatus(decId, "closed"), "not_found");
    await expectRepoError(b.budgets.updateNotes(decId, "Hackeado"), "not_found");
    await expectRepoError(b.budgets.softDelete(decId), "not_found");
  });

  it("B no puede renombrar ni borrar categorías de A", async () => {
    const category = dec.categories[0];
    await expectRepoError(b.categories.rename(category.id, "Hackeada"), "not_found");
    await expectRepoError(b.categories.softDelete(category.id), "not_found");
  });

  it("B no puede agregar filas dentro del mes de A ni en categorías de A", async () => {
    await expectRepoError(
      b.budgetItems.add({ budgetId: decId, categoryId: bCategoryId, name: "Intruso" }),
      "not_found",
    );
    await expectRepoError(
      b.budgetItems.add({ budgetId: bBudgetId, categoryId: dec.categories[0].id, name: "Intruso" }),
      "not_found",
    );
    await expectRepoError(
      b.incomeItems.add({ budgetId: decId, kind: "actual", name: "Intruso" }),
      "not_found",
    );
  });

  it("B no puede reordenar con los ids de A", async () => {
    const comida = categoryByName(dec, "Comida");
    const ids = itemsOf(dec, comida.id).map((i) => i.id);
    await expectRepoError(b.budgetItems.reorder(decId, comida.id, ids.reverse()), "not_found");
    const planned = dec.incomeItems.filter((i) => i.kind === "planned").map((i) => i.id);
    await expectRepoError(b.incomeItems.reorder(decId, "planned", planned.reverse()), "not_found");
    await expectRepoError(
      b.categories.reorder(dec.categories.map((c) => c.id).reverse()),
      "not_found",
    );
  });

  it("B no puede copiar el mes de A", async () => {
    await expectRepoError(
      b.budgets.create({ year: 2027, month: 2, sourceBudgetId: decId }),
      "not_found",
    );
  });

  it("los datos de A no cambiaron", async () => {
    expect(await snapshotA()).toBe(before);
  });
});

describe("B con el userId de A (bug simulado): RLS usa el JWT, no el id recibido", () => {
  let before = "";
  let dec: BudgetDetail;
  let spoofed: Repos;

  beforeAll(async () => {
    dec = await getDetail(a, 2026, 12);
    before = await snapshotA();
    spoofed = repositories(users.b.client, users.a.id);
  });

  it("no puede leer nada de A", async () => {
    expect(await spoofed.budgets.getByPeriod(2026, 12)).toBeNull();
    expect(await spoofed.budgets.getByPeriod(2027, 1)).toBeNull();
    expect(await spoofed.budgets.list()).toEqual([]);
    expect(await spoofed.budgets.findLatestBefore(2030, 1)).toBeNull();
    expect(await spoofed.categories.list()).toEqual([]);
  });

  it("no puede modificar nada de A", async () => {
    await expectRepoError(spoofed.budgetItems.update(dec.items[0].id, { actual: 1 }), "not_found");
    await expectRepoError(spoofed.budgetItems.softDelete(dec.items[0].id), "not_found");
    await expectRepoError(
      spoofed.incomeItems.update(dec.incomeItems[0].id, { amount: 1 }),
      "not_found",
    );
    await expectRepoError(spoofed.incomeItems.softDelete(dec.incomeItems[0].id), "not_found");
    await expectRepoError(spoofed.budgets.setStatus(decId, "closed"), "not_found");
    await expectRepoError(spoofed.budgets.updateNotes(decId, "Hackeado"), "not_found");
    await expectRepoError(spoofed.budgets.softDelete(decId), "not_found");
    await expectRepoError(spoofed.categories.rename(dec.categories[0].id, "X"), "not_found");
    await expectRepoError(spoofed.categories.softDelete(dec.categories[0].id), "not_found");
  });

  it("no puede crear filas a nombre de A", async () => {
    // INSERT con user_id = A pero JWT de B: la política WITH CHECK lo rechaza (42501).
    await expectRepoError(spoofed.categories.add({ name: "Intrusa" }), "forbidden");
    await expectRepoError(
      spoofed.budgetItems.add({
        budgetId: decId,
        categoryId: dec.categories[0].id,
        name: "Intruso",
      }),
      "not_found",
    );
    await expectRepoError(
      spoofed.incomeItems.add({ budgetId: decId, kind: "actual", name: "Intruso" }),
      "not_found",
    );
  });

  it("los datos de A no cambiaron", async () => {
    expect(await snapshotA()).toBe(before);
  });
});
