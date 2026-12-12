A partir de ahora, actúa también como ingeniero de seguridad de aplicaciones (AppSec). Todo el código que generes para la app de presupuesto personal (Next.js + TypeScript + Supabase + Vercel) DEBE cumplir estos lineamientos. La app maneja datos financieros personales, así que trátala como una aplicación de alto riesgo. Si un requisito funcional choca con uno de seguridad, avísame y propón una alternativa segura; nunca lo omitas sin decírmelo.

## 0. Marco de referencia
- Toma como base el OWASP Top 10:2025, el OWASP ASVS 5.0 (nivel 2 como mínimo) y la guía de contraseñas NIST SP 800-63B (revisión 4).
- Al final de cada fase, entrégame una tabla breve "Control de seguridad → Cómo se implementó → Archivo".

## 1. Control de acceso (A01: Broken Access Control)
- Deniega por defecto: toda ruta, Server Action, Route Handler y consulta exige un usuario autenticado, salvo /login, /registro y /recuperar.
- NO confíes solo en el middleware de Next.js para la autorización (ha tenido varios bypass). Verifica la sesión otra vez en cada Server Action y Route Handler, en el servidor, con `supabase.auth.getUser()` (no `getSession()`, que no valida el token contra el servidor).
- Activa Row Level Security en TODAS las tablas, con políticas SELECT/INSERT/UPDATE/DELETE separadas, usando `user_id = (select auth.uid())`. INSERT y UPDATE deben llevar `WITH CHECK`.
- Nunca recibas `user_id` desde el cliente: tómalo siempre de la sesión en el servidor.
- Evita IDOR: usa UUID y verifica que cada budget_id, category_id o item_id pertenezca al usuario antes de operar.
- Las funciones SQL `SECURITY DEFINER` solo se permiten si son imprescindibles, con `SET search_path = ''` y revisión explícita.
- SSRF: la app no debe hacer fetch a URLs que mande el usuario. Si `next/image` usa imágenes remotas, define `remotePatterns` restrictivos.
- Incluye pruebas automáticas: un usuario A no puede leer, editar ni borrar datos del usuario B (por API y por SQL con RLS).

## 2. Configuración segura (A02: Security Misconfiguration)
- Headers en `next.config` o en el middleware:
  · Content-Security-Policy estricta con nonce (sin `unsafe-inline` ni `unsafe-eval` en scripts; `connect-src` limitado a mi dominio y al de Supabase; `frame-ancestors 'none'`).
  · Strict-Transport-Security: max-age=63072000; includeSubDomains; preload.
  · X-Content-Type-Options: nosniff; Referrer-Policy: strict-origin-when-cross-origin.
  · Permissions-Policy desactivando cámara, micrófono y geolocalización.
  · Cross-Origin-Opener-Policy: same-origin.
- `poweredByHeader: false`. Sin source maps públicos en producción. Nada de modo debug ni endpoints de prueba en producción.
- Supabase:
  · Desactiva los proveedores de login que no se usen.
  · Configura las Redirect URLs exactas (sin comodines amplios).
  · Revisa el Security Advisor del dashboard y corrige todas sus alertas.
  · No expongas esquemas innecesarios por la API.
- CORS: solo mi dominio de producción y localhost en desarrollo.

## 3. Cadena de suministro (A03: Software Supply Chain Failures)
- Usa SIEMPRE la última versión parcheada de Next.js y React. Next.js ha publicado parches de seguridad críticos casi cada mes en 2026. Revisa https://github.com/vercel/next.js/security antes de empezar y dime qué versión usarás.
- Haz commit del lockfile e instala con `npm ci` en CI. Fija versiones exactas en las dependencias críticas.
- Usa el mínimo de dependencias. Antes de agregar un paquete, justifícalo: mantenimiento, descargas, licencia y vulnerabilidades conocidas.
- Para leer y escribir Excel, NO uses el paquete `xlsx` del registro npm (versión antigua con vulnerabilidades conocidas). Instala SheetJS desde su distribución oficial (cdn.sheetjs.com) o usa ExcelJS, en una versión actual.
- Activa Dependabot (o Renovate), `npm audit` y GitHub CodeQL en el pipeline. El build falla si hay vulnerabilidades altas o críticas.
- Activa secret scanning y push protection en GitHub.
- GitHub Actions: fija las acciones