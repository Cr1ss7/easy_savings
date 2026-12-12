import { afterEach, describe, expect, it, vi } from "vitest";

import { buildCsp, generateNonce } from "./csp";

const directive = (csp: string, name: string) =>
  csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `)) ?? "";

afterEach(() => vi.unstubAllEnvs());

describe("Content-Security-Policy", () => {
  it("en producción: scripts solo con nonce, sin unsafe-inline ni unsafe-eval", () => {
    vi.stubEnv("NODE_ENV", "production");
    const csp = buildCsp("abc123", "https://xyz.supabase.co");
    const scripts = directive(csp, "script-src");
    expect(scripts).toContain("'nonce-abc123'");
    expect(scripts).not.toContain("unsafe-inline");
    expect(scripts).not.toContain("unsafe-eval");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("connect-src limitado a la app y a Supabase", () => {
    vi.stubEnv("NODE_ENV", "production");
    const csp = buildCsp("n", "https://xyz.supabase.co");
    expect(directive(csp, "connect-src")).toBe(
      "connect-src 'self' https://xyz.supabase.co wss://xyz.supabase.co",
    );
  });

  it("bloquea framing, objetos y base-uri", () => {
    const csp = buildCsp("n", "https://xyz.supabase.co");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("genera nonces aleatorios de 128 bits", () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
  });
});
