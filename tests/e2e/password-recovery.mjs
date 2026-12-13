#!/usr/bin/env node
/**
 * E2E del flujo "¿Olvidaste tu contraseña?" (CLAUDE.md §1: autenticación).
 *
 * Recorre el flujo real contra la app en modo producción y Supabase LOCAL, que
 * usa las plantillas de `supabase/templates/` y entrega los correos en Mailpit:
 *
 *   /recuperar → correo → /auth/confirm (botón; el GET no gasta el enlace)
 *   → código MFA → /actualizar-contrasena → contraseña nueva funciona, la vieja no
 *   → el enlace usado ya no sirve (/login?aviso=enlace)
 *
 * Sin navegador: envía los formularios como un navegador sin JavaScript.
 * Uso, con la app levantada en http://localhost:3000 (el Site URL local):
 *
 *   npm run test:e2e
 *
 * Lee NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY y
 * SUPABASE_SECRET_KEY del entorno. Se niega a correr contra un Supabase que no
 * sea local: crea y borra un usuario de prueba.
 */
import { createHmac, randomBytes } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const secret = process.env.SUPABASE_SECRET_KEY ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(supabaseUrl) || !publishable || !secret) {
  console.error("✘ Solo contra Supabase LOCAL: define las 3 variables con `npx supabase status`.");
  process.exit(1);
}

const APP = process.env.APP_URL ?? "http://localhost:3000";
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";
const email = `recuperacion-e2e-${Date.now()}@example.com`;
const oldPassword = `vieja ${randomBytes(9).toString("base64url")} frase larga`;
const newPassword = `nueva ${randomBytes(9).toString("base64url")} frase segura`;

let step = 0;
const ok = (msg) => console.log(`✔ ${++step}. ${msg}`);
const die = (msg) => {
  console.log(`✘ ${++step}. ${msg}`);
  process.exit(1);
};

// --- TOTP (RFC 6238) ---------------------------------------------------------
function totp(secretBase32, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secretBase32.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// --- "Navegador": cookies + formularios --------------------------------------
const jar = new Map();
function storeCookies(res) {
  for (const raw of res.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";");
    const i = pair.indexOf("=");
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    const expired = attrs.some(
      (a) => /max-age=0\b/i.test(a.trim()) || /expires=Thu, 01 Jan 1970/i.test(a),
    );
    if (expired || value === "") jar.delete(name);
    else jar.set(name, value);
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function get(path) {
  const res = await fetch(new URL(path, APP), {
    redirect: "manual",
    headers: { cookie: cookieHeader() },
  });
  storeCookies(res);
  return res;
}
const unescapeHtml = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
function formFields(html, mustContain) {
  const forms = html.match(/<form\b[\s\S]*?<\/form>/gi) ?? [];
  const form = forms.find((f) => f.includes(mustContain));
  if (!form) return null;
  const fields = new FormData();
  for (const input of form.match(/<input\b[^>]*>/gi) ?? []) {
    const name = input.match(/\bname="([^"]*)"/)?.[1];
    if (!name) continue;
    const type = input.match(/\btype="([^"]*)"/)?.[1] ?? "text";
    if (type !== "hidden") continue;
    fields.append(unescapeHtml(name), unescapeHtml(input.match(/\bvalue="([^"]*)"/)?.[1] ?? ""));
  }
  return fields;
}
async function submit(path, html, mustContain, values) {
  const fields = formFields(html, mustContain);
  if (!fields) die(`no se encontró el formulario con ${mustContain} en ${path}`);
  for (const [k, v] of Object.entries(values)) fields.set(k, v);
  const res = await fetch(new URL(path, APP), {
    method: "POST",
    redirect: "manual",
    headers: { cookie: cookieHeader(), origin: APP },
    body: fields,
  });
  storeCookies(res);
  return res;
}
const locationOf = (res) => new URL(res.headers.get("location") ?? "", APP);

// --- 0. Usuario de prueba con MFA (como uno real ya registrado) ----------------
const admin = createClient(supabaseUrl, secret, { auth: { persistSession: false } });
const user = createClient(supabaseUrl, publishable, { auth: { persistSession: false } });
const created = await admin.auth.admin.createUser({
  email,
  password: oldPassword,
  email_confirm: true,
});
if (created.error) die(`crear usuario: ${created.error.message}`);
await user.auth.signInWithPassword({ email, password: oldPassword });
const enroll = await user.auth.mfa.enroll({ factorType: "totp" });
if (enroll.error) die(`enrolar TOTP: ${enroll.error.message}`);
const totpSecret = enroll.data.totp.secret;
const v = await user.auth.mfa.challengeAndVerify({
  factorId: enroll.data.id,
  code: totp(totpSecret),
});
if (v.error) die(`verificar TOTP: ${v.error.message}`);
await user.auth.signOut();
ok("usuario de prueba con contraseña y app autenticadora");

// --- 1. Pedir el enlace desde /recuperar -------------------------------------
let res = await get("/recuperar");
res = await submit("/recuperar", await res.text(), 'name="email"', { email });
const body = await res.text();
if (res.status !== 200 || !/Si existe una cuenta|Revisa tu correo|enviamos/i.test(body))
  die(`/recuperar respondió ${res.status} sin mensaje de envío`);
ok("/recuperar acepta la solicitud y muestra el mensaje de envío");

// --- 2. El correo llega con el enlace de la app ------------------------------
let link;
for (let i = 0; i < 20 && !link; i++) {
  const list = await (
    await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  ).json();
  const msg = list.messages?.[0];
  if (msg) {
    const full = await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json();
    link = unescapeHtml(full.HTML.match(/href="([^"]*auth\/confirm[^"]*)"/)?.[1] ?? "");
    if (!link) die(`el correo no trae enlace a /auth/confirm (asunto: ${msg.Subject})`);
    ok(
      `correo "${msg.Subject}" con enlace a ${new URL(link).origin}/auth/confirm (type=${new URL(link).searchParams.get("type")})`,
    );
  } else await new Promise((r) => setTimeout(r, 500));
}
if (!link) die("no llegó el correo a Mailpit");

// --- 3. Abrir el enlace: página con botón (no consume el token en el GET) ----
const confirmPath = new URL(link).pathname + new URL(link).search;
res = await get(confirmPath);
const confirmHtml = await res.text();
if (res.status !== 200 || !confirmHtml.includes("Restablecer contraseña"))
  die(`/auth/confirm respondió ${res.status} sin "Restablecer contraseña"`);
ok('/auth/confirm muestra "Restablecer contraseña" y un botón (el GET no gasta el enlace)');

// --- 4. Pulsar "Continuar" ---------------------------------------------------
res = await submit(confirmPath, confirmHtml, 'name="token_hash"', {});
let to = locationOf(res);
if (![303, 307].includes(res.status) || to.pathname !== "/actualizar-contrasena")
  die(`al confirmar: ${res.status} → ${to.pathname}${to.search}`);
ok(
  `"Continuar" verifica el enlace y redirige a /actualizar-contrasena (sesión creada: ${jar.size} cookie(s))`,
);

// --- 5. MFA obligatorio antes de cambiar la contraseña ------------------------
res = await get("/actualizar-contrasena");
to = locationOf(res);
if (to.pathname !== "/mfa") die(`sin MFA se esperaba /mfa y fue ${res.status} → ${to.pathname}`);
ok(`sin el código MFA, /actualizar-contrasena → /mfa?next=${to.searchParams.get("next")}`);

res = await get(to.pathname + to.search);
const mfaHtml = await res.text();
res = await submit(to.pathname + to.search, mfaHtml, 'name="factorId"', { code: totp(totpSecret) });
to = locationOf(res);
if (to.pathname !== "/actualizar-contrasena")
  die(`tras el código MFA: ${res.status} → ${to.pathname}`);
ok("código de la app autenticadora correcto → vuelve a /actualizar-contrasena");

// --- 6. Formulario de nueva contraseña ---------------------------------------
res = await get("/actualizar-contrasena");
const pwHtml = await res.text();
if (res.status !== 200 || !pwHtml.includes('name="confirmPassword"'))
  die(`/actualizar-contrasena respondió ${res.status} sin formulario`);
ok("se muestra el formulario de nueva contraseña");

res = await submit("/actualizar-contrasena", pwHtml, 'name="confirmPassword"', {
  password: newPassword,
  confirmPassword: newPassword,
});
const done = await res.text();
if (!done.includes("Contraseña actualizada")) {
  const err = done.match(/role="alert"[^>]*>([^<]{0,160})/)?.[1] ?? `status ${res.status}`;
  die(`el cambio no se confirmó: ${err}`);
}
ok('"Contraseña actualizada. Cerramos tus otras sesiones."');

// --- 7. La contraseña nueva funciona y la vieja no ---------------------------
const fresh = createClient(supabaseUrl, publishable, { auth: { persistSession: false } });
const withNew = await fresh.auth.signInWithPassword({ email, password: newPassword });
const withOld = await createClient(supabaseUrl, publishable, {
  auth: { persistSession: false },
}).auth.signInWithPassword({ email, password: oldPassword });
if (withNew.error || !withOld.error) die("la contraseña nueva/vieja no se comporta como debe");
ok("inicio de sesión con la contraseña NUEVA funciona; con la VIEJA falla");

// --- 8. El enlace ya usado no sirve otra vez ---------------------------------
jar.clear();
res = await get(confirmPath);
res = await submit(confirmPath, await res.text(), 'name="token_hash"', {});
to = locationOf(res);
if (to.pathname !== "/login" || to.searchParams.get("aviso") !== "enlace")
  die(`reusar el enlace: ${res.status} → ${to.pathname}${to.search}`);
ok('reutilizar el enlace → /login?aviso=enlace ("El enlace no es válido o ya caducó")');

await admin.auth.admin.deleteUser(created.data.user.id);
console.log("\nFlujo de recuperación de contraseña: OK");
