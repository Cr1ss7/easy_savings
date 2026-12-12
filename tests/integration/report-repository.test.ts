/**
 * Pruebas del repositorio de reportes (Fase 5: dashboard e historial) contra el
 * PostgREST real de Supabase local, con dos usuarios con sesión AAL2:
 *  - A crea varios meses con montos conocidos (enviados como decimales exactos)
 *    y `totalsBetween` devuelve solo los meses del rango, en orden y con
 *    centavos exactos. El camino agregado (SUM en la BD) da los mismos totales
 *    que el camino detallado (getByPeriod + calculateBudget).
 *  - B no obtiene nada de A: ni con su repositorio, ni llamando a las RPCs de
 *    totales con los ids de A, ni instanciando el repositorio con el userId de
 *    A (bug simulado): RLS usa el JWT, no el id que recibe el repositorio.
 *  - Sin sesión (anon) o con sesión AAL1 tampoco se obtienen totales.
 *
 * Ejecutar con:  npm run test:integration   (requiere `npm run db:start`)
 * Se niega a correr contra algo que no sea Supabase local.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetInputFromDetail, calculateBudget } from "@/lib/budget/calculations";
import { categoryComparison, donutSlices, summaryFromTotals } from "@/lib/budget/reports";
import type { Database } from "@/lib/db/database.types";
import type { BudgetDetail, BudgetTotals } from "@/lib/domain/types";
import { RepositoryError, type RepositoryErrorCode } from "@/lib/repositories/errors";
import {
  SupabaseBudgetItemRepository,
  SupabaseBudgetRepository,
  SupabaseCategoryRepository,
} from "@/lib/repositories/supabase/budget-repository";
import { SupabaseReportRepository } from "@/lib/repositories/supabase/report-repository";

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
  a: { email: `report.a.${suffix}@test.local`, id: "", client: null as unknown as Db },
  b: { email: `report.b.${suffix}@test.local`, id: "", client: null as unknown as Db },
};

const YEAR_2026 = { from: { year: 2026, month: 1 }, to: { year: 2026, month: 12 } };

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

/**
 * NUMERIC se envía como texto decimal exacto ("63.57"), igual que hace el
 * repositorio; los tipos generados lo declaran como number.
 */
const money = (value: string) => value as unknown as number;

/** Fija previsto/real de la única partida con ese nombre en el mes (vía PostgREST). */
async function setItem(
  client: Db,
  budgetId: string,
  name: string,
  planned: string | null,
  actual: string | null,
) {
  const { data, error } = await client
    .from("budget_items")
    .update({
      planned_amount: planned === null ? null : money(planned),
      actual_amount: actual === null ? null : money(actual),
    })
    .eq("budget_id", budgetId)
    .eq("name", name)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  expect(data, `partida ${name}`).toHaveLength(1);
}

/** Fija el monto de la línea de ingreso con ese tipo y nombre (vía PostgREST). */
async function setIncome(
  client: Db,
  budgetId: string,
  kind: "planned" | "actual",
  name: string,
  amount: string,
) {
  const { data, error } = await client
    .from("income_items")
    .update({ amount: money(amount) })
    .eq("budget_id", budgetId)
    .eq("kind", kind)
    .eq("name", name)
    .is("deleted_at", null)
    .select("id");
  if (error) throw error;
  expect(data, `ingreso ${kind} ${name}`).toHaveLength(1);
}

async function getDetail(client: Db, userId: string, year: number, month: number) {
  const detail = await new SupabaseBudgetRepository(client, userId).getByPeriod(year, month);
  if (!detail) throw new Error(`No existe el mes ${month}/${year}`);
  return detail;
}

function categoryNamed(totals: BudgetTotals, name: string) {
  const category = totals.categories.find((c) => c.name === name);
  if (!category) throw new Error(`No existe la categoría ${name} en el mes`);
  return category;
}

/** Ids de los meses de A creados en beforeAll. */
const ids = { dec2025: "", oct: "", nov: "", dec: "", jan2027: "" };

beforeAll(async () => {
  Object.assign(users.a, await createSignedInUser(users.a.email));
  Object.assign(users.b, await createSignedInUser(users.b.email));

  const a = users.a.client;
  const budgets = new SupabaseBudgetRepository(a, users.a.id);
  const categories = new SupabaseCategoryRepository(a, users.a.id);
  const items = new SupabaseBudgetItemRepository(a, users.a.id);

  const create = (year: number, month: number) =>
    budgets.create({ year, month, sourceBudgetId: null });
  ids.dec2025 = await create(2025, 12);
  ids.oct = await create(2026, 10);
  ids.nov = await create(2026, 11);
  ids.dec = await create(2026, 12);
  ids.jan2027 = await create(2027, 1);

  // Diciembre 2026: los montos del Excel.
  await setItem(a, ids.dec, "Alimentos", "50", "63.57");
  await setItem(a, ids.dec, "Restaurantes o salidas", "80", "40");
  await setItem(a, ids.dec, "Cuenta de jubilación", "100", "150");
  await setIncome(a, ids.dec, "planned", "Ingreso 1", "1059.65");
  await setIncome(a, ids.dec, "planned", "Ingresos adicionales", "80");
  await setIncome(a, ids.dec, "actual", "Ingreso 1", "1000.01");

  // Una partida extra borrada lógicamente no debe sumar.
  const comidaId = (await categories.list()).find((c) => c.name === "Comida")!.id;
  const cafe = await items.add({ budgetId: ids.dec, categoryId: comidaId, name: "Café" });
  await setItem(a, ids.dec, "Café", "999", "999");
  await items.softDelete(cafe.id);

  // Noviembre 2026: con una categoría que luego se borra (el mes se cierra
  // antes, así que conserva su historial).
  await setItem(a, ids.nov, "Alimentos", "20", "25.50");
  await setIncome(a, ids.nov, "planned", "Ingreso 1", "900");
  const viajes = await categories.add({ name: "Viajes" });
  await items.add({ budgetId: ids.nov, categoryId: viajes.id, name: "Pasajes" });
  await setItem(a, ids.nov, "Pasajes", "300", "250");
  await budgets.setStatus(ids.nov, "closed");
  await categories.softDelete(viajes.id);

  // Categoría viva creada después de los meses (sin partidas en ellos).
  await categories.add({ name: "Club" });

  // Fuera de rango o borrados: no deben aparecer en 2026.
  await setItem(a, ids.dec2025, "Alimentos", "1", "1");
  await setItem(a, ids.jan2027, "Alimentos", "2", "2");
  await setItem(a, ids.oct, "Alimentos", "777", "777");
  await budgets.softDelete(ids.oct);
});

afterAll(async () => {
  for (const user of Object.values(users)) {
    if (user.id) await admin.auth.admin.deleteUser(user.id);
  }
});

describe("A: totales agregados de sus meses", () => {
  let totals: BudgetTotals[] = [];

  beforeAll(async () => {
    totals = await new SupabaseReportRepository(users.a.client, users.a.id).totalsBetween(
      YEAR_2026.from,
      YEAR_2026.to,
    );
  });

  it("devuelve solo los meses del rango, del más antiguo al más reciente", () => {
    // Octubre está borrado; dic 2025 y ene 2027 quedan fuera del rango.
    expect(totals.map((t) => [t.budget.year, t.budget.month])).toEqual([
      [2026, 11],
      [2026, 12],
    ]);
    expect(totals.map((t) => t.budget.id)).toEqual([ids.nov, ids.dec]);
    expect(totals.map((t) => t.budget.status)).toEqual(["closed", "open"]);
  });

  it("diciembre: ingresos y categorías en centavos exactos", () => {
    const dec = totals[1];
    expect(dec.plannedIncome).toBe(113965);
    expect(dec.actualIncome).toBe(100001);
    // Comida = Alimentos (50 / 63.57) + Restaurantes (80 / 40); el Café borrado no suma.
    expect(categoryNamed(dec, "Comida")).toMatchObject({
      planned: 13000,
      actual: 10357,
      isSavings: false,
    });
    expect(categoryNamed(dec, "Ahorros o inversiones")).toMatchObject({
      planned: 10000,
      actual: 15000,
      isSavings: true,
    });
    expect(dec.categories.filter((c) => c.isSavings).map((c) => c.name)).toEqual([
      "Ahorros o inversiones",
    ]);
    // Las 12 categorías por defecto, en su orden; ni "Club" ni "Viajes" (sin partidas aquí).
    expect(dec.categories).toHaveLength(12);
    const orders = dec.categories.map((c) => c.sortOrder);
    expect(orders).toEqual([...orders].sort((x, y) => x - y));
    expect(dec.categories.some((c) => c.name === "Club" || c.name === "Viajes")).toBe(false);
    expect(categoryNamed(dec, "Legal")).toMatchObject({ planned: 0, actual: 0 });
  });

  it("noviembre (cerrado): conserva la categoría borrada después del cierre", () => {
    const nov = totals[0];
    expect(nov.plannedIncome).toBe(90000);
    expect(nov.actualIncome).toBe(0);
    expect(categoryNamed(nov, "Comida")).toMatchObject({ planned: 2000, actual: 2550 });
    expect(categoryNamed(nov, "Viajes")).toMatchObject({
      planned: 30000,
      actual: 25000,
      isSavings: false,
    });
  });

  it("el camino agregado da los mismos totales que el detallado (getByPeriod)", async () => {
    for (const t of totals) {
      const detail: BudgetDetail = await getDetail(
        users.a.client,
        users.a.id,
        t.budget.year,
        t.budget.month,
      );
      const detailed = calculateBudget(budgetInputFromDetail(detail));
      const aggregated = summaryFromTotals(t);
      const label = `${t.budget.month}/${t.budget.year}`;

      expect(aggregated.income, label).toEqual(detailed.income);
      expect(aggregated.costs, label).toEqual(detailed.costs);
      expect(aggregated.balance, label).toEqual(detailed.balance);
      expect(aggregated.futureSelf, label).toEqual(detailed.futureSelf);
      expect(aggregated.spending, label).toEqual(detailed.spending);
      // Lo que ve el dashboard (sin categorías vacías) también coincide.
      expect(categoryComparison(aggregated), label).toEqual(categoryComparison(detailed));
      expect(donutSlices(aggregated), label).toEqual(donutSlices(detailed));
      // Cada categoría agregada coincide con su subtotal detallado.
      for (const c of aggregated.categories) {
        expect(
          detailed.categories.find((d) => d.id === c.id),
          `${label} ${c.name}`,
        ).toEqual(c);
      }
    }
  });

  it("rangos que cruzan el año, de un solo mes o sin meses", async () => {
    const reports = new SupabaseReportRepository(users.a.client, users.a.id);
    const crossing = await reports.totalsBetween(
      { year: 2026, month: 11 },
      { year: 2027, month: 1 },
    );
    expect(crossing.map((t) => t.budget.id)).toEqual([ids.nov, ids.dec, ids.jan2027]);
    expect(categoryNamed(crossing[2], "Comida")).toMatchObject({ planned: 200, actual: 200 });

    const single = await reports.totalsBetween(
      { year: 2026, month: 12 },
      { year: 2026, month: 12 },
    );
    expect(single.map((t) => t.budget.id)).toEqual([ids.dec]);

    expect(
      await reports.totalsBetween({ year: 2030, month: 1 }, { year: 2030, month: 12 }),
    ).toEqual([]);
  });

  it("rangos inválidos → RepositoryError('validation')", async () => {
    const reports = new SupabaseReportRepository(users.a.client, users.a.id);
    await expectRepoError(
      reports.totalsBetween({ year: 2026, month: 12 }, { year: 2026, month: 1 }),
      "validation",
    );
    await expectRepoError(
      reports.totalsBetween({ year: 1999, month: 1 }, { year: 2026, month: 12 }),
      "validation",
    );
    await expectRepoError(
      reports.totalsBetween({ year: 2026, month: 1 }, { year: 2026, month: 13 }),
      "validation",
    );
    await expectRepoError(
      reports.totalsBetween({ year: 2026, month: 0 }, { year: 2026, month: 12 }),
      "validation",
    );
    await expectRepoError(
      reports.totalsBetween({ year: 2026.5, month: 1 }, { year: 2026, month: 12 }),
      "validation",
    );
    // Más de 24 meses: se rechaza en vez de recortarse en silencio.
    await expectRepoError(
      reports.totalsBetween({ year: 2024, month: 12 }, { year: 2026, month: 12 }),
      "validation",
    );
    await expectRepoError(
      reports.totalsBetween({ year: 2000, month: 1 }, { year: 2100, month: 12 }),
      "validation",
    );
  });

  it("acepta exactamente 24 meses", async () => {
    const reports = new SupabaseReportRepository(users.a.client, users.a.id);
    const totals = await reports.totalsBetween({ year: 2025, month: 1 }, { year: 2026, month: 12 });
    expect(totals.every((t) => t.budget.year >= 2025)).toBe(true);
  });

  it("las RPCs rechazan más de 24 meses (22023)", async () => {
    const tooMany = Array.from({ length: 25 }, () => crypto.randomUUID());
    const categoryRes = await users.a.client.rpc("budget_category_totals", {
      p_budget_ids: tooMany,
    });
    expect(categoryRes.error?.code).toBe("22023");
    const incomeRes = await users.a.client.rpc("budget_income_totals", { p_budget_ids: tooMany });
    expect(incomeRes.error?.code).toBe("22023");
  });
});

describe("B no obtiene totales de A", () => {
  const aIds = () => [ids.nov, ids.dec, ids.jan2027];

  it("B con su repositorio y sin meses propios → []", async () => {
    const reports = new SupabaseReportRepository(users.b.client, users.b.id);
    expect(await reports.totalsBetween(YEAR_2026.from, YEAR_2026.to)).toEqual([]);
  });

  it("B llamando a las RPCs con los ids de A → []", async () => {
    const categoryRes = await users.b.client.rpc("budget_category_totals", {
      p_budget_ids: aIds(),
    });
    expect(categoryRes.error).toBeNull();
    expect(categoryRes.data).toEqual([]);
    const incomeRes = await users.b.client.rpc("budget_income_totals", { p_budget_ids: aIds() });
    expect(incomeRes.error).toBeNull();
    expect(incomeRes.data).toEqual([]);
  });

  it("B con el userId de A (bug simulado) → [] (RLS usa el JWT)", async () => {
    const spoofed = new SupabaseReportRepository(users.b.client, users.a.id);
    expect(await spoofed.totalsBetween(YEAR_2026.from, YEAR_2026.to)).toEqual([]);
    expect(
      await spoofed.totalsBetween({ year: 2026, month: 11 }, { year: 2027, month: 1 }),
    ).toEqual([]);
  });

  it("con un mes propio, B solo ve el suyo (también mezclando ids de A)", async () => {
    const bDec = await new SupabaseBudgetRepository(users.b.client, users.b.id).create({
      year: 2026,
      month: 12,
      sourceBudgetId: null,
    });
    await setItem(users.b.client, bDec, "Alimentos", "1.11", "2.22");

    const own = await new SupabaseReportRepository(users.b.client, users.b.id).totalsBetween(
      YEAR_2026.from,
      YEAR_2026.to,
    );
    expect(own.map((t) => t.budget.id)).toEqual([bDec]);
    expect(categoryNamed(own[0], "Comida")).toMatchObject({ planned: 111, actual: 222 });
    expect(own[0].plannedIncome).toBe(0);

    const mixed = await users.b.client.rpc("budget_category_totals", {
      p_budget_ids: [...aIds(), bDec],
    });
    expect(mixed.error).toBeNull();
    expect(new Set(mixed.data!.map((r) => r.budget_id))).toEqual(new Set([bDec]));
    const mixedIncome = await users.b.client.rpc("budget_income_totals", {
      p_budget_ids: [...aIds(), bDec],
    });
    expect(mixedIncome.error).toBeNull();
    expect(new Set(mixedIncome.data!.map((r) => r.budget_id))).toEqual(new Set([bDec]));

    // El repositorio con el userId de A sigue sin ver nada (ni de A ni de B).
    const spoofed = new SupabaseReportRepository(users.b.client, users.a.id);
    expect(await spoofed.totalsBetween(YEAR_2026.from, YEAR_2026.to)).toEqual([]);
  });

  it("los totales de A no cambiaron", async () => {
    const totals = await new SupabaseReportRepository(users.a.client, users.a.id).totalsBetween(
      YEAR_2026.from,
      YEAR_2026.to,
    );
    expect(totals.map((t) => t.budget.id)).toEqual([ids.nov, ids.dec]);
    expect(totals[1].plannedIncome).toBe(113965);
    expect(categoryNamed(totals[1], "Comida")).toMatchObject({ planned: 13000, actual: 10357 });
  });
});

describe("sin sesión AAL2 no hay totales", () => {
  it("anon no puede ejecutar las RPCs de totales (42501)", async () => {
    const anon = createClient<Database>(url, publishableKey, options);
    const categoryRes = await anon.rpc("budget_category_totals", { p_budget_ids: [ids.dec] });
    expect(categoryRes.data).toBeNull();
    expect(categoryRes.error?.code).toBe("42501");
    const incomeRes = await anon.rpc("budget_income_totals", { p_budget_ids: [ids.dec] });
    expect(incomeRes.data).toBeNull();
    expect(incomeRes.error?.code).toBe("42501");
  });

  it("A con sesión AAL1 (solo contraseña) no obtiene sus propios totales", async () => {
    const aal1 = createClient<Database>(url, publishableKey, options);
    const { error } = await aal1.auth.signInWithPassword({
      email: users.a.email,
      password: PASSWORD,
    });
    expect(error).toBeNull();

    const categoryRes = await aal1.rpc("budget_category_totals", {
      p_budget_ids: [ids.nov, ids.dec],
    });
    expect(categoryRes.error).toBeNull();
    expect(categoryRes.data).toEqual([]);
    const incomeRes = await aal1.rpc("budget_income_totals", { p_budget_ids: [ids.nov, ids.dec] });
    expect(incomeRes.error).toBeNull();
    expect(incomeRes.data).toEqual([]);

    const reports = new SupabaseReportRepository(aal1, users.a.id);
    expect(await reports.totalsBetween(YEAR_2026.from, YEAR_2026.to)).toEqual([]);
    await aal1.auth.signOut({ scope: "local" });
  });
});
