/**
 * Pruebas de la importación/exportación de Excel (Fase 7) contra el PostgREST
 * real de Supabase local, con dos usuarios con sesión AAL2:
 *  - A importa meses con SupabaseBudgetRepository.importMonth (RPC atómica) y
 *    los vuelve a leer con getByPeriod / getDetails (lo que usa la exportación).
 *  - B no puede leer los meses de A ni importar en sus categorías.
 *  - Reglas de negocio: conflicto, mes cerrado, límite de categorías.
 *  - getDetails pagina (> 500 partidas) e incluye las categorías archivadas
 *    solo en los meses que todavía tienen partidas en ellas.
 *
 * Ejecutar con:  npm run test:integration   (requiere `npm run db:start`)
 * Se niega a correr contra algo que no sea Supabase local.
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/db/database.types";
import type { BudgetDetail, Cents } from "@/lib/domain/types";
import { RepositoryError, type RepositoryErrorCode } from "@/lib/repositories/errors";
import {
  SupabaseBudgetRepository,
  SupabaseCategoryRepository,
} from "@/lib/repositories/supabase/budget-repository";
import type { ImportMonthInput } from "@/lib/repositories/types";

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
    categories: new SupabaseCategoryRepository(client, userId),
  };
}
type Repos = ReturnType<typeof repositories>;

const users = {
  a: { email: `import.a.${suffix}@test.local`, id: "", client: null as unknown as Db },
  b: { email: `import.b.${suffix}@test.local`, id: "", client: null as unknown as Db },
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

function month(
  year: number,
  monthNumber: number,
  categories: ImportMonthInput["categories"] = [],
  extra: Partial<ImportMonthInput> = {},
): ImportMonthInput {
  return {
    year,
    month: monthNumber,
    replace: false,
    income: { planned: [], actual: [] },
    categories,
    ...extra,
  };
}

/** Partidas de una categoría en un mes, en su orden. */
function itemsOf(detail: BudgetDetail, categoryId: string) {
  return detail.items
    .filter((i) => i.categoryId === categoryId)
    .sort((x, y) => x.sortOrder - y.sortOrder)
    .map((i) => ({ name: i.name, planned: i.planned, actual: i.actual }));
}

function incomeOf(detail: BudgetDetail, kind: "planned" | "actual") {
  return detail.incomeItems
    .filter((i) => i.kind === kind)
    .sort((x, y) => x.sortOrder - y.sortOrder)
    .map((i) => ({ name: i.name, amount: i.amount }));
}

let comidaId = "";

beforeAll(async () => {
  Object.assign(users.a, await createSignedInUser(users.a.email));
  Object.assign(users.b, await createSignedInUser(users.b.email));
  a = repositories(users.a.client, users.a.id);
  b = repositories(users.b.client, users.b.id);
  const comida = (await a.categories.list()).find((c) => c.name === "Comida");
  if (!comida) throw new Error("A no tiene la categoría por defecto Comida");
  comidaId = comida.id;
});

afterAll(async () => {
  for (const user of Object.values(users)) {
    if (user.id) await admin.auth.admin.deleteUser(user.id);
  }
});

// Estado compartido entre pruebas (corren en orden dentro del archivo).
let janId = "";
let febId = "";
let marId = "";

describe("importMonth + getByPeriod", () => {
  it("A importa un mes y lo lee igual (centavos exactos y orden)", async () => {
    const plannedIncome = [
      { name: "Ingreso 1", amount: 105965 },
      { name: "Ingresos adicionales", amount: 8000 },
    ];
    const actualIncome = [
      { name: "Ingreso 1", amount: null },
      { name: "Bono", amount: -1 },
    ];
    const comidaItems: { name: string; planned: Cents | null; actual: Cents | null }[] = [
      { name: "Alimentos", planned: 5000, actual: 6357 },
      { name: "Restaurantes o salidas", planned: 8000, actual: 4000 },
      { name: "Otros", planned: null, actual: 1 },
    ];
    const viajesItems = [
      { name: "Pasajes", planned: 999999999999, actual: null },
      { name: "Hotel", planned: -150, actual: 12345 },
    ];
    janId = await a.budgets.importMonth(
      month(
        2026,
        1,
        [
          { categoryId: comidaId, name: "Comida", items: comidaItems },
          { categoryId: null, name: "Viajes", items: viajesItems },
        ],
        { income: { planned: plannedIncome, actual: actualIncome } },
      ),
    );
    expect(janId).toMatch(/^[0-9a-f-]{36}$/);

    const detail = await a.budgets.getByPeriod(2026, 1);
    expect(detail).not.toBeNull();
    if (!detail) return;
    expect(detail.budget).toMatchObject({ id: janId, year: 2026, month: 1, status: "open" });
    expect(incomeOf(detail, "planned")).toEqual(plannedIncome);
    expect(incomeOf(detail, "actual")).toEqual(actualIncome);
    expect(itemsOf(detail, comidaId)).toEqual(comidaItems);

    const viajes = detail.categories.find((c) => c.name === "Viajes");
    expect(viajes).toBeDefined();
    expect(viajes!.deletedAt).toBeNull();
    // Nueva categoría al final de la lista.
    expect(Math.max(...detail.categories.map((c) => c.sortOrder))).toBe(viajes!.sortOrder);
    expect(itemsOf(detail, viajes!.id)).toEqual(viajesItems);
  });

  it("sin id, reutiliza la categoría con el mismo nombre (sin distinguir mayúsculas)", async () => {
    const before = await a.categories.list();
    febId = await a.budgets.importMonth(
      month(2026, 2, [
        { categoryId: null, name: "VIAJES", items: [{ name: "Tren", planned: 100, actual: 100 }] },
      ]),
    );
    const after = await a.categories.list();
    expect(after).toHaveLength(before.length);
    const detail = await a.budgets.getByPeriod(2026, 2);
    const viajes = after.find((c) => c.name === "Viajes")!;
    expect(itemsOf(detail!, viajes.id)).toEqual([{ name: "Tren", planned: 100, actual: 100 }]);
  });

  it("replace=false sobre un mes existente → conflict", async () => {
    await expectRepoError(a.budgets.importMonth(month(2026, 1)), "conflict");
  });

  it("replace=true reemplaza el contenido del mes (mismo id)", async () => {
    marId = await a.budgets.importMonth(
      month(2026, 3, [
        { categoryId: comidaId, name: "Comida", items: [{ name: "Pan", planned: 1, actual: 2 }] },
      ]),
    );
    const again = await a.budgets.importMonth(
      month(
        2026,
        3,
        [
          {
            categoryId: comidaId,
            name: "Comida",
            items: [{ name: "Leche", planned: 3, actual: 4 }],
          },
        ],
        { replace: true, income: { planned: [{ name: "Sueldo", amount: 200000 }], actual: [] } },
      ),
    );
    expect(again).toBe(marId);
    const detail = await a.budgets.getByPeriod(2026, 3);
    expect(itemsOf(detail!, comidaId)).toEqual([{ name: "Leche", planned: 3, actual: 4 }]);
    expect(incomeOf(detail!, "planned")).toEqual([{ name: "Sueldo", amount: 200000 }]);
  });

  it("replace sobre un mes cerrado → budget_closed (y no cambia nada)", async () => {
    await a.budgets.setStatus(febId, "closed");
    await expectRepoError(
      a.budgets.importMonth(month(2026, 2, [], { replace: true })),
      "budget_closed",
    );
    const detail = await a.budgets.getByPeriod(2026, 2);
    expect(detail!.items).toHaveLength(1);
  });

  it("importar más categorías de las permitidas (50) → limit_reached, sin dejar nada", async () => {
    const live = (await a.categories.list()).length;
    const categories = Array.from({ length: 50 - live + 1 }, (_, i) => ({
      categoryId: null,
      name: `Nueva ${i + 1}`,
      items: [],
    }));
    await expectRepoError(a.budgets.importMonth(month(2026, 5, categories)), "limit_reached");
    expect(await a.categories.list()).toHaveLength(live);
    expect(await a.budgets.getByPeriod(2026, 5)).toBeNull();
  });
});

describe("aislamiento entre usuarios", () => {
  it("B con getDetails de los ids de A obtiene []", async () => {
    expect(await b.budgets.getDetails([janId, febId, marId])).toEqual([]);
  });

  it("B importMonth con una categoría de A → not_found (y no crea su mes)", async () => {
    await expectRepoError(
      b.budgets.importMonth(
        month(2026, 1, [
          {
            categoryId: comidaId,
            name: "Comida",
            items: [{ name: "Intruso", planned: 1, actual: 1 }],
          },
        ]),
      ),
      "not_found",
    );
    expect(await b.budgets.getByPeriod(2026, 1)).toBeNull();
    const detail = await a.budgets.getByPeriod(2026, 1);
    expect(detail!.items.some((i) => i.name === "Intruso")).toBe(false);
  });

  it("B con una sesión de A (userId de A) tampoco lee nada: RLS", async () => {
    const forged = new SupabaseBudgetRepository(users.b.client, users.a.id);
    expect(await forged.getDetails([janId])).toEqual([]);
  });
});

describe("getDetails", () => {
  it("devuelve los meses de A en el orden pedido e ignora ids desconocidos o borrados", async () => {
    const aprId = await a.budgets.importMonth(month(2026, 4));
    await a.budgets.softDelete(aprId);

    const details = await a.budgets.getDetails([marId, randomUUID(), janId, aprId, marId]);
    expect(details.map((d) => d.budget.id)).toEqual([marId, janId]);
    expect(await a.budgets.getDetails([aprId, randomUUID()])).toEqual([]);
    expect(await a.budgets.getDetails([])).toEqual([]);

    // Mismo contenido que getByPeriod.
    const jan = details[1];
    const byPeriod = (await a.budgets.getByPeriod(2026, 1))!;
    expect(incomeOf(jan, "planned")).toEqual(incomeOf(byPeriod, "planned"));
    expect(incomeOf(jan, "actual")).toEqual(incomeOf(byPeriod, "actual"));
    expect(itemsOf(jan, comidaId)).toEqual(itemsOf(byPeriod, comidaId));
    expect(jan.items).toHaveLength(byPeriod.items.length);
  });

  it("incluye una categoría archivada solo en los meses que todavía tienen partidas en ella", async () => {
    const item = [{ name: "Temporal", planned: 500, actual: 600 }];
    const junId = await a.budgets.importMonth(
      month(2026, 6, [{ categoryId: null, name: "Temporal", items: item }]),
    );
    const julId = await a.budgets.importMonth(
      month(2026, 7, [{ categoryId: null, name: "Temporal", items: item }]),
    );
    const temporal = (await a.categories.list()).find((c) => c.name === "Temporal")!;
    // Junio cerrado conserva sus partidas; julio (abierto) las pierde al borrar la categoría.
    await a.budgets.setStatus(junId, "closed");
    await a.categories.softDelete(temporal.id);

    const [jun, jul, jan] = await a.budgets.getDetails([junId, julId, janId]);
    const archived = jun.categories.find((c) => c.id === temporal.id);
    expect(archived).toBeDefined();
    expect(archived!.deletedAt).not.toBeNull();
    expect(itemsOf(jun, temporal.id)).toEqual(item);

    expect(jul.categories.some((c) => c.id === temporal.id)).toBe(false);
    expect(jul.items).toEqual([]);
    expect(jan.categories.some((c) => c.id === temporal.id)).toBe(false);
    // Las vivas aparecen en todos los meses.
    expect(jul.categories.some((c) => c.id === comidaId)).toBe(true);
  });

  it("pagina: 3 meses × 200 partidas (> 500) devuelve todas", async () => {
    const live = await a.categories.list();
    const targets = live.slice(0, 4);
    const ids: string[] = [];
    for (const m of [8, 9, 10]) {
      ids.push(
        await a.budgets.importMonth(
          month(
            2026,
            m,
            targets.map((category, c) => ({
              categoryId: category.id,
              name: category.name,
              items: Array.from({ length: 50 }, (_, i) => ({
                name: `M${m} C${c} P${String(i).padStart(2, "0")}`,
                planned: m * 1000 + c * 100 + i,
                actual: null,
              })),
            })),
          ),
        ),
      );
    }

    const details = await a.budgets.getDetails(ids);
    expect(details.map((d) => d.budget.month)).toEqual([8, 9, 10]);
    for (const detail of details) {
      const m = detail.budget.month;
      expect(detail.items).toHaveLength(200);
      expect(new Set(detail.items.map((i) => i.id)).size).toBe(200);
      targets.forEach((category, c) => {
        expect(itemsOf(detail, category.id)).toEqual(
          Array.from({ length: 50 }, (_, i) => ({
            name: `M${m} C${c} P${String(i).padStart(2, "0")}`,
            planned: m * 1000 + c * 100 + i,
            actual: null,
          })),
        );
      });
    }
  });
});
