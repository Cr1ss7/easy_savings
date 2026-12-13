#!/usr/bin/env node
/**
 * Configuración de Auth del proyecto de Supabase EN LA NUBE como código.
 *
 * `supabase/config.jsonc` solo configura el entorno local. Este script lleva a
 * producción lo que la app necesita: URL del sitio, Redirect URLs exactas y las
 * plantillas de correo de `supabase/templates/` (enlaces con token_hash hacia
 * /auth/confirm), además de la política de contraseñas (CLAUDE.md, NIST 800-63B).
 *
 * Uso (por defecto NO cambia nada: muestra las diferencias):
 *
 *   node scripts/supabase-auth-config.mjs https://tu-dominio            # ver diferencias
 *   node scripts/supabase-auth-config.mjs https://tu-dominio --aplicar  # aplicar
 *   ... --solo-correos   limita los cambios a URLs y plantillas de correo
 *   ... --sin-plantillas no toca plantillas ni asuntos (plan gratuito sin SMTP propio)
 *
 * Credenciales: SUPABASE_ACCESS_TOKEN (Account → Access Tokens) o la sesión de
 * `npx supabase login`. Proyecto: SUPABASE_PROJECT_REF o el enlazado con
 * `npx supabase link`. El script nunca imprime secretos: solo los campos que gestiona.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const apply = args.includes("--aplicar");
const onlyEmails = args.includes("--solo-correos");
// Plan gratuito + correo por defecto de Supabase: la API rechaza cambiar plantillas
// (hace falta SMTP propio). Con esta opción se aplican solo URLs y política.
const skipTemplates = args.includes("--sin-plantillas");
const siteArg = args.find((a) => !a.startsWith("--")) ?? process.env.SITE_URL;

function fail(message) {
  console.error(`✘ ${message}`);
  process.exit(1);
}

// --- Entradas ---------------------------------------------------------------
if (!siteArg) fail("Indica la URL de producción, p. ej. https://easy-savings.vercel.app");
let site;
try {
  site = new URL(siteArg);
} catch {
  fail(`URL no válida: ${siteArg}`);
}
const isLocal = ["localhost", "127.0.0.1"].includes(site.hostname);
if (site.protocol !== "https:" && !isLocal) fail("La URL de producción debe usar https://");
if (site.pathname !== "/" || site.search || site.hash) fail("Usa solo el origen, sin ruta.");
const siteUrl = site.origin;

const readOptional = (path) => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};
const token =
  process.env.SUPABASE_ACCESS_TOKEN ?? readOptional(join(homedir(), ".supabase", "access-token"));
if (!token) fail("Falta SUPABASE_ACCESS_TOKEN (o ejecuta `npx supabase login`).");
const ref = process.env.SUPABASE_PROJECT_REF ?? readOptional("supabase/.temp/project-ref");
if (!ref || !/^[a-z0-9]{20}$/.test(ref)) {
  fail("Falta el proyecto: SUPABASE_PROJECT_REF o `npx supabase link`.");
}

const template = (name) => readFileSync(`supabase/templates/${name}.html`, "utf8");

// --- Configuración deseada -------------------------------------------------------
const emails = {
  site_url: siteUrl,
  // Exactas, sin comodines (CLAUDE.md §2). Los correos usan {{ .SiteURL }}.
  uri_allow_list: `${siteUrl}/auth/confirm`,
  mailer_subjects_confirmation: "Confirma tu correo · Mis Finanzas",
  mailer_templates_confirmation_content: template("confirmation"),
  mailer_subjects_recovery: "Restablece tu contraseña · Mis Finanzas",
  mailer_templates_recovery_content: template("recovery"),
  mailer_subjects_email_change: "Confirma tu nuevo correo · Mis Finanzas",
  mailer_templates_email_change_content: template("email_change"),
};
const policy = {
  // NIST 800-63B rev4: longitud mínima alta y SIN reglas de composición.
  password_min_length: 15,
  password_required_characters: "",
  mailer_autoconfirm: false, // verificación de correo obligatoria
  mailer_secure_email_change_enabled: true,
  security_update_password_require_reauthentication: true,
  external_phone_enabled: false,
  external_anonymous_users_enabled: false,
  mfa_totp_enroll_enabled: true,
  mfa_totp_verify_enabled: true,
};
if (skipTemplates) {
  for (const key of Object.keys(emails)) {
    if (key.startsWith("mailer_")) delete emails[key];
  }
}
const desired = onlyEmails ? emails : { ...emails, ...policy };

// --- API de administración de Supabase ---------------------------------------
const endpoint = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
async function api(method, body) {
  const res = await fetch(endpoint, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    fail(`${method} config/auth → HTTP ${res.status}: ${detail}`);
  }
  return res.json();
}

const show = (key, value) => {
  if (key.startsWith("mailer_templates_")) {
    if (!value) return "(vacía)";
    return value.includes("{{ .TokenHash }}") ? "plantilla de la app" : "plantilla por defecto";
  }
  return JSON.stringify(value ?? null);
};
const same = (a, b) =>
  (a ?? "") === (b ?? "") || (a === null && b === "") || (a === "" && b === null);

const current = await api("GET");
const changes = Object.entries(desired).filter(([key, value]) => !same(current[key], value));

console.log(`Proyecto ${ref} · sitio ${siteUrl}\n`);
if (changes.length === 0) {
  console.log("✔ La configuración ya coincide. Nada que cambiar.");
  process.exit(0);
}
for (const [key, value] of changes) {
  console.log(
    `• ${key}\n    actual:  ${show(key, current[key])}\n    deseado: ${show(key, value)}`,
  );
}

if (!apply) {
  console.log(
    `\n${changes.length} cambio(s) pendiente(s). Vuelve a ejecutar con --aplicar para guardarlos.`,
  );
  process.exit(0);
}

// La respuesta del PATCH trae la configuración ya actualizada (un GET inmediato
// puede devolver una versión en caché durante unos segundos).
const after = await api("PATCH", Object.fromEntries(changes));
const pending = Object.entries(desired).filter(([key, value]) => !same(after[key], value));
if (pending.length) fail(`No se aplicaron: ${pending.map(([k]) => k).join(", ")}`);
console.log(`\n✔ ${changes.length} cambio(s) aplicado(s) y verificado(s).`);
