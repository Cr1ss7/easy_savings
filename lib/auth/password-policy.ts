import "server-only";

/**
 * Comprobaciones de contraseña nuevas (NIST SP 800-63B rev. 4, §3.1.1.2):
 * se rechazan contraseñas filtradas en brechas, triviales o ligadas al contexto.
 *
 * Brechas: API "Pwned Passwords" de Have I Been Pwned con k-anonimato.
 * Solo salen del servidor los 5 primeros caracteres hexadecimales del SHA-1
 * (nunca la contraseña ni el hash completo) y se pide relleno (Add-Padding)
 * para que el tamaño de la respuesta no revele nada. La URL es fija (sin SSRF).
 * Si el servicio no responde, se permite la contraseña (fail-open) para no
 * bloquear el registro; el resto de controles sigue aplicando.
 */

const HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range/";

const CONTEXT_WORDS = [
  "misfinanzas",
  "finanzas",
  "presupuesto",
  "contraseña",
  "contrasena",
  "password",
];

export type PasswordProblem = "breached" | "trivial" | "contextual";

const MESSAGES: Record<PasswordProblem, string> = {
  breached:
    "Esta contraseña aparece en filtraciones de datos conocidas. Elige otra (una frase propia de varias palabras funciona bien).",
  trivial: "La contraseña es demasiado predecible (repeticiones o secuencias). Elige otra.",
  contextual: "La contraseña no debe contener tu correo, tu nombre ni el nombre de la app.",
};

export function passwordProblemMessage(problem: PasswordProblem): string {
  return MESSAGES[problem];
}

function isTrivial(password: string): boolean {
  const chars = [...password.toLowerCase()];
  const unique = new Set(chars);
  if (unique.size <= 3) return true; // "aaaaaaaaaaaaaaa", "abababab..."
  // Proporción de pares consecutivos iguales o en secuencia (a→b, 3→2, 9→0).
  let predictablePairs = 0;
  for (let i = 1; i < chars.length; i++) {
    const diff = chars[i].codePointAt(0)! - chars[i - 1].codePointAt(0)!;
    if (Math.abs(diff) <= 1 || (chars[i - 1] === "9" && chars[i] === "0")) predictablePairs++;
  }
  return predictablePairs / (chars.length - 1) >= 0.75; // "1234567890123456", "abcdefghijk..."
}

function isContextual(password: string, context: { email?: string; fullName?: string | null }) {
  const normalized = password.toLowerCase().replace(/\s+/g, "");
  const words = [...CONTEXT_WORDS];
  const local = context.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4) words.push(local);
  for (const part of context.fullName?.toLowerCase().split(/\s+/) ?? []) {
    if (part.length >= 4) words.push(part);
  }
  // Solo es problema si la palabra de contexto ocupa casi toda la contraseña.
  return words.some((word) => normalized.includes(word) && normalized.length - word.length < 8);
}

async function sha1Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export async function isBreachedPassword(password: string): Promise<boolean> {
  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const res = await fetch(`${HIBP_RANGE_URL}${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "mis-finanzas-password-check" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split("\n").some((line) => {
      const [candidate, count] = line.trim().split(":");
      return candidate === suffix && Number(count) > 0;
    });
  } catch {
    return false; // fail-open (ver comentario arriba)
  }
}

export async function checkNewPassword(
  password: string,
  context: { email?: string; fullName?: string | null } = {},
): Promise<PasswordProblem | null> {
  if (isTrivial(password)) return "trivial";
  if (isContextual(password, context)) return "contextual";
  if (await isBreachedPassword(password)) return "breached";
  return null;
}
