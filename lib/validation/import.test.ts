import { describe, expect, it } from "vitest";

import { MAX_AMOUNT_CENTS } from "@/lib/budget/money";
import { DATA_LIMITS } from "@/lib/excel/layout";
import { importMonthSchema } from "@/lib/validation/import";

const ch = (...codes: number[]) => String.fromCharCode(...codes);

/** Límite del cliente (components/data/import-wizard.tsx); el servidor acepta 256 KB. */
const CLIENT_MAX_PAYLOAD_BYTES = 240 * 1024;

type Payload = {
  year: unknown;
  month: unknown;
  replace: unknown;
  income: { planned: unknown[]; actual: unknown[] } & Record<string, unknown>;
  categories: Record<string, unknown>[];
} & Record<string, unknown>;

function valid(): Payload {
  return {
    year: 2025,
    month: 12,
    replace: false,
    income: {
      planned: [
        { name: "Ingreso 1", amount: 105965 },
        { name: "Ingresos adicionales", amount: 8000 },
      ],
      actual: [{ name: "Ingreso 1", amount: null }],
    },
    categories: [
      {
        name: "Comida",
        items: [
          { name: "Alimentos", planned: 5000, actual: 6357 },
          { name: "Restaurantes o salidas", planned: 8000, actual: -4000 },
        ],
      },
      { name: "Viajes", items: [] },
    ],
  };
}

const parse = (value: unknown) => importMonthSchema.safeParse(value);

function itemsOf(count: number) {
  return Array.from({ length: count }, (_, i) => ({ name: `P${i}`, planned: 1, actual: null }));
}

describe("importMonthSchema", () => {
  it("acepta un mes válido y lo devuelve igual", () => {
    const result = parse(valid());
    expect(result.success).toBe(true);
    expect(result.data).toEqual(valid());
  });

  it("normaliza los nombres como el editor (espacios y NFC)", () => {
    const payload = valid();
    payload.categories[0].name = `  Cafe${ch(0x0301)}   y   te  `;
    const result = parse(payload);
    expect(result.success && result.data.categories[0].name).toBe(`Caf${ch(0xe9)} y te`);
  });

  it("acepta los límites exactos", () => {
    const payload = valid();
    payload.income.planned = Array.from({ length: 30 }, (_, i) => ({ name: `L${i}`, amount: i }));
    payload.income.actual = Array.from({ length: 30 }, (_, i) => ({ name: `L${i}`, amount: i }));
    payload.categories = Array.from({ length: 50 }, (_, i) => ({
      name: `Categoría ${i}`,
      items: itemsOf(i < 30 ? 10 : 0),
    }));
    payload.categories[0].items = [
      { name: "Máximo", planned: MAX_AMOUNT_CENTS, actual: -MAX_AMOUNT_CENTS },
    ];
    payload.categories[1].items = itemsOf(DATA_LIMITS.itemsPerMonth - 1 - 28 * 10);
    expect(parse(payload).success).toBe(true);
  });

  describe("rechaza campos extra", () => {
    it.each<[string, (p: Payload) => void]>([
      ["user_id arriba", (p) => (p.user_id = "00000000-0000-0000-0000-000000000000")],
      ["id de categoría", (p) => (p.categories[0].id = "00000000-0000-0000-0000-000000000000")],
      ["categoryId", (p) => (p.categories[0].categoryId = "00000000-0000-0000-0000-000000000000")],
      ["user_id en categoría", (p) => (p.categories[0].user_id = "x")],
      [
        "id en partida",
        (p) =>
          ((p.categories[0].items as object[])[0] = { name: "a", planned: 1, actual: 1, id: "x" }),
      ],
      ["campo en ingresos", (p) => (p.income.other = [])],
      ["campo en línea", (p) => (p.income.planned[0] = { name: "a", amount: 1, kind: "planned" })],
      ["budget_id", (p) => (p.budget_id = "x")],
      [
        "__proto__ propio",
        (p) => Object.defineProperty(p, "__proto__", { value: { x: 1 }, enumerable: true }),
      ],
    ])("%s", (_, mutate) => {
      const payload = valid();
      mutate(payload);
      expect(parse(payload).success).toBe(false);
    });
  });

  describe("montos", () => {
    const withPlanned = (planned: unknown) => {
      const payload = valid();
      (payload.categories[0].items as Record<string, unknown>[])[0].planned = planned;
      return payload;
    };

    it.each([
      1.5,
      0.1,
      MAX_AMOUNT_CENTS + 1,
      -MAX_AMOUNT_CENTS - 1,
      Number.MAX_SAFE_INTEGER,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "100",
      "1,139.65",
      true,
      {},
      [],
    ])("rechaza %j", (amount) => {
      expect(parse(withPlanned(amount)).success).toBe(false);
    });

    it("rechaza un monto de ingreso fuera de rango o no entero", () => {
      const payload = valid();
      payload.income.planned[0] = { name: "a", amount: 1e15 };
      expect(parse(payload).success).toBe(false);
      payload.income.planned[0] = { name: "a", amount: 12.5 };
      expect(parse(payload).success).toBe(false);
    });

    it("exige que los montos estén presentes (null, no ausentes)", () => {
      const payload = valid();
      (payload.categories[0].items as object[])[0] = { name: "a", planned: 1 };
      expect(parse(payload).success).toBe(false);
    });

    it("acepta null, 0, negativos y el máximo", () => {
      for (const amount of [null, 0, -1, MAX_AMOUNT_CENTS, -MAX_AMOUNT_CENTS]) {
        expect(parse(withPlanned(amount)).success, String(amount)).toBe(true);
      }
    });
  });

  describe("límites", () => {
    it("más de 30 líneas de ingreso (por tipo)", () => {
      const payload = valid();
      payload.income.actual = Array.from({ length: 31 }, (_, i) => ({ name: `L${i}`, amount: 1 }));
      expect(parse(payload).success).toBe(false);
    });

    it("más de 50 categorías", () => {
      const payload = valid();
      payload.categories = Array.from({ length: 51 }, (_, i) => ({ name: `C${i}`, items: [] }));
      expect(parse(payload).success).toBe(false);
    });

    it("más de 300 partidas en una categoría", () => {
      const payload = valid();
      payload.categories[0].items = itemsOf(301);
      expect(parse(payload).success).toBe(false);
    });

    it("más de 300 partidas en total entre categorías", () => {
      const payload = valid();
      payload.categories = [
        { name: "A", items: itemsOf(150) },
        { name: "B", items: itemsOf(150) },
        { name: "C", items: itemsOf(1) },
      ];
      const result = parse(payload);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((i) => i.message)).toContain(
        "Un mes no puede tener más de 300 partidas.",
      );
    });
  });

  it("rechaza categorías repetidas que solo difieren en mayúsculas, tildes o espacios", () => {
    for (const [a, b] of [
      ["Comida", "COMIDA"],
      ["Alimentación", "alimentacion"],
      ["Salud", "  salud "],
      ["Cafe" + ch(0x0301), "Caf" + ch(0xe9)],
    ]) {
      const payload = valid();
      payload.categories = [
        { name: a, items: [] },
        { name: b, items: [] },
      ];
      const result = parse(payload);
      expect(result.success, `${a} / ${b}`).toBe(false);
      expect(result.error?.issues.map((i) => i.message)).toContain(
        "Hay categorías repetidas en el mes.",
      );
    }
  });

  describe("nombres", () => {
    it.each([
      ["NUL", ch(0x00)],
      ["ESC", ch(0x1b)],
      ["US", ch(0x1f)],
      ["DEL", ch(0x7f)],
      ["C1 (0x85)", ch(0x85)],
      ["C1 (0x9b)", ch(0x9b)],
      ["RLO (0x202e)", ch(0x202e)],
      ["LRI (0x2066)", ch(0x2066)],
      ["ZWSP (0x200b)", ch(0x200b)],
      ["ZWJ (0x200d)", ch(0x200d)],
      ["WJ (0x2060)", ch(0x2060)],
    ])("rechaza un nombre con %s", (_, bad) => {
      for (const where of ["category", "item", "income"] as const) {
        const payload = valid();
        const name = `Ali${bad}mentos`;
        if (where === "category") payload.categories[0].name = name;
        if (where === "item") (payload.categories[0].items as { name: string }[])[0].name = name;
        if (where === "income") payload.income.planned[0] = { name, amount: 1 };
        expect(parse(payload).success, where).toBe(false);
      }
    });

    it.each([
      ["LF", ch(0x0a)],
      ["TAB", ch(0x09)],
      ["CR", ch(0x0d)],
      ["LSEP (0x2028)", ch(0x2028)],
      ["PSEP (0x2029)", ch(0x2029)],
      ["BOM (0xfeff)", ch(0xfeff)],
    ])("los espacios de control (%s) se convierten en un espacio normal", (_, space) => {
      const payload = valid();
      payload.categories[0].name = `Comida${space}rica`;
      const result = parse(payload);
      expect(result.success && result.data.categories[0].name).toBe("Comida rica");
    });

    it.each([[""], ["   "], ["x".repeat(81)], ["x".repeat(201)], [123], [null]])(
      "rechaza el nombre %j",
      (name) => {
        const payload = valid();
        payload.categories[0].name = name;
        expect(parse(payload).success).toBe(false);
      },
    );

    it("acepta 80 caracteres (también emojis que suman 80 unidades UTF-16)", () => {
      const payload = valid();
      payload.categories[0].name = "x".repeat(80);
      payload.categories[1].name = String.fromCodePoint(0x1f600).repeat(40);
      expect(parse(payload).success).toBe(true);
    });
  });

  describe("periodo y tipos", () => {
    it.each([
      [{ year: 1999 }],
      [{ year: 2101 }],
      [{ year: 2025.5 }],
      [{ month: 0 }],
      [{ month: 13 }],
      [{ month: 1.5 }],
      [{ month: "diciembre" }],
      // Sin coerción: el periodo debe llegar como número.
      [{ year: "2025" }],
      [{ year: [2025] }],
      [{ year: true }],
      [{ month: "12" }],
      [{ month: " 12 " }],
      [{ replace: "true" }],
      [{ replace: 1 }],
      [{ replace: undefined }],
      [{ categories: {} }],
      [{ income: [] }],
      [{ income: { planned: [] } }],
    ])("rechaza %j", (patch) => {
      expect(parse({ ...valid(), ...patch }).success).toBe(false);
    });

    it("acepta los años límite 2000 y 2100", () => {
      expect(parse({ ...valid(), year: 2000, month: 1 }).success).toBe(true);
      expect(parse({ ...valid(), year: 2100, month: 12 }).success).toBe(true);
    });

    it("rechaza entradas que no son objetos", () => {
      for (const value of [null, undefined, "x", 1, [], true]) {
        expect(parse(value).success).toBe(false);
      }
    });
  });

  describe("tamaño máximo de la petición", () => {
    function worstCase(name: string) {
      const amount = -MAX_AMOUNT_CENTS;
      const line = () => ({ name, amount });
      const perCategory = DATA_LIMITS.itemsPerMonth / DATA_LIMITS.categories; // 6
      return {
        year: 2025,
        month: 12,
        replace: true,
        income: {
          planned: Array.from({ length: DATA_LIMITS.incomeLinesPerKind }, line),
          actual: Array.from({ length: DATA_LIMITS.incomeLinesPerKind }, line),
        },
        categories: Array.from({ length: DATA_LIMITS.categories }, (_, i) => ({
          // Nombres distintos para no chocar con la regla de repetidos.
          name: name.slice(0, -2) + String(i).padStart(2, "0"),
          items: Array.from({ length: perCategory }, () => ({
            name,
            planned: amount,
            actual: amount,
          })),
        })),
      };
    }

    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

    it("un mes al límite con nombres de 80 caracteres de 3 bytes cabe bajo 240 KB", () => {
      const payload = worstCase("€".repeat(80));
      const result = parse(payload);
      expect(result.success).toBe(true);
      if (!result.success) return;
      const items = result.data.categories.reduce((s, c) => s + c.items.length, 0);
      expect(items).toBe(300);
      expect(result.data.categories).toHaveLength(50);
      expect(result.data.income.planned.length + result.data.income.actual.length).toBe(60);
      expect(bytes(payload)).toBeLessThan(CLIENT_MAX_PAYLOAD_BYTES);
    });

    it("también con caracteres que JSON escapa (comillas y barras: 2 bytes cada uno)", () => {
      const payload = worstCase('"\\'.repeat(40));
      expect(parse(payload).success).toBe(true);
      expect(bytes(payload)).toBeLessThan(CLIENT_MAX_PAYLOAD_BYTES);
    });

    it("y en el peor caso de JSON: sustitutos sueltos (6 bytes cada uno, \\udXXX)", () => {
      // El esquema rechaza UTF-16 mal formado; aun así, el mes cabría en el límite.
      const payload = worstCase(ch(0xd800).repeat(80));
      expect(parse(payload).success).toBe(false);
      expect(bytes(payload)).toBeLessThan(CLIENT_MAX_PAYLOAD_BYTES);
    });
  });
});
