# Migrar de Vercel + Supabase a AWS

Guía para cuando la app tenga más usuarios o necesites todo dentro de AWS. No hace falta hoy: Vercel +
Supabase cubren el uso personal en sus planes gratuitos.

## 1. Equivalencias

| Hoy (Vercel + Supabase)                  | En AWS                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| Vercel (Next.js, `proxy.ts`)             | **Amplify Hosting** (soporta Next.js ≥ 15.5.15; `proxy.ts` desde 16.2). Alternativa: contenedor en ECS Fargate o App Runner |
| Supabase Auth (correo + contraseña, TOTP) | **Amazon Cognito** (user pool con MFA TOTP **obligatorio**)                |
| Supabase Postgres + RLS                  | **RDS for PostgreSQL** o **Aurora PostgreSQL** (las políticas RLS se reutilizan) |
| PostgREST (API de Supabase)              | Nada: el servidor de Next.js habla con Postgres directamente (`pg`)        |
| Variables de entorno de Vercel           | **Secrets Manager** / Parameter Store                                      |
| Firewall de Vercel                       | **AWS WAF** (reglas administradas + reglas por tasa en `/login`, `/registro`) |
| Respaldos de Supabase                    | Respaldos automáticos de RDS + PITR (retención 7–35 días) + snapshots       |
| Correo de Supabase / SMTP                | **Amazon SES** (desde Cognito y para avisos)                               |

## 2. Qué cambia en el código (y qué no)

La app se diseñó para este cambio: **solo se reescribe la capa de datos y la de sesión**.

| Se queda igual                                                    | Se reescribe                                                         |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| `app/`, `components/` (páginas, editor, gráficas)                 | `lib/repositories/supabase/*` → `lib/repositories/postgres/*` (mismas interfaces de `lib/repositories/types.ts`) |
| `lib/budget/`, `lib/finance/`, `lib/excel/`, `lib/validation/`    | `lib/repositories/index.ts` (la fábrica `getRepositories`)          |
| Migraciones SQL (tablas, triggers, RPC, RLS) con un pequeño ajuste | `lib/auth/session.ts`, `lib/auth/auth-service.ts`, `lib/auth/mfa.ts` (Cognito) |
| CSP, cabeceras, validación Zod, limitador (su lógica)             | `lib/supabase/*` desaparece; `lib/auth/rate-limit.ts` cambia de cliente y de cabecera de IP |

ESLint ya prohíbe importar `@supabase/*` fuera de esas carpetas, así que el compilador te dirá si algo
se quedó atrás.

## 3. Base de datos (RDS / Aurora)

### 3.1 Reemplazar `auth.uid()` y `auth.jwt()`

Las políticas RLS usan `auth.uid()` y `auth.jwt() ->> 'aal'`, que en Supabase leen el JWT de la
petición. En RDS se crea un esquema `auth` mínimo que lee la misma información de una variable de la
transacción. Así **las migraciones y las políticas no cambian**:

```sql
create schema if not exists auth;

create or replace function auth.jwt() returns jsonb
language sql stable set search_path = ''
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;

create or replace function auth.uid() returns uuid
language sql stable set search_path = ''
as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;

-- Roles: el usuario con el que se conecta la app NO es dueño de las tablas ni tiene BYPASSRLS.
create role authenticated nologin;
create role service_role nologin;            -- solo para el limitador y tareas de admin
create role app_login login password '...';  -- guárdalo en Secrets Manager
grant authenticated to app_login;
```

Crea `auth.users` como tabla mínima (`id uuid primary key, email text, raw_user_meta_data jsonb`)
para que las FKs y el trigger `private.handle_new_user` de las migraciones sigan funcionando.

### 3.2 Cómo consulta la app

Cada petición abre una transacción, cambia al rol `authenticated` y fija los claims **ya verificados**
del token de Cognito:

```ts
await client.query("begin");
await client.query("set local role authenticated");
await client.query("select set_config('request.jwt.claims', $1, true)", [
  JSON.stringify({ sub: user.id, aal: "aal2" }), // sub = id del usuario en tu tabla auth.users
]);
// ... consultas del repositorio ...
await client.query("commit");
```

- `set_config(..., true)` dura solo la transacción: con un pool de conexiones nunca se mezclan usuarios.
- **Nunca** pongas en los claims datos que vengan del navegador: solo lo que devuelve la verificación
  del token (`aws-jwt-verify`) en el servidor.
- `aal = aal2` solo si el user pool tiene MFA **obligatorio** (todas las sesiones de Cognito pasan por
  TOTP). Si algún día lo haces opcional, deriva `aal` del flujo de inicio de sesión, no lo fijes.
- Las RPC (`create_budget`, `import_budget_month`, `reorder_*`, `delete_category`…) se llaman con
  `select public.create_budget($1, $2, $3)`; son SECURITY INVOKER, así que RLS sigue aplicando.

### 3.3 Mover los datos

```bash
# Desde Supabase (pide la contraseña de la BD)
npx supabase db dump --remote -f esquema.sql
npx supabase db dump --remote --data-only --schema public -f datos.sql
```

1. En RDS aplica `supabase/migrations/*` en orden (tras crear el esquema `auth` del paso 3.1).
2. Inserta en `auth.users` los usuarios con el **nuevo** id (o conserva el UUID de Supabase como `sub`
   propio; ver 4.2).
3. Carga `datos.sql`. Comprueba con `select tablename, rowsecurity from pg_tables where schemaname = 'public';`.
4. RDS: cifrado en reposo (KMS), `rds.force_ssl = 1`, sin acceso público, en subredes privadas, y
   respaldos automáticos con PITR.

## 4. Autenticación (Cognito)

### 4.1 Configuración del user pool

- Inicio de sesión con **correo**; verificación de correo obligatoria; correo vía **SES**.
- Contraseña: mínimo **15** caracteres, **sin** reglas de composición (NIST 800-63B rev4). Mantén la
  comprobación de contraseñas filtradas de `lib/auth/password-policy.ts`.
- MFA: **obligatorio**, solo **TOTP** (software token). Sin SMS.
- Activa la protección contra amenazas (_threat protection_) y bloqueo por intentos.
- Callback/redirect URLs exactas (`https://<tu-dominio>/...`), sin comodines.
- Cookies de sesión: `HttpOnly`, `Secure`, `SameSite=Lax`, generadas en el servidor (igual que hoy con
  `@supabase/ssr`).

### 4.2 Migrar los usuarios

- Cognito **no** importa contraseñas (hashes) ni secretos TOTP. Dos opciones:
  - **Trigger de migración de usuarios (Lambda):** en el primer inicio de sesión en Cognito, la Lambda
    valida la contraseña contra Supabase y crea el usuario en Cognito con la misma contraseña. Es
    transparente para el usuario.
  - **Importación CSV:** crea los usuarios sin contraseña; cada uno la restablece por correo.
- En ambos casos, **cada usuario vuelve a registrar su app autenticadora** (TOTP).
- Guarda el UUID de Supabase como atributo personalizado (`custom:legacy_id`) o mapea `sub` de
  Cognito → id existente en una tabla, para no reescribir los `user_id` de los datos.

### 4.3 Alta y baja de usuarios

- El trigger `on_auth_user_created` (perfil + plantilla) se dispara al insertar en `auth.users`: haz ese
  insert desde la Lambda **Post Confirmation** de Cognito.
- "Eliminar cuenta": `AdminDeleteUser` en Cognito + `delete from auth.users where id = $1` (las FKs en
  cascada borran perfil, meses y partidas, como hoy).

## 5. Hosting (Amplify)

1. Conecta el repositorio de GitHub. Rama `main` → producción.
2. Variables: las de la nueva capa (id del user pool, client id, secreto de la BD vía Secrets Manager).
   Nada secreto con prefijo `NEXT_PUBLIC_`.
3. Las cabeceras de seguridad ya salen de `next.config.ts` y la CSP con nonce de `proxy.ts`. Actualiza
   `connect-src` en `lib/security/csp.ts`: sin Supabase, la app solo habla con su propio dominio (y
   el dominio de Cognito si el navegador lo llama directamente).
4. **IP del cliente:** en Vercel, `x-forwarded-for` lo fija la plataforma. Detrás de CloudFront/ALB el
   **primer** valor lo controla el cliente: usa `CloudFront-Viewer-Address` o el valor que añade tu
   último proxy de confianza en `getClientIp()` (`lib/auth/rate-limit.ts`), o el limitador se podría
   saltar.
5. AWS WAF delante (reglas administradas de AWS + regla por tasa para `/login`, `/registro`,
   `/recuperar`). El limitador propio de la app se mantiene como segunda capa.

## 6. Orden recomendado

1. Crear RDS, roles y esquema `auth` (3.1); aplicar migraciones; correr las pruebas pgTAP contra RDS
   (`pg_prove` con las de `supabase/tests/database`, adaptando los helpers de sesión).
2. Implementar `lib/repositories/postgres/*` y correr `tests/integration` contra la nueva capa
   (A no puede ver ni tocar datos de B).
3. Cognito + sesión; probar MFA y recuperación.
4. Desplegar en Amplify con un dominio de pruebas; congelar escrituras (aviso en la app); exportar e
   importar datos; cambiar DNS.
5. Mantener Supabase en solo lectura unas semanas como respaldo y luego borrarlo.
