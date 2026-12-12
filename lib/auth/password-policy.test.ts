import { createHash } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { checkNewPassword, isBreachedPassword } from "./password-policy";

const sha1 = (value: string) => createHash("sha1").update(value).digest("hex").toUpperCase();

afterEach(() => vi.unstubAllGlobals());

describe("checkNewPassword", () => {
  it("rechaza contraseñas triviales", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 200 })));
    expect(await checkNewPassword("aaaaaaaaaaaaaaaa")).toBe("trivial");
    expect(await checkNewPassword("1234567890123456")).toBe("trivial");
  });

  it("rechaza contraseñas basadas en el correo o el nombre", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 200 })));
    expect(await checkNewPassword("anagarcia2026!!", { email: "anagarcia@example.com" })).toBe(
      "contextual",
    );
    expect(await checkNewPassword("misfinanzas2026!!", {})).toBe("contextual");
  });

  it("acepta una frase de contraseña sólida", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 200 })));
    expect(await checkNewPassword("volcan lago azul tortilla")).toBeNull();
  });
});

describe("isBreachedPassword (k-anonimato)", () => {
  it("envía solo los 5 primeros caracteres del SHA-1 y detecta la coincidencia", async () => {
    const password = "contraseña filtrada de prueba";
    const hash = sha1(password);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(`${hash.slice(5)}:42\r\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0`),
      );
    vi.stubGlobal("fetch", fetchMock);

    expect(await isBreachedPassword(password)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`);
    expect(String(url)).not.toContain(hash.slice(5));
    expect(init.headers["Add-Padding"]).toBe("true");
  });

  it("ignora entradas de relleno con conteo 0", async () => {
    const password = "otra contraseña cualquiera";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(`${sha1(password).slice(5)}:0`)));
    expect(await isBreachedPassword(password)).toBe(false);
  });

  it("si el servicio falla, no bloquea (fail-open)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    expect(await isBreachedPassword("lo que sea de prueba")).toBe(false);
  });
});
