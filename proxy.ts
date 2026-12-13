import type { NextRequest } from "next/server";

import { MFA_CHALLENGE_PATH, MFA_ENROLL_PATH, mfaPath } from "@/lib/auth/mfa";
import { redirectWithSession, updateSession } from "@/lib/supabase/proxy";

/**
 * Proxy (antes "middleware"). Se ejecuta antes de cada ruta.
 *
 *  - Deniega por defecto: sin sesión, todo redirige a /login excepto las rutas
 *    públicas de abajo.
 *  - MFA obligatorio: sin MFA configurado → /mfa/configurar; configurado pero
 *    sin verificar en esta sesión → /mfa.
 *  - Refresca la sesión de Supabase y aplica la CSP con nonce.
 *
 * ⚠️ El proxy es solo la PRIMERA barrera (ha tenido bypass en el pasado). Cada
 * página privada, Server Action y Route Handler vuelve a verificar la sesión con
 * requireUser()/getUser(), y RLS en Postgres exige AAL2 como última defensa.
 */

/** Rutas accesibles sin sesión. */
const PUBLIC_PATHS = ["/login", "/registro", "/recuperar", "/auth/confirm"];
/** Rutas que no tienen sentido con sesión iniciada. */
const GUEST_ONLY_PATHS = ["/login", "/registro", "/recuperar"];

const matches = (pathname: string, paths: string[]) =>
  paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

export async function proxy(request: NextRequest) {
  const { response, userId, mfa } = await updateSession(request);
  const { pathname, search, searchParams } = request.nextUrl;
  const here = `${pathname}${search}`;

  // Supabase devuelve los fallos de los enlaces de correo (otp_expired,
  // access_denied…) como parámetros en la URL del sitio. Se traducen a un aviso
  // propio y se descartan (no se reenvían en `next` ni se muestran tal cual).
  if (searchParams.has("error_code")) {
    return userId
      ? redirectWithSession(request, response, "/")
      : redirectWithSession(request, response, "/login", { aviso: "enlace" });
  }

  if (!userId) {
    if (matches(pathname, PUBLIC_PATHS)) return response;
    return redirectWithSession(
      request,
      response,
      "/login",
      here !== "/" ? { next: here } : undefined,
    );
  }

  if (mfa !== "verified") {
    const target = mfaPath(mfa);
    if (pathname === target || pathname === "/auth/confirm") return response;
    const isMfaPage = pathname === MFA_CHALLENGE_PATH || pathname === MFA_ENROLL_PATH;
    return redirectWithSession(
      request,
      response,
      target,
      here !== "/" && !isMfaPage && !matches(pathname, GUEST_ONLY_PATHS)
        ? { next: here }
        : undefined,
    );
  }

  if (
    matches(pathname, GUEST_ONLY_PATHS) ||
    pathname === MFA_CHALLENGE_PATH ||
    pathname === MFA_ENROLL_PATH
  ) {
    return redirectWithSession(request, response, "/");
  }

  return response;
}

export const config = {
  matcher: [
    {
      // Todo excepto estáticos, imágenes optimizadas, robots.txt e imágenes públicas.
      // Otros .txt/.xml SÍ pasan por el proxy (sin sesión → /login, con CSP).
      source:
        "/((?!_next/static|_next/image|favicon.ico|robots.txt$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
      // Los prefetch no necesitan nonce ni refresco de sesión.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
