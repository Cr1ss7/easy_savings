#!/usr/bin/env node
/**
 * Pruebas de seguridad de caja negra (DAST ligero) contra la app YA levantada
 * en modo producción. Uso:
 *
 *   node scripts/security-smoke.mjs http://localhost:3000 [url-de-supabase]
 *
 * Comprueba los controles de CLAUDE.md que solo se ven "desde fuera":
 * cabeceras (§2), CSP con nonce, denegación por defecto (§1), bypass conocido
 * del middleware, CORS, ausencia de source maps y de archivos sensibles.
 * Sin dependencias: solo fetch de Node. Sale con código 1 si algo falla.
 */

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const supabaseUrl = process.argv[3] ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? null;

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: Boolean(ok), detail });

/** Petición sin seguir redirecciones (queremos ver el 307 a /login). */
async function req(path, init = {}) {
  return fetch(`${base}${path}`, { redirect: "manual", ...init });
}

function parseCsp(header) {
  const directives = new Map();
  for (const part of (header ?? "").split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives.set(name.toLowerCase(), values);
  }
  return directives;
}

const redirectsToLogin = (res) => {
  const location = res.headers.get("location") ?? "";
  return [303, 307, 308].includes(res.status) && new URL(location, base).pathname === "/login";
};

// ---------------------------------------------------------------------------
// 1. Cabeceras de seguridad (CLAUDE.md §2)
// ---------------------------------------------------------------------------
const login = await req("/login");
check("GET /login responde 200", login.status === 200, `status ${login.status}`);

const expected = {
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "x-frame-options": "DENY",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin",
};
for (const [name, value] of Object.entries(expected)) {
  const actual = login.headers.get(name);
  check(`Cabecera ${name}`, actual === value, `recibido: ${actual}`);
}

const permissions = login.headers.get("permissions-policy") ?? "";
for (const feature of ["camera", "microphone", "geolocation"]) {
  check(
    `Permissions-Policy desactiva ${feature}`,
    permissions.includes(`${feature}=()`),
    permissions,
  );
}
check("Sin cabecera X-Powered-By", !login.headers.has("x-powered-by"));

// ---------------------------------------------------------------------------
// 2. Content-Security-Policy estricta con nonce
// ---------------------------------------------------------------------------
const csp = parseCsp(login.headers.get("content-security-policy"));
const scriptSrc = csp.get("script-src") ?? [];
const nonce = scriptSrc.find((v) => v.startsWith("'nonce-"));
check("CSP presente", csp.size > 0);
check("CSP script-src usa nonce", Boolean(nonce), scriptSrc.join(" "));
check("CSP script-src usa 'strict-dynamic'", scriptSrc.includes("'strict-dynamic'"));
check(
  "CSP script-src sin 'unsafe-inline' ni 'unsafe-eval'",
  !scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"),
  scriptSrc.join(" "),
);
check("CSP frame-ancestors 'none'", (csp.get("frame-ancestors") ?? []).join(" ") === "'none'");
check("CSP object-src 'none'", (csp.get("object-src") ?? []).join(" ") === "'none'");
check("CSP base-uri 'self'", (csp.get("base-uri") ?? []).join(" ") === "'self'");
check("CSP form-action 'self'", (csp.get("form-action") ?? []).join(" ") === "'self'");

const connect = csp.get("connect-src") ?? [];
const allowedConnect = new Set(["'self'"]);
if (supabaseUrl) {
  const u = new URL(supabaseUrl);
  allowedConnect.add(u.origin);
  allowedConnect.add(`${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`);
}
check(
  "CSP connect-src limitado a la app y Supabase",
  connect.length > 0 && connect.every((v) => allowedConnect.has(v)),
  connect.join(" "),
);

const login2 = await req("/login");
const nonce2 = (
  parseCsp(login2.headers.get("content-security-policy")).get("script-src") ?? []
).find((v) => v.startsWith("'nonce-"));
check("El nonce cambia en cada petición", nonce && nonce2 && nonce !== nonce2);

const html = await login.text();
const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
const nonceValue = nonce?.slice("'nonce-".length, -1);
check(
  "Todos los <script> del HTML llevan el nonce",
  scriptTags.length > 0 && scriptTags.every((tag) => tag.includes(`nonce="${nonceValue}"`)),
  `${scriptTags.length} etiquetas`,
);

// ---------------------------------------------------------------------------
// 3. Denegación por defecto (CLAUDE.md §1): sin sesión, todo lleva a /login
// ---------------------------------------------------------------------------
const privatePaths = [
  "/",
  "/presupuesto",
  "/presupuesto/2026/1",
  "/historial",
  "/educacion",
  "/educacion/calculadoras",
  "/configuracion/datos",
  "/configuracion/seguridad",
  "/actualizar-contrasena",
  "/exportar",
  "/exportar?formato=csv&mes=2026-01",
  "/ruta-que-no-existe",
  "/api/debug",
];
for (const path of privatePaths) {
  const res = await req(path);
  check(`Sin sesión, GET ${path} → /login`, redirectsToLogin(res), `status ${res.status}`);
}

// Enlace de correo caducado: Supabase redirige con ?error_code=…; la app muestra su aviso.
const expired = await req(
  "/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
);
const expiredTo = new URL(expired.headers.get("location") ?? "/", base);
check(
  "Enlace caducado → /login?aviso=enlace (sin reenviar el error)",
  expiredTo.pathname === "/login" &&
    expiredTo.searchParams.get("aviso") === "enlace" &&
    !expiredTo.searchParams.has("next"),
  `${expired.status} → ${expiredTo.pathname}${expiredTo.search}`,
);

const postExport = await req("/exportar", { method: "POST" });
check(
  "Sin sesión, POST /exportar → /login",
  redirectsToLogin(postExport),
  `status ${postExport.status}`,
);

// Bypass conocido del middleware de Next.js (CVE-2025-29927).
const bypass = await req("/presupuesto", {
  headers: {
    "x-middleware-subrequest":
      "proxy:proxy:proxy:proxy:proxy:middleware:middleware:middleware:middleware:middleware",
  },
});
check(
  "x-middleware-subrequest no salta la autenticación",
  redirectsToLogin(bypass),
  `status ${bypass.status}`,
);

// Cookie de sesión inventada: el servidor la valida (getUser), no la cree.
const fakeCookie = await req("/presupuesto", {
  headers: { cookie: "sb-127-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJ4In0" },
});
check(
  "Una cookie de sesión falsa no da acceso",
  redirectsToLogin(fakeCookie),
  `status ${fakeCookie.status}`,
);

// ---------------------------------------------------------------------------
// 3b. Entradas reflejadas (XSS) y archivos que no pasan por el proxy
// ---------------------------------------------------------------------------
const payload = `"><script>alert(1)</script><img src=x onerror=alert(1)>`;
for (const path of ["/login", "/recuperar", "/registro"]) {
  const res = await req(
    `${path}?next=${encodeURIComponent(payload)}&email=${encodeURIComponent(payload)}`,
  );
  const body = await res.text();
  check(
    `XSS reflejado: ${path} escapa los parámetros`,
    !body.includes("<script>alert(1)") && !body.includes("onerror=alert(1)"),
    `status ${res.status}`,
  );
}

const robots = await req("/robots.txt");
check(
  "/robots.txt existe y prohíbe indexar",
  robots.status === 200 && /Disallow:\s*\//.test(await robots.text()),
);
check(
  "/robots.txt lleva CSP estática",
  (robots.headers.get("content-security-policy") ?? "").includes("default-src 'none'"),
);
const sitemap = await req("/sitemap.xml");
check(
  "Sin sesión, GET /sitemap.xml → /login (pasa por el proxy)",
  redirectsToLogin(sitemap),
  `status ${sitemap.status}`,
);

// ---------------------------------------------------------------------------
// 4. CORS: ningún origen ajeno recibe permiso
// ---------------------------------------------------------------------------
const evil = { origin: "https://evil.example" };
const corsGet = await req("/login", { headers: evil });
const corsPreflight = await req("/exportar", {
  method: "OPTIONS",
  headers: { ...evil, "access-control-request-method": "GET" },
});
check(
  "CORS: sin Access-Control-Allow-Origin para otros orígenes",
  !corsGet.headers.has("access-control-allow-origin") &&
    !corsPreflight.headers.has("access-control-allow-origin"),
);

// ---------------------------------------------------------------------------
// 5. Nada sensible expuesto
// ---------------------------------------------------------------------------
const chunk = html.match(/\/_next\/static\/[^"']+\.js/)?.[0];
check("Se encontró un chunk JS para revisar", Boolean(chunk));
if (chunk) {
  const map = await req(`${chunk}.map`);
  check("Sin source maps públicos", map.status === 404, `${chunk}.map → ${map.status}`);
  const js = await (await req(chunk)).text();
  check("El JS público no menciona sourceMappingURL", !js.includes("sourceMappingURL="));
}

for (const path of [
  "/.env",
  "/.env.local",
  "/.git/config",
  "/package.json",
  "/supabase/config.jsonc",
]) {
  const res = await req(path);
  check(`${path} no es accesible`, res.status !== 200, `status ${res.status}`);
}

// Ningún secreto en el HTML ni en el chunk inicial.
check("El HTML no contiene llaves secretas", !/sb_secret_|service_role/.test(html));

// ---------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? "✔" : "✘"} ${r.name}${r.ok || !r.detail ? "" : `  (${r.detail})`}`);
}
console.log(`\n${results.length - failed}/${results.length} comprobaciones superadas.`);
process.exit(failed ? 1 : 0);
