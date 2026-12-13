import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { mfaStatusFrom, type MfaStatus } from "@/lib/auth/mfa";
import type { Database } from "@/lib/db/database.types";
import { getPublicEnv } from "@/lib/env";
import { buildCsp, generateNonce } from "@/lib/security/csp";

export type SessionResult = {
  response: NextResponse;
  /** id del usuario validado contra el servidor de Auth, o null. */
  userId: string | null;
  /** Estado de MFA (obligatorio) de la sesión. */
  mfa: MfaStatus;
};

/**
 * Se ejecuta en cada petición desde `proxy.ts`:
 *  1. Genera el nonce y la CSP de la petición.
 *  2. Refresca la sesión de Supabase (rota tokens y reescribe cookies).
 *  3. Valida el usuario con getUser() (consulta al servidor de Auth).
 */
export async function updateSession(request: NextRequest): Promise<SessionResult> {
  const env = getPublicEnv();
  const nonce = generateNonce();
  const csp = buildCsp(nonce, env.NEXT_PUBLIC_SUPABASE_URL);

  // Cabeceras que Next.js leerá durante el render (para aplicar el nonce).
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    return NextResponse.next({ request: { headers } });
  };

  let response = forward();
  let pendingHeaders: Record<string, string> = {};

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = forward();
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
          // Evita que un CDN cachee una respuesta con cookies de sesión.
          pendingHeaders = { ...pendingHeaders, ...headers };
        },
      },
    },
  );

  // IMPORTANTE: no ejecutar código entre createServerClient y getUser().
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id ?? null;

  let mfa: MfaStatus = "enroll";
  if (userId) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    mfa = mfaStatusFrom(aal);
  }

  Object.entries(pendingHeaders).forEach(([key, value]) => response.headers.set(key, value));
  response.headers.set("Content-Security-Policy", csp);

  return { response, userId, mfa };
}

/**
 * Crea una redirección conservando las cookies de sesión ya refrescadas.
 */
export function redirectWithSession(
  request: NextRequest,
  from: NextResponse,
  pathname: string,
  search?: Record<string, string>,
): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = search ? `?${new URLSearchParams(search).toString()}` : "";
  const redirect = NextResponse.redirect(url);
  from.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  for (const header of ["Content-Security-Policy", "Cache-Control", "Expires", "Pragma"]) {
    const value = from.headers.get(header);
    if (value) redirect.headers.set(header, value);
  }
  // Cuerpo vacío, pero con tipo explícito (junto con nosniff, nada que adivinar).
  redirect.headers.set("Content-Type", "text/plain; charset=utf-8");
  return redirect;
}
