import { describe, expect, it } from "vitest";

import {
  emailSchema,
  newPasswordSchema,
  safeRedirectPath,
  signUpSchema,
  totpCodeSchema,
} from "./auth";

describe("safeRedirectPath (anti open-redirect)", () => {
  it.each([
    ["/", "/"],
    ["/configuracion/seguridad", "/configuracion/seguridad"],
    ["/meses?anio=2026", "/meses?anio=2026"],
  ])("acepta rutas internas: %s", (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each([
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "javascript:alert(1)",
    "evil.com",
    "/%0d%0aSet-Cookie:x=1".replace("%0d%0a", "\r\n"),
    "",
    undefined,
    ["/"],
  ])("rechaza %s", (input) => {
    expect(safeRedirectPath(input)).toBe("/");
  });
});

describe("política de contraseñas (NIST 800-63B rev4)", () => {
  it("exige mínimo 15 caracteres", () => {
    expect(newPasswordSchema.safeParse("corta123!").success).toBe(false);
    expect(newPasswordSchema.safeParse("caballo bateria grapa").success).toBe(true);
  });

  it("no impone reglas de composición", () => {
    expect(newPasswordSchema.safeParse("solo letras minusculas aqui").success).toBe(true);
  });

  it("cuenta caracteres Unicode, no bytes, para el mínimo", () => {
    expect(newPasswordSchema.safeParse("ñandú pingüino café").success).toBe(true);
  });

  it("rechaza más de 72 bytes (límite de bcrypt)", () => {
    expect(newPasswordSchema.safeParse("a".repeat(72)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(73)).success).toBe(false);
  });

  it("normaliza Unicode (NFKC)", () => {
    const composed = newPasswordSchema.parse("café con leche y pan");
    expect(composed).toBe("café con leche y pan".normalize("NFKC"));
  });

  it("verifica que ambas contraseñas coincidan", () => {
    const result = signUpSchema.safeParse({
      fullName: "",
      email: "a@b.com",
      password: "caballo bateria grapa",
      confirmPassword: "caballo bateria grap",
    });
    expect(result.success).toBe(false);
  });
});

describe("otros esquemas", () => {
  it("normaliza el correo", () => {
    expect(emailSchema.parse("  Ana@Example.COM ")).toBe("ana@example.com");
    expect(emailSchema.safeParse("no-es-correo").success).toBe(false);
  });

  it("código TOTP de 6 dígitos", () => {
    expect(totpCodeSchema.safeParse("123456").success).toBe(true);
    expect(totpCodeSchema.safeParse("12345a").success).toBe(false);
  });
});
