# Mis Finanzas

Presupuesto mensual personal (previsto vs. real) y educación financiera.
Next.js 16 (App Router) + TypeScript + Tailwind + shadcn/ui · Supabase (PostgreSQL + Auth + RLS).

> Estado: **Fases 1–8 completas y desplegadas en Vercel.** Avance detallado, decisiones y siguientes
> pasos en [`docs/AVANCE.md`](docs/AVANCE.md).

## Requisitos

- Node.js 24 (la versión que usan Vercel y la CI; `engines.node` la fija para que Vercel no salte
  sola a una versión mayor sin probar)
- Docker (solo si quieres una base de datos Supabase **local** para desarrollar y correr las pruebas SQL)

## Instalación

```bash
npm install
cp .env.example .env.local   # luego rellena los valores
```

### Variables de entorno

| Variable                               | Dónde se usa | Descripción                                                                  |
| -------------------------------------- | ------------ | ---------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | cliente      | URL del proyecto (`https://<ref>.supabase.co`)                               |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | cliente      | Publishable key (`sb_publishable_…`) o anon key. Pública: RLS protege datos. |
| `SUPABASE_SECRET_KEY`                  | **servidor** | Secret/service_role key. Salta RLS. Limitador de intentos y eliminar cuenta. **Obligatoria en producción.** |

La app valida estas variables con Zod al arrancar y **se niega a funcionar** si detecta una
llave secreta en una variable pública. Los enlaces de los correos (verificación, recuperación) usan
el _Site URL_ configurado en Supabase, no una variable de la app.

## Base de datos

Migraciones en [`supabase/migrations`](supabase/migrations):

| Archivo                      | Contenido                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `..._schema.sql`             | Tablas, índices, FKs compuestas, `updated_at` automático                                         |
| `..._business_rules.sql`     | Meses cerrados = solo lectura, plantilla por defecto al registrarse, RPC `create_budget`         |
| `..._security.sql`           | RLS en todas las tablas, privilegios mínimos, sin acceso para `anon`, borrado solo lógico         |
| `..._auth_hardening.sql`     | Políticas DELETE explícitas y limitador de intentos (solo `service_role`)                         |
| `..._require_mfa.sql`        | Políticas RESTRICTIVAS: sin sesión AAL2 (contraseña + código) no se accede a ninguna fila         |
| `..._budget_editor.sql`      | Fase 4: RPCs atómicas de reordenar/borrar categoría, guardas de meses borrados, límites anti-abuso |
| `..._reports.sql`            | Fase 5: sumas por mes/categoría e ingresos para el dashboard y el historial (SECURITY INVOKER) |
| `..._fix_account_deletion.sql` | Corrección: eliminar la cuenta funciona siempre (FK de partidas → categorías en cascada)   |
| `..._import.sql`             | Fase 7: RPC `import_budget_month` (importa un mes de forma atómica, SECURITY INVOKER)            |

### Aplicar las migraciones a tu proyecto de Supabase

**Opción A — CLI (recomendada):**

```bash
npx supabase login
npx supabase link --project-ref wuqeqiikbvrewpnsrefs   # te pedirá la contraseña de la BD
npx supabase db push --remote   # sin --remote, la CLI v3 aplica a la BD LOCAL
```

O, equivalente: `npm run db:push` (ya incluye `--remote`).

**Opción B — Panel:** abre _SQL Editor_ y ejecuta los archivos de `supabase/migrations` **en orden**
(los que aún no hayas aplicado).

Comprobación rápida en el SQL Editor (todas las filas deben tener `rowsecurity = true`):

```sql
select tablename, rowsecurity from pg_tables where schemaname = 'public';
```

### Ajustes en el panel de Supabase (producción)

`supabase/config.jsonc` solo configura el entorno local. Para producción hay un script que aplica la
configuración de Auth desde el repositorio (URL del sitio, Redirect URLs exactas, plantillas de
`supabase/templates/`, contraseña mínima de 15, reautenticación, solo Email y TOTP) mediante la API de
administración de Supabase. Por defecto **solo muestra las diferencias**:

```bash
npx supabase login                                               # una vez
npm run auth:config -- https://easy-savings.vercel.app           # ver diferencias
npm run auth:config -- https://easy-savings.vercel.app --aplicar # aplicar
```

> ⚠️ En el **plan gratuito**, Supabase no permite cambiar las plantillas de correo mientras uses su
> correo por defecto (la API responde `entitlement_required`). Configura primero un **SMTP propio**
> (ver más abajo) o usa `--sin-plantillas` para aplicar el resto. Sin las plantillas de la app, la
> recuperación de contraseña no llega a `/actualizar-contrasena`.

Lo que el script no cubre se configura en el panel de tu proyecto:

**Authentication → Sign In / Providers**
- **Email:** activa _Confirm email_ y _Secure password change_. Activa _Secure email change_.
- Desactiva **todos** los demás proveedores (teléfono, OAuth, anónimo).
- **Password:** longitud mínima **15** y **sin** requisitos de caracteres (NIST 800-63B rev4).
  Si tu plan lo permite, activa también _Leaked password protection_ (la app ya revisa
  contraseñas filtradas por su cuenta).

**Authentication → Multi-Factor:** activa **TOTP (App Authenticator)**.

**Authentication → URL Configuration**
- _Site URL_: `http://localhost:3000` (luego tu dominio de producción).
- _Redirect URLs_ (exactas, sin comodines): `http://localhost:3000/auth/confirm` y
  `https://<tu-dominio>/auth/confirm`.

**Authentication → Emails → Templates:** copia el HTML de `supabase/templates/`:
`confirmation.html` → _Confirm signup_, `recovery.html` → _Reset password_,
`email_change.html` → _Change email address_. Los enlaces usan `{{ .TokenHash }}`.

> ⚠️ El correo por defecto de Supabase solo envía a miembros de tu organización y unos pocos por
> hora, y en el plan gratuito no deja usar las plantillas de la app. Configura un SMTP propio en
> _Authentication → Emails → SMTP Settings_.

**SMTP propio** (elige una opción):

- **Sin dominio propio: Gmail dedicado.** Crea una cuenta de Gmail **solo para la app** (no la
  personal: la contraseña de aplicación da acceso a ese buzón). Activa la verificación en dos pasos y
  crea una _contraseña de aplicación_ en <https://myaccount.google.com/apppasswords>. En Supabase:
  host `smtp.gmail.com`, puerto `465`, usuario y remitente = esa cuenta, contraseña = la de
  aplicación (16 letras), nombre del remitente `Mis Finanzas`. Gmail permite ~500 correos/día.
- **Con dominio propio: Resend** (gratis, 3 000 correos/mes). Verifica el dominio (registros SPF y
  DKIM) y usa host `smtp.resend.com`, puerto `465`, usuario `resend`, contraseña = API key de
  Resend, remitente `no-reply@<tu-dominio>`. Mejor entregabilidad y no expone ningún buzón.

La contraseña del SMTP se escribe **solo en el panel de Supabase** (nunca en el repositorio ni en
Vercel). Después aplica las plantillas: `npm run auth:config -- https://<tu-dominio> --aplicar`.

**Project Settings → Data API:** en _Exposed schemas_ deja solo `public` (quita `graphql_public`).

**Advisors → Security Advisor:** ejecútalo tras aplicar las migraciones; no debe quedar ninguna
alerta.

### Desarrollo y pruebas con Supabase local

```bash
npm run db:start   # levanta Postgres + Auth + API en Docker
npm run db:reset   # recrea la BD aplicando todas las migraciones
npm run db:test    # pruebas pgTAP de RLS, reglas de negocio, limitador y editor
npm run test:integration  # A vs B por API real (PostgREST) contra Supabase local
npm run db:types   # regenera lib/db/database.types.ts desde el esquema
npm run db:stop
```

## Scripts

| Comando             | Qué hace                    |
| ------------------- | --------------------------- |
| `npm run dev`       | Servidor de desarrollo      |
| `npm run build`     | Build de producción         |
| `npm run lint`      | ESLint                      |
| `npm run typecheck` | Comprobación de tipos       |
| `npm run format`    | Prettier                    |
| `npm test`          | Pruebas unitarias (Vitest)  |

## Arquitectura

```
app/                     Rutas (App Router)
proxy.ts                 Refresco de sesión + CSP con nonce (antes "middleware")
lib/
  env.ts / env.server.ts Variables de entorno validadas (públicas / solo servidor)
  domain/types.ts        Tipos de dominio (dinero en centavos enteros)
  budget/money.ts        Conversión exacta NUMERIC(12,2) ↔ centavos, parser de montos, formato es-SV
  budget/calculations.ts Fórmulas del Excel (módulo puro, centavos enteros)
  repositories/          ÚNICA capa que accede a datos (interfaces + implementación Supabase)
  supabase/              Clientes de Supabase (navegador, servidor, proxy, admin)
  security/csp.ts        Content-Security-Policy
supabase/
  migrations/            SQL versionado
  tests/database/        Pruebas pgTAP
```

- **Capa de repositorios:** los componentes nunca llaman a Supabase. ESLint prohíbe importar
  `@supabase/*` fuera de `lib/supabase`, `lib/repositories` y `lib/auth`. Para migrar a AWS
  (RDS/Aurora + Cognito) se reescribe solo esa capa.
- **Seguridad en capas:** proxy → verificación de sesión en cada acción/consulta (`getClaims`) →
  RLS + FKs compuestas + triggers en Postgres.
- **Cache Components desactivado:** todas las páginas son privadas y dinámicas, lo que permite una
  CSP estricta con nonce.

## Autenticación

| Ruta                        | Acceso                 | Qué hace                                              |
| --------------------------- | ---------------------- | ----------------------------------------------------- |
| `/login`                    | público                | Inicio de sesión                                      |
| `/registro`                 | público                | Registro con verificación de correo                   |
| `/recuperar`                | público                | Envía enlace de recuperación                          |
| `/auth/confirm`             | público                | Destino de los enlaces de correo (verifica con POST)  |
| `/mfa/configurar`           | sesión sin MFA         | Alta obligatoria de la app autenticadora             |
| `/mfa`                      | sesión con MFA pendiente | Código de la app autenticadora                      |
| `/actualizar-contrasena`    | privado                | Nueva contraseña (cierra las demás sesiones)          |
| `/configuracion/seguridad`  | privado                | Apps autenticadoras de respaldo, cerrar sesión en todo |
| `/configuracion/datos`      | privado                | Importar y exportar Excel/CSV, respaldos              |
| `/exportar`                 | privado (GET)          | Descarga `.xlsx`/`.csv` (`?formato=xlsx\|csv&mes=AAAA-MM`) |

Todo lo demás exige sesión (deniega por defecto). Cada página y Server Action vuelve a verificar
la sesión con `getUser()`; el proxy es solo la primera barrera.

### Probar el flujo en local

1. `npm run db:start` y copia en `.env.local` la URL `http://127.0.0.1:54321`, la
   _Publishable_ y la _Secret_ key que muestra `npx supabase status`.
2. `npm run dev` → abre http://localhost:3000 (te lleva a `/login`).
3. Regístrate. Abre **Mailpit** en http://127.0.0.1:54324 y pulsa el enlace del correo.
4. La app te obligará a configurar la verificación en dos pasos (escanea el QR). Luego prueba
   cerrar sesión y volver a entrar.

### MFA obligatorio

El segundo factor se exige en tres capas: proxy, cada página/Server Action (`requireUser`) y la
base de datos (políticas RLS restrictivas que exigen `aal2` en el JWT). Aunque alguien robe tu
contraseña y llame a la API de Supabase directamente, no verá ningún dato.

**Si pierdes el teléfono:** Supabase no ofrece códigos de respaldo, por eso la app recomienda
registrar una segunda app autenticadora en _Seguridad_. Si aun así pierdes el acceso, como
dueña/o del proyecto puedes borrar el factor desde el **SQL Editor** de Supabase y la app te
pedirá configurarlo de nuevo al entrar:

```sql
delete from auth.mfa_factors
where user_id = (select id from auth.users where email = 'tu-correo@ejemplo.com');
```

Cuando haya más usuarios, este paso debe hacerse solo tras verificar su identidad.

## Editor de presupuesto (Fase 4)

| Ruta                       | Qué hace                                                                 |
| -------------------------- | ------------------------------------------------------------------------ |
| `/presupuesto`             | Lista de meses y formulario "Crear mes" (a partir del anterior o plantilla) |
| `/presupuesto/[año]/[mes]` | Editor del mes: ingresos, 12 categorías plegables, resumen en vivo, notas |

- **Autoguardado:** cada campo se guarda solo ~0.7 s después de dejar de escribir (o al salir
  del campo). El indicador superior muestra _Guardando… / Guardado_ o el error. Si cierras la
  pestaña con cambios pendientes, el navegador te avisa.
- **Crear mes a partir del anterior:** copia categorías, partidas y montos **previstos** del mes
  más reciente anterior; los **reales** quedan en blanco.
- **Cerrar mes:** lo deja en solo lectura (lo aplica la base de datos, no solo la UI). Se puede
  reabrir. Un mes cerrado no se puede eliminar sin reabrirlo.
- **Eliminar mes:** borrado lógico; exige escribir `ELIMINAR`.
- **Categorías:** renombrar, agregar, reordenar y eliminar afectan a **todos** tus meses abiertos y a
  la plantilla; los meses cerrados conservan su historial.
- **Partidas e ingresos:** renombrar, agregar, eliminar (borrado lógico) y reordenar (↑/↓, accesible
  con teclado). Si real > previsto, la fila se resalta en rojo y se anuncia "sobregasto".

Límites anti-abuso (en la BD): 50 categorías, 300 partidas por mes, 30 líneas de ingreso por tipo y
500 partidas de plantilla.

## Dashboard e historial (Fase 5)

| Ruta                          | Qué muestra                                                                 |
| ----------------------------- | --------------------------------------------------------------------------- |
| `/` (`?mes=AAAA-MM` opcional) | Saldo previsto, real y diferencia; "Pagué a mi yo futuro"; previsto vs real por categoría; distribución del gasto real (dona); las 3 categorías con mayor sobregasto |
| `/historial` (`?hasta=AAAA-MM`) | Tendencia de ingresos, gastos y saldo (real o previsto) de 12 meses + tabla por mes |

- Todas las cifras salen de `lib/budget/calculations.ts`; la base de datos solo **suma**
  (`budget_category_totals`, `budget_income_totals`) para no traer miles de partidas.
- Los meses sin presupuesto aparecen como **huecos** en la tendencia, no como 0.
- Colores validados con un script (daltonismo, contraste, modo claro y oscuro por separado).
  Cada gráfica tiene leyenda y una tabla con los datos: la información nunca depende solo del color.
- **Dependencia nueva: Recharts 3.11.3** (licencia MIT, ~72 M descargas/semana, publicada el
  29-nov-2026, sin vulnerabilidades conocidas, sin scripts de instalación). Versión exacta fijada.

## Educación financiera (Fase 6)

| Ruta                     | Qué hace                                                                     |
| ------------------------ | ---------------------------------------------------------------------------- |
| `/educacion` (`?mes=`, `?base=previsto`) | Tasa de ahorro, regla 50/30/20 con mapeo ajustable y consejos automáticos |
| `/educacion/calculadoras` | Fondo de emergencia y costo/tiempo de una deuda (se calculan en el navegador; no se guarda nada) |
| `/educacion/glosario`    | Conceptos básicos (presupuesto, saldo, interés compuesto, fondo de emergencia…) |

- Lógica en módulos puros con pruebas: `lib/finance/` (`rule503020.ts`, `tips.ts`, `emergency.ts`,
  `debt.ts`). La deuda se simula con enteros (centavos y puntos básicos), sin coma flotante.
- **Mapeo 50/30/20:** cada categoría es necesidad, deseo o ahorro (`categories.group_503020`). Se
  cambia en _Aprende → Ajustar qué es necesidad, deseo o ahorro_ y aplica a todos los meses. La
  "tasa de ahorro" y "yo futuro" usan la marca de ahorro de la categoría ("Ahorros o inversiones").
- Los consejos son reglas simples y explicables (sobregasto ≥ 10% y ≥ $1, saldo negativo, tasa de
  ahorro, 50/30/20…). Información educativa, no asesoría financiera.

## Importar y exportar Excel (Fase 7)

En **Ajustes → Datos y Excel** (`/configuracion/datos`), y desde cada mes ("Descargar este mes").

- **Exportar:** `.xlsx` con todos los meses (una hoja por mes, hasta 120) o con uno solo, y `.csv`
  de un mes. Misma estructura que la plantilla: ingresos previstos y reales, saldos, totales y las
  tablas de categorías en dos columnas, con **fórmulas** de Excel (sumas y diferencias) y su valor ya
  calculado.
- **Importar:** cada hoja del `.xlsx` es un mes. El mes se deduce del nombre de la hoja
  ("Diciembre 2025", "dic-25", "2026-01"…) y se puede corregir. Las tablas se reconocen por sus
  encabezados (`Costo previsto`, `Costo real`, `Ingresos mensuales previstos`…), no por posiciones
  fijas, así que sirve tu archivo original y los exportados por la app. Las categorías se asignan
  **por nombre** (sin distinguir mayúsculas ni tildes); las que no existen se crean. Las diferencias,
  subtotales y totales del archivo se ignoran: la app los recalcula.
- Si el mes ya existe, eliges **omitir** o **reemplazar** (con confirmación). Al reemplazar, las filas
  anteriores se borran de forma lógica (siguen en la base de datos). Los meses cerrados no se tocan.

**Seguridad del flujo**

- El archivo se lee **en el navegador** (nunca se sube): solo `.xlsx` (firma ZIP), máx. 5 MB, sin
  fórmulas, macros ni estilos, filas/columnas/hojas acotadas. Al servidor llega cada mes como JSON,
  que se valida con Zod estricto (sin campos extra: un `user_id` o un id de categoría se rechazan) y
  se guarda en una transacción (`import_budget_month`, SECURITY INVOKER: aplica RLS, MFA y límites).
- `serverActions.bodySizeLimit` subió de 64 KB a **256 KB** (no a 1 MB+): como el archivo se procesa
  en el navegador y se envía mes a mes, basta para el peor caso permitido (~120 KB).
- `/exportar` verifica la sesión en el propio handler, rechaza peticiones iniciadas desde otro sitio
  (`Sec-Fetch-Site`), tiene limitador por usuario y responde con `Cache-Control: no-store`.
- **Inyección de fórmulas:** en el `.xlsx` los nombres se escriben siempre como texto; en el `.csv`
  los textos que empiezan por `= + - @` (y tabulador/CR) llevan un apóstrofo delante.
- **Dependencia nueva: SheetJS CE 0.20.3** (`xlsx`), instalada desde su distribución oficial
  `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (NO el paquete `xlsx` del registro npm, que
  quedó en 0.18.5 con vulnerabilidades conocidas). Licencia Apache-2.0, sin dependencias ni scripts
  de instalación, sin `eval` (compatible con la CSP estricta). Corrige CVE-2023-30533 (prototype
  pollution) y CVE-2024-22363 (ReDoS). El lockfile guarda su hash de integridad. Dependabot no
  vigila descargas por URL: revisa <https://cdn.sheetjs.com/> y su aviso de seguridad al actualizar.

### Respaldos

1. **Exportación manual (recomendada para ti):** descarga "todo (.xlsx)" una vez al mes y guárdalo
   en un lugar cifrado. Se puede volver a importar.
2. **Respaldos del proveedor:** los planes de pago de Supabase hacen respaldos diarios (y ofrecen
   recuperación a un punto en el tiempo, PITR, como extra); el plan gratuito no ofrece respaldos
   descargables desde el panel. Revisa la página de precios vigente antes de depender de ellos.
3. **Volcado completo de la base de datos** (administrador):
   `npx supabase db dump --remote -f esquema.sql` y
   `npx supabase db dump --remote --data-only -f datos.sql`. Contiene los datos financieros de
   **todos** los usuarios: guárdalo cifrado y nunca en el repositorio.
4. El borrado de meses, partidas y categorías es lógico (`deleted_at`): se puede recuperar con SQL.

## Despliegue en Vercel (Fase 8)

### 1. Antes del primer despliegue

1. Aplica todas las migraciones a tu proyecto de Supabase (`npm run db:push`, ver arriba) y revisa el
   **Security Advisor**: no debe quedar ninguna alerta.
2. Sube el código a un repositorio **privado** de GitHub (ver comandos abajo). En
   _Settings → Code security_ activa **Dependabot alerts**, **secret scanning** y **push protection**.
3. En _Settings → Branches_ protege `main`: exige que pasen los checks **CI** y **CodeQL** antes de
   fusionar un PR y bloquea los _force push_.

```bash
git add -A
git status            # revisa que NO aparezca .env.local ni ningún volcado .sql de datos
git commit -m "Fases 1-8: app de presupuesto personal"
git branch -M main
git remote add origin git@github.com:<tu-usuario>/finanzas.git
git push -u origin main
```

### 2. Crear el proyecto en Vercel

1. <https://vercel.com/new> → _Import Git Repository_ → elige `finanzas`. Vercel detecta Next.js.
   `vercel.json` ya fija `npm ci` (instalación exacta desde el lockfile) y el build.
2. **Environment Variables** — márcalas **solo para _Production_**:

   | Variable                               | Valor                                                     | Sensible |
   | -------------------------------------- | --------------------------------------------------------- | -------- |
   | `NEXT_PUBLIC_SUPABASE_URL`             | `https://<ref>.supabase.co`                               | no       |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (Project Settings → API Keys)          | no       |
   | `SUPABASE_SECRET_KEY`                  | `sb_secret_…` (crea una **nueva** solo para Vercel)       | **sí** (márcala _Sensitive_) |

   Una llave secreta propia de Vercel se puede revocar sin afectar a tu entorno local.
3. **Settings → Functions → Function Region:** elige la región más cercana a tu proyecto de Supabase
   (la ves en Supabase → Project Settings → General). Cada consulta cruza esa distancia.
4. Pulsa **Deploy**. Anota la URL de producción (`https://<proyecto>.vercel.app` o tu dominio).

**Solo se despliega producción.** `vercel.json` (`ignoreCommand`) omite los despliegues de vista previa
(ramas y PRs, incluidos los de Dependabot): usarían tu base de datos real con código sin revisar, y
sus URLs no están en las Redirect URLs de Supabase. Las ramas se validan con la CI de GitHub. Si algún
día quieres vistas previas, crea un segundo proyecto de Supabase para ellas, deja las variables de
producción solo en _Production_ y mantén activada la _Deployment Protection_ de Vercel.

### 3. Conectar Supabase con la URL de producción

`npm run auth:config -- https://<tu-dominio> --aplicar` (ver "Ajustes en el panel de Supabase") fija:

- _Site URL_: `https://<tu-dominio>` (los correos de verificación y recuperación apuntan aquí).
- _Redirect URLs_ (exacta): `https://<tu-dominio>/auth/confirm`.

Como hay un solo proyecto de Supabase, los correos que pidas desde `npm run dev` también enlazan a
producción. Para probar correos en local usa el Supabase local (Mailpit, `npm run db:start`).

Endurecimiento extra recomendado:

- _Database → Settings → SSL Configuration_: **Enforce SSL**.
- _Database → Settings → Network Restrictions_: limita las conexiones **directas** a Postgres a tu IP
  (la app no las usa: va por la API HTTPS). Ábrelas solo cuando corras `npm run db:push`.
- SMTP propio antes de invitar a otras personas (ver el aviso de arriba).

### 4. Comprobar el despliegue

```bash
# Cabeceras de seguridad (CSP con nonce, HSTS, nosniff, COOP, Permissions-Policy…)
curl -sI https://<tu-dominio>/login | grep -iE "content-security|strict-transport|x-content|referrer|permissions|cross-origin|x-frame|x-powered"
# Sin sesión, todo lo privado redirige a /login (307)
curl -sI https://<tu-dominio>/presupuesto | head -n 3
curl -sI https://<tu-dominio>/exportar | head -n 3
# Sin source maps públicos (debe dar 404)
curl -s https://<tu-dominio>/login | grep -o '/_next/static/chunks/[^"]*\.js' | head -n 1 \
  | xargs -I{} curl -s -o /dev/null -w "%{http_code}\n" "https://<tu-dominio>{}.map"
```

Después, en el navegador: regístrate, confirma el correo, configura el MFA, crea un mes, importa tu
Excel y descarga la exportación. En <https://securityheaders.com> la nota debe ser **A** o superior.

### 5. Dominio propio (opcional)

_Settings → Domains_ en Vercel. Cuando funcione, actualiza _Site URL_ y _Redirect URLs_ en Supabase.
La cabecera HSTS ya incluye `preload`; **no** envíes tu dominio a <https://hstspreload.org> salvo que
**todos** sus subdominios sirvan HTTPS (es difícil de revertir).

### 6. Operación

- **Actualizaciones:** Dependabot abre PRs semanales; los de Next.js/React vienen agrupados. Si la CI
  pasa, fusiónalos: Vercel despliega `main` automáticamente. Revisa
  <https://github.com/vercel/next.js/security> cuando salga un aviso crítico.
- **Revertir:** en Vercel → _Deployments_ → un despliegue anterior → _Promote to Production_
  (las migraciones de BD no se revierten solas: escribe una migración nueva).
- **Firewall:** Vercel aplica protección DDoS en todos los planes. Si ves abuso, activa _Attack
  Challenge Mode_ en _Firewall_. El limitador de la app (por correo e IP real) sigue activo.
- **Logs:** _Vercel → Logs_. La app registra códigos de error, nunca montos, correos ni tokens.

## Migrar a AWS en el futuro

Guía completa en [`docs/MIGRACION-AWS.md`](docs/MIGRACION-AWS.md). Resumen: Vercel → Amplify Hosting,
Supabase Auth → Cognito (MFA TOTP obligatorio), Supabase Postgres → RDS/Aurora PostgreSQL. Solo se
reescriben `lib/repositories/` y `lib/auth/`; las migraciones y las políticas RLS se reutilizan
creando un esquema `auth` mínimo que lee el usuario verificado de la transacción.

## Integración continua

`.github/workflows/ci.yml`: `npm ci`, `npm audit --audit-level=high` (falla con vulnerabilidades altas
o críticas), lint, formato, tipos, pruebas unitarias, build y un job con Supabase local que corre las
pruebas pgTAP y de integración A-vs-B. `codeql.yml`: análisis CodeQL (`security-extended`). Todas las
acciones están fijadas por SHA. En GitHub activa además **secret scanning** y **push protection**
(Settings → Code security).

### Pipeline de seguridad

`.github/workflows/security.yml` corre en cada PR, en cada push a `main`, cada lunes (para detectar
vulnerabilidades nuevas sin cambios de código) y a mano (_Actions → Seguridad → Run workflow_).

| Job            | Herramienta                                  | Qué valida                                                                      |
| -------------- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| `secretos`     | gitleaks                                     | Ningún secreto en **todo** el historial de git                                  |
| `dependencias` | `npm audit` + Dependency Review              | Sin vulnerabilidades altas/críticas; en PRs, ninguna dependencia nueva vulnerable (≥ moderada) ni con licencia GPL/AGPL/SSPL |
| `sast`         | Semgrep (OWASP Top 10, Next.js, React, TS, secretos) | Patrones inseguros en el código (además de CodeQL)                      |
| `workflows`    | zizmor                                       | Los propios workflows: acciones sin fijar, permisos, inyección de plantillas…   |
| `dast`         | `scripts/security-smoke.mjs` + `tests/e2e/password-recovery.mjs` + OWASP ZAP baseline | La app compilada en modo producción contra Supabase local: cabeceras, CSP con nonce, denegación por defecto, bypass del middleware, CORS, source maps, archivos sensibles, enlaces de correo caducados, y el flujo completo de recuperación de contraseña (correo → `/auth/confirm` → MFA → nueva contraseña) |

Los resultados de gitleaks y Semgrep aparecen en _Security → Code scanning_; el informe de ZAP queda
como artefacto del workflow. ZAP falla con **cualquier** alerta, salvo las excepciones revisadas y
justificadas una por una en [`.zap/rules.tsv`](.zap/rules.tsv). En _Settings → Code security_ **no**
actives el _default setup_ de CodeQL: el repositorio usa su propio `codeql.yml` y ambos chocan. **Sí**
activa el _Dependency graph_: la revisión de dependencias de los PRs lo necesita (sin él falla con
`Forbidden`). Junto con el job `base-de-datos` de la CI (RLS: A no puede leer, editar ni
borrar datos de B, por SQL y por API) cubren los controles de `CLAUDE.md`.

Para correr las pruebas dinámicas propias en local, con la app levantada en modo producción **contra
Supabase local** (`npm run db:start`; copia en `.env.production.local` la URL y las llaves de
`npx supabase status`, y bórralo al terminar):

```bash
npm run build && npm start                     # en otra terminal (puerto 3000 = Site URL local)
npm run test:security -- http://localhost:3000 http://127.0.0.1:54321
npm run test:e2e                               # lee .env.production.local
```

**Versiones fijadas a mano** (Dependabot no las actualiza; revísalas cada pocos meses):
`GITLEAKS_VERSION` + `GITLEAKS_SHA256` (de `gitleaks_<v>_checksums.txt` de la release),
`SEMGREP_IMAGE`, `ZAP_IMAGE` (con su digest `@sha256:`, que obtienes con `docker pull` + `docker
image inspect`) y `ZIZMOR_VERSION`, en el bloque `env:` de `security.yml`.

`npm audit signatures` (verificación de firmas del registro) no está en el pipeline: hoy falla por una
respuesta inválida del propio registro de npm para un paquete (`@typescript-eslint/parser`), lo que
dejaría el job siempre en rojo. Pruébalo de nuevo más adelante.

## Cálculos (igual que el Excel)

Toda la lógica vive en [`lib/budget/calculations.ts`](lib/budget/calculations.ts), un módulo puro
que trabaja con **centavos enteros** (sumas exactas, sin coma flotante). Los campos vacíos cuentan
como 0.

| Concepto                   | Fórmula                                         |
| -------------------------- | ----------------------------------------------- |
| Diferencia por partida     | previsto − real (positivo = gasté menos)        |
| Subtotal por categoría     | Σ previsto, Σ real, Σ diferencias               |
| Costo total / diferencia   | Σ categorías · previsto − real                  |
| Saldo previsto / real      | ingresos − costos                               |
| Diferencia de saldo        | saldo real − saldo previsto                     |
| Yo futuro                  | categorías de ahorro (cuentan como salida)      |
| Tasa de ahorro             | ahorros reales / ingresos reales                |

Las pruebas (`npm test`) replican los casos del Excel (1059.65 + 80 = 1139.65; Alimentos −13.57;
Restaurantes +40), un mes completo calculado a mano, casos límite y 200 meses aleatorios que
verifican las identidades contables.
