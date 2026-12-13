# Mis Finanzas: avance del proyecto y siguientes pasos

_Última actualización: 12 de diciembre de 2026._

App web de presupuesto mensual personal (previsto vs. real) y educación financiera, basada en la
plantilla de Excel original. Desplegada en **Vercel**, con base de datos y autenticación en
**Supabase**, y código en **GitHub** (`Cr1ss7/easy_savings`).

## 1. Estado general

| Área                           | Estado                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| Fases 1–8 de `INSTRUCCIONES.md` | ✅ Implementadas                                                                         |
| Base de datos en la nube       | ✅ 9 migraciones aplicadas al proyecto de Supabase (`npm run db:push`)                    |
| Código en GitHub               | ✅ `main` con la app completa (commit `c0e9f47`); CI y CodeQL en verde                    |
| Producción en Vercel           | ✅ Desplegada en <https://easy-savings.vercel.app>                                        |
| Auth de Supabase en la nube    | ✅ Site URL y Redirect URL de producción, contraseña mínima 15, reautenticación al cambiarla |
| Correos (recuperación de contraseña) | ⚠️ Falta SMTP propio para aplicar las plantillas de la app (ver §5, paso 1)          |
| Pipeline de seguridad          | ⚠️ Hecho y probado en local, **sin commit todavía** (ver §5, paso 2)                      |
| Importar tu Excel real         | ⚠️ Sin probar: el lector se validó con un archivo sintético de la plantilla               |

## 2. Qué se construyó, fase por fase

| Fase | Contenido                                                                                                                                                       |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Next.js 16 + TypeScript + Tailwind + shadcn/ui. Esquema SQL (perfiles, meses, categorías, partidas, ingresos, plantilla), RLS en todas las tablas, plantilla de 12 categorías al registrarse, borrado lógico |
| 2    | Registro, login, verificación de correo, recuperación de contraseña, **MFA (TOTP) obligatorio** en proxy, servidor y base de datos; limitador de intentos; contraseñas según NIST (≥ 15, sin reglas de composición, filtradas vía HIBP) |
| 3    | `lib/budget/calculations.ts`: fórmulas idénticas al Excel en **centavos enteros**, con los casos del Excel como pruebas                                              |
| 4    | Editor del mes con autoguardado, crear mes a partir del anterior, cerrar/reabrir meses, categorías y partidas editables y reordenables                             |
| 5    | Dashboard (saldos, previsto vs. real, dona de gasto, top 3 de sobregasto) e historial de 12 meses                                                                  |
| 6    | Educación: regla 50/30/20 ajustable, tasa de ahorro, consejos automáticos, calculadoras de fondo de emergencia y deuda, glosario                                   |
| 7    | Importar `.xlsx` (una hoja = un mes, en el navegador) y exportar `.xlsx`/`.csv` con la estructura de la plantilla; protección contra inyección de fórmulas          |
| 8    | `vercel.json` (solo producción, `npm ci`), Node 24 fijado, guía de despliegue en el README y [guía de migración a AWS](MIGRACION-AWS.md)                            |

Después de la fase 8:

- **Revisión AppSec independiente de la fase 7:** sin hallazgos críticos, altos ni medios. Se corrigieron dos
  menores (CSV con `;` y validación estricta del periodo importado).
- **CLI de Supabase v3:** `db push` y `db dump` apuntan a la BD **local** por defecto. `npm run db:push`
  y los comandos del README ya llevan `--remote`.
- **Pipeline de seguridad** (`.github/workflows/security.yml`): gitleaks, npm audit + revisión de
  dependencias, Semgrep, zizmor, y DAST con pruebas propias + OWASP ZAP. Al probarlo se añadieron la
  cabecera COEP, `robots.txt`, `Content-Type` en redirecciones y el `cooldown` de Dependabot.
- **Correos que enlazaban a `localhost`:** el proyecto de Supabase en la nube conservaba la
  configuración inicial (`site_url = http://localhost:3000`, sin Redirect URLs, plantillas por defecto
  y contraseña mínima de 6). Nuevo script `npm run auth:config` (configuración de Auth como código,
  vía la API de administración; por defecto solo muestra diferencias). Ya aplicado: Site URL
  `https://easy-savings.vercel.app`, Redirect URL exacta `/auth/confirm`, mínimo de 15 caracteres y
  reautenticación al cambiar la contraseña. **Pendiente:** las plantillas de la app, porque el plan
  gratuito no permite cambiarlas con el correo por defecto de Supabase (hace falta SMTP propio).
- **Recuperación de contraseña validada** (12-dic-2026). En producción, con la plantilla por defecto
  de Supabase, el primer clic en el enlace gasta el token y lleva a `/?code=…`, que la app no usa
  (acabas en `/login`). Un segundo clic, o un correo anterior, devuelve `error_code=otp_expired`.
  Cambios:
  - El proxy traduce los errores de enlace de Supabase (`?error_code=…`) a
    `/login?aviso=enlace` ("El enlace no es válido o ya caducó. Solicita uno nuevo.") en lugar de
    reenviarlos en `next`.
  - Nueva prueba E2E `tests/e2e/password-recovery.mjs` (en el job `dast` del pipeline): con las
    plantillas de la app, el flujo completo funciona en 11 pasos (`/recuperar` → correo → botón en
    `/auth/confirm` → MFA → formulario de nueva contraseña → la nueva sirve, la vieja no → el enlace
    usado ya no sirve).
  - En producción funcionará igual en cuanto haya SMTP propio y se apliquen las plantillas (§5, paso 1).

## 3. Calidad y pruebas (última ejecución local)

| Suite                                          | Resultado            |
| ---------------------------------------------- | -------------------- |
| Pruebas unitarias (Vitest)                     | 850 ✅               |
| Pruebas de BD (pgTAP: RLS, MFA, reglas, límites) | 235 ✅             |
| Integración A vs B por API real                | 78 ✅                |
| Pruebas de seguridad de caja negra (`npm run test:security`) | 56/56 ✅ |
| E2E recuperación de contraseña (`npm run test:e2e`) | 11/11 ✅ |
| OWASP ZAP baseline                             | 0 avisos, 0 fallos ✅ |
| Semgrep / zizmor / gitleaks / `npm audit`      | 0 hallazgos ✅       |
| Lint, formato, tipos, build                    | ✅                   |

## 4. Decisiones y riesgos aceptados

| Decisión                                                         | Motivo                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Vercel solo despliega producción (sin vistas previas)             | Las vistas previas usarían la BD real con código sin revisar                               |
| Repositorio público                                              | CodeQL, secret scanning y protección de ramas gratis; no hay secretos en el código          |
| `style-src 'unsafe-inline'` en la CSP                             | Lo exigen Base UI y Recharts (atributos `style`); `script-src` sí es estricto con nonce     |
| Sin tokens anti-CSRF clásicos                                    | Next.js valida `Origin` en las Server Actions y las cookies son `SameSite=Lax`              |
| El Excel se procesa en el navegador; al servidor llega JSON por mes | Evita subir archivos al servidor; `bodySizeLimit` de 256 KB                               |
| `npm audit signatures` fuera del pipeline                         | El registro de npm responde mal para `@typescript-eslint/parser`                            |
| Contraseñas filtradas: si HIBP no responde, se permite (fail-open) | No bloquear el registro; el resto de controles sigue activo                                |

## 5. Siguientes pasos

### Prioridad alta: cerrar lo pendiente

1. **SMTP propio y plantillas de correo** (arregla la recuperación de contraseña): configura el SMTP en
   Supabase → _Authentication → Emails → SMTP Settings_ (Gmail dedicado o Resend con dominio; pasos en
   el README, sección "SMTP propio") y luego:

   ```bash
   npm run auth:config -- https://easy-savings.vercel.app            # debe mostrar 6 cambios de plantillas
   npm run auth:config -- https://easy-savings.vercel.app --aplicar
   ```

   Prueba después "¿Olvidaste tu contraseña?" en producción: el enlace debe abrir
   `https://easy-savings.vercel.app/auth/confirm` y llevarte a _Actualizar contraseña_.

2. **Subir el pipeline de seguridad mediante un PR** (hoy está solo en tu PC):

   ```bash
   cd ~/Desktop/finanzas
   git switch -c feature/pipeline-seguridad
   git add -A
   git status --short | grep -i env     # solo debe aparecer .env.example
   git commit -m "Pipeline de seguridad, configuración de Auth como código y avance del proyecto"
   git push -u origin feature/pipeline-seguridad
   gh pr create --base main --title "Pipeline de seguridad" --body "Ver docs/AVANCE.md"
   ```

   Comprueba que pasan los 8 checks (CI ×2, CodeQL, Seguridad ×5) antes de fusionar.

3. **Protección en GitHub** (_Settings_): _Advanced Security_ (o _Code security_) → **Dependency
   graph** (sin él falla el paso "Revisión de dependencias del PR" con `Forbidden`), Dependabot alerts,
   Secret scanning y Push protection; _Branches_ → regla para `main` que exija los 8 checks y bloquee el force push. No actives
   el _default setup_ de CodeQL.
4. **Supabase en producción (panel):** Security Advisor sin alertas; _Enforce SSL_; _Network
   Restrictions_; _Exposed schemas_ solo `public`. (URLs, contraseñas, proveedores y TOTP ya los
   aplica `npm run auth:config`.)
5. **Probar tu Excel real** en _Ajustes → Datos y Excel_ y revisar mes por mes el resultado.
6. **Revisar en el navegador** las gráficas y el código QR de _Ajustes → Seguridad_ tras el cambio de
   COEP (no debería afectar nada, pero no se probó con sesión iniciada).

### Mantenimiento de dependencias

- Cerraste los 12 PRs de Dependabot sin fusionarlos. Dependabot no vuelve a proponer una versión cuyo
  PR cerraste, así que los parches menores que sí convienen hay que aplicarlos a mano:
  `@supabase/*`, `tailwindcss` y `@tailwindcss/turbopack` 4.3.5, `prettier` 3.10.2, `lucide-react`,
  `eslint-config-prettier` y `shadcn`. Haz una rama, `npm install <paquete>@<versión> --save-exact`
  donde ya se fija la versión, y abre un PR.
- **Saltos de versión mayor** (rompen cosas; el de TypeScript 7 falló la CI): TypeScript 7, ESLint 10 y
  `@types/node` 26. Añade a `dependabot.yml` reglas `ignore` para las versiones mayores que no quieras
  todavía; en particular, mantén `@types/node` en 24 mientras uses Node 24.
- Actualiza la CLI de Supabase (3.4 → 3.6) y, cada pocos meses, las herramientas fijadas a mano en
  `security.yml` (gitleaks, Semgrep, ZAP, zizmor). Reintenta `npm audit signatures`.
- Cuando salga un aviso crítico de Next.js o React (<https://github.com/vercel/next.js/security>),
  actualiza de inmediato aunque Dependabot no haya abierto el PR.

### Seguridad y robustez

- **Respaldos automáticos:** el plan gratuito no tiene respaldos descargables. Opciones: plan Pro de
  Supabase (respaldos diarios y PITR) o exportar "todo (.xlsx)" cada mes y guardarlo cifrado.
- **Pruebas de extremo a extremo** (Playwright) en la CI: registro → MFA → crear mes → editar →
  importar → exportar → eliminar cuenta. Detectarían regresiones de interfaz y de cabeceras como COEP.
- **DAST con sesión iniciada:** ZAP hoy solo ve las páginas públicas. Con un usuario de prueba y el
  helper TOTP de `tests/helpers/totp.ts` se puede escanear también la parte privada.
- **Recuperación del MFA:** Supabase no da códigos de respaldo. Opciones: códigos de recuperación
  propios (guardados con hash) o passkeys (WebAuthn) como segundo factor alternativo.
- **Registro de auditoría** de acciones sensibles (inicio de sesión, cambio de contraseña, exportación,
  eliminación de cuenta) en una tabla solo de inserción, para detectar accesos indebidos.
- **Límites de sesión:** caducidad por inactividad y reautenticación antes de exportar o eliminar la
  cuenta (ASVS V7).
- **Limpieza de datos borrados:** cada reemplazo al importar deja filas borradas lógicamente. Un job
  programado (`pg_cron`) que purgue las de más de 90 días evita el crecimiento sin límite.
- **Monitoreo:** alertas de errores 5xx y de picos de logins fallidos (logs de Vercel y de Supabase);
  _Attack Challenge Mode_ y reglas de tasa en el firewall de Vercel si ves abuso.
- **Reportes de CSP** (`report-to`) para enterarte si algo intenta cargar un script no autorizado.

### Funcionalidad

- Metas de ahorro con progreso (por ejemplo, fondo de emergencia de 6 meses).
- Gastos recurrentes y recordatorios de pagos (préstamos, suscripciones).
- Alertas al acercarte al límite de una categoría durante el mes.
- Importar movimientos CSV del banco y asignarlos a partidas.
- Instalable en el celular (PWA) **sin** guardar datos financieros en caché del dispositivo.
- Presupuesto compartido (pareja o familia): exige rediseñar RLS por "hogar"; hazlo con pruebas A vs B
  nuevas.
- Varias monedas (hoy USD con formato es-SV).
- Auditoría de accesibilidad automática (axe) y de rendimiento (Lighthouse) en la CI.
- Dominio propio; después, valorar el `preload` de HSTS (ver README).

### A futuro

- **Migrar a AWS** cuando haya muchos usuarios o lo necesites: guía en [MIGRACION-AWS.md](MIGRACION-AWS.md)
  (Amplify + Cognito + RDS; solo se reescriben `lib/repositories/` y `lib/auth/`).

## 6. Cómo retomar el desarrollo

```bash
cd ~/Desktop/finanzas
git switch main && git pull
npm ci
npm run db:start          # Supabase local en Docker (para pruebas)
npm run dev               # usa .env.local (nube o local)
npm test && npm run db:test && npm run test:integration
```

- Cambios de base de datos: crea una migración nueva en `supabase/migrations/`, pruébala en local
  (`npm run db:reset && npm run db:test`) y súbela con `npm run db:push` solo después de fusionar el PR.
- Todo cambio va por rama + PR; la CI y el pipeline de seguridad deben pasar antes de fusionar.
- Las reglas de seguridad obligatorias están en `CLAUDE.md`; los requisitos funcionales, en
  `INSTRUCCIONES.md`.
