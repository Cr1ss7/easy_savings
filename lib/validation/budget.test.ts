import { describe, expect, it } from "vitest";

import {
  addBudgetItemSchema,
  addCategorySchema,
  addIncomeItemSchema,
  amountSchema,
  budgetRefSchema,
  createBudgetSchema,
  deleteBudgetSchema,
  firstIssue,
  itemRefSchema,
  nameSchema,
  notesSchema,
  periodSchema,
  renameCategorySchema,
  reorderBudgetItemsSchema,
  reorderCategoriesSchema,
  reorderIncomeItemsSchema,
  setStatusSchema,
  updateBudgetItemSchema,
  updateIncomeItemSchema,
  updateNotesSchema,
} from "./budget";

const ID_1 = "3f2b6f4e-8c1a-4d2b-9e3f-1a2b3c4d5e6f";
const ID_2 = "7d1e2c3b-4a5f-4e6d-8c7b-9a0b1c2d3e4f";
const ID_3 = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

/** Caracteres de control / separadores que nunca deben llegar a la BD. */
function hasForbiddenChars(value: string): boolean {
  return [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });
}

describe("nameSchema", () => {
  it("recorta y colapsa espacios", () => {
    expect(nameSchema.parse("  Pago   del  vehículo  ")).toBe("Pago del vehículo");
  });

  it("normaliza Unicode (NFC)", () => {
    expect(nameSchema.parse("Café")).toBe("Café");
  });

  it.each(["", "   "])("rechaza un nombre vacío: %j", (value) => {
    expect(nameSchema.safeParse(value).success).toBe(false);
  });

  it("acepta 80 caracteres y rechaza 81 (igual que el CHECK de la BD)", () => {
    expect(nameSchema.safeParse("a".repeat(80)).success).toBe(true);
    expect(nameSchema.safeParse("a".repeat(81)).success).toBe(false);
    expect(nameSchema.safeParse("a".repeat(500)).success).toBe(false);
  });

  it.each([0x200b, 0x200d, 0x200e, 0x202a, 0x202e, 0x2060, 0x2066, 0x2069])(
    "rechaza caracteres invisibles o bidireccionales (Trojan Source): U+%s",
    (code) => {
      const result = nameSchema.safeParse(`Ahorro${String.fromCharCode(code)}s`);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(firstIssue(result.error)).toBe("El nombre tiene caracteres no permitidos.");
      }
    },
  );

  it.each(["a\u0000b", "a\u0007b", "a\u001bb", "a\u007fb", "a\u0085b", "a\u009fb", "\u0000"])(
    "rechaza caracteres de control que no son espacios: %j",
    (value) => {
      const result = nameSchema.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(firstIssue(result.error)).toBe("El nombre tiene caracteres no permitidos.");
      }
    },
  );

  it.each([
    ["Comida\nrápida", "Comida rápida"],
    ["Comida\r\nrápida", "Comida rápida"],
    ["Comida\trápida", "Comida rápida"],
    [`Comida${LS}rápida`, "Comida rápida"],
    [" \n Comida \t ", "Comida"],
  ])(
    "los espacios en blanco (saltos de línea, tabuladores) se colapsan a un espacio: %j",
    (value, expected) => {
      const parsed = nameSchema.parse(value);
      expect(parsed).toBe(expected);
      // Nunca llega un carácter de control a la BD.
      expect(hasForbiddenChars(parsed)).toBe(false);
    },
  );

  it.each(["\n", "\t\r\n", ` ${LS} ${PS} `])(
    "un nombre de solo espacios en blanco se rechaza como vacío: %j",
    (value) => {
      const result = nameSchema.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success) expect(firstIssue(result.error)).toBe("Escribe un nombre.");
    },
  );

  it("rechaza tipos que no son texto", () => {
    expect(nameSchema.safeParse(123).success).toBe(false);
    expect(nameSchema.safeParse(null).success).toBe(false);
  });
});

describe("amountSchema (texto → centavos exactos)", () => {
  it.each([
    ["$1,139.65", 113965],
    ["1139.65", 113965],
    ["80", 8000],
    ["-13.57", -1357],
    [" 63.57 ", 6357],
  ])("%j → %i centavos", (input, cents) => {
    expect(amountSchema.parse(input)).toBe(cents);
  });

  it("campo vacío → null (en blanco)", () => {
    expect(amountSchema.parse("")).toBeNull();
  });

  it.each(["1.234", "abc", "1,23", "12,50", "1e3", "$$5", "9".repeat(25)])(
    "rechaza %j",
    (input) => {
      expect(amountSchema.safeParse(input).success).toBe(false);
    },
  );

  it("rechaza montos que no caben en NUMERIC(12,2)", () => {
    expect(amountSchema.safeParse("10000000000").success).toBe(false);
  });

  it("rechaza números (los montos llegan como texto)", () => {
    expect(amountSchema.safeParse(12.5).success).toBe(false);
  });
});

describe("periodos, notas y estado", () => {
  it("periodSchema convierte y valida límites", () => {
    expect(periodSchema.parse({ year: "2026", month: "12" })).toEqual({ year: 2026, month: 12 });
    expect(periodSchema.safeParse({ year: 1999, month: 1 }).success).toBe(false);
    expect(periodSchema.safeParse({ year: 2101, month: 1 }).success).toBe(false);
    expect(periodSchema.safeParse({ year: 2026, month: 13 }).success).toBe(false);
    expect(periodSchema.safeParse({ year: 2026, month: 0 }).success).toBe(false);
    expect(periodSchema.safeParse({ year: 2026.5, month: 1 }).success).toBe(false);
  });

  it("createBudgetSchema solo acepta origen 'previous' o 'template'", () => {
    expect(
      createBudgetSchema.safeParse({ year: 2026, month: 12, source: "template" }).success,
    ).toBe(true);
    expect(createBudgetSchema.safeParse({ year: 2026, month: 12, source: ID_1 }).success).toBe(
      false,
    );
  });

  it("notesSchema normaliza saltos de línea y vacío → null", () => {
    expect(notesSchema.parse("  a\r\nb  ")).toBe("a\nb");
    expect(notesSchema.parse("   ")).toBeNull();
    expect(notesSchema.safeParse("x".repeat(2001)).success).toBe(false);
    expect(updateNotesSchema.safeParse({ budgetId: ID_1, notes: "ok" }).success).toBe(true);
  });

  it("setStatusSchema solo acepta open/closed", () => {
    expect(setStatusSchema.safeParse({ budgetId: ID_1, status: "closed" }).success).toBe(true);
    expect(setStatusSchema.safeParse({ budgetId: ID_1, status: "deleted" }).success).toBe(false);
  });
});

describe("identificadores", () => {
  it.each(["1", "not-a-uuid", "", "00000000-0000-0000-0000-00000000000g", `${ID_1}x`])(
    "rechaza ids que no son UUID: %j",
    (id) => {
      expect(itemRefSchema.safeParse({ id }).success).toBe(false);
      expect(budgetRefSchema.safeParse({ budgetId: id }).success).toBe(false);
    },
  );
});

describe("updateBudgetItemSchema / updateIncomeItemSchema (unión discriminada)", () => {
  it("convierte el monto a centavos según el campo", () => {
    expect(updateBudgetItemSchema.parse({ id: ID_1, field: "planned", value: "50" })).toEqual({
      id: ID_1,
      field: "planned",
      value: 5000,
    });
    expect(updateBudgetItemSchema.parse({ id: ID_1, field: "actual", value: "63.57" })).toEqual({
      id: ID_1,
      field: "actual",
      value: 6357,
    });
    expect(updateIncomeItemSchema.parse({ id: ID_1, field: "amount", value: "" })).toEqual({
      id: ID_1,
      field: "amount",
      value: null,
    });
  });

  it.each(["user_id", "budget_id", "category_id", "sort_order", "deleted_at", "amount"])(
    "rechaza un campo no editable: %s",
    (field) => {
      expect(updateBudgetItemSchema.safeParse({ id: ID_1, field, value: "1" }).success).toBe(false);
    },
  );

  it("rechaza campos no editables en ingresos", () => {
    expect(
      updateIncomeItemSchema.safeParse({ id: ID_1, field: "kind", value: "actual" }).success,
    ).toBe(false);
  });

  it("rechaza ids que no son UUID", () => {
    expect(updateBudgetItemSchema.safeParse({ id: "1", field: "name", value: "X" }).success).toBe(
      false,
    );
    expect(updateIncomeItemSchema.safeParse({ id: "1", field: "name", value: "X" }).success).toBe(
      false,
    );
  });

  it("valida el valor según el campo", () => {
    expect(updateBudgetItemSchema.safeParse({ id: ID_1, field: "name", value: "" }).success).toBe(
      false,
    );
    expect(
      updateBudgetItemSchema.safeParse({ id: ID_1, field: "planned", value: "abc" }).success,
    ).toBe(false);
  });
});

describe("reordenar", () => {
  it("acepta una lista sin repetidos", () => {
    expect(reorderCategoriesSchema.safeParse({ ids: [ID_1, ID_2, ID_3] }).success).toBe(true);
  });

  it("rechaza listas con repetidos", () => {
    expect(reorderCategoriesSchema.safeParse({ ids: [ID_1, ID_2, ID_1] }).success).toBe(false);
    expect(
      reorderBudgetItemsSchema.safeParse({ budgetId: ID_1, categoryId: ID_2, ids: [ID_3, ID_3] })
        .success,
    ).toBe(false);
    expect(
      reorderIncomeItemsSchema.safeParse({ budgetId: ID_1, kind: "planned", ids: [ID_2, ID_2] })
        .success,
    ).toBe(false);
  });

  it("rechaza listas vacías", () => {
    expect(reorderCategoriesSchema.safeParse({ ids: [] }).success).toBe(false);
  });

  it("rechaza listas demasiado largas (mismos topes que la BD)", () => {
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `${ID_1.slice(0, 24)}${String(i).padStart(12, "0")}`);
    expect(reorderCategoriesSchema.safeParse({ ids: ids(50) }).success).toBe(true);
    expect(reorderCategoriesSchema.safeParse({ ids: ids(51) }).success).toBe(false);
    expect(
      reorderIncomeItemsSchema.safeParse({ budgetId: ID_1, kind: "actual", ids: ids(31) }).success,
    ).toBe(false);
    expect(
      reorderBudgetItemsSchema.safeParse({ budgetId: ID_1, categoryId: ID_2, ids: ids(301) })
        .success,
    ).toBe(false);
  });

  it("rechaza ids que no son UUID dentro de la lista", () => {
    expect(reorderCategoriesSchema.safeParse({ ids: [ID_1, "x"] }).success).toBe(false);
  });

  it("rechaza un tipo de ingreso desconocido", () => {
    expect(
      reorderIncomeItemsSchema.safeParse({ budgetId: ID_1, kind: "other", ids: [ID_2] }).success,
    ).toBe(false);
  });
});

describe("deleteBudgetSchema (confirmación explícita)", () => {
  it("exige escribir exactamente ELIMINAR", () => {
    expect(deleteBudgetSchema.safeParse({ budgetId: ID_1, confirm: "ELIMINAR" }).success).toBe(
      true,
    );
    for (const confirm of ["eliminar", "ELIMINAR ", "", "SI", undefined, true]) {
      expect(deleteBudgetSchema.safeParse({ budgetId: ID_1, confirm }).success).toBe(false);
    }
  });

  it("muestra un mensaje legible", () => {
    const result = deleteBudgetSchema.safeParse({ budgetId: ID_1, confirm: "no" });
    expect(result.success).toBe(false);
    if (!result.success) expect(firstIssue(result.error)).toBe("Escribe ELIMINAR para confirmar.");
  });
});

describe("ningún esquema acepta ni conserva user_id (siempre sale de la sesión)", () => {
  const intruder = { user_id: ID_3, userId: ID_3 };

  it.each([
    ["addBudgetItemSchema", addBudgetItemSchema, { budgetId: ID_1, categoryId: ID_2, name: "X" }],
    ["addIncomeItemSchema", addIncomeItemSchema, { budgetId: ID_1, kind: "planned", name: "X" }],
    ["addCategorySchema", addCategorySchema, { name: "X" }],
    ["renameCategorySchema", renameCategorySchema, { id: ID_1, name: "X" }],
    ["setStatusSchema", setStatusSchema, { budgetId: ID_1, status: "open" }],
    ["itemRefSchema", itemRefSchema, { id: ID_1 }],
    ["reorderCategoriesSchema", reorderCategoriesSchema, { ids: [ID_1] }],
    ["updateBudgetItemSchema", updateBudgetItemSchema, { id: ID_1, field: "name", value: "X" }],
    ["updateIncomeItemSchema", updateIncomeItemSchema, { id: ID_1, field: "amount", value: "1" }],
    ["createBudgetSchema", createBudgetSchema, { year: 2026, month: 12, source: "template" }],
  ] as const)("%s descarta user_id", (_name, schema, valid) => {
    const parsed: Record<string, unknown> = schema.parse({ ...valid, ...intruder });
    expect(parsed).not.toHaveProperty("user_id");
    expect(parsed).not.toHaveProperty("userId");
  });
});
