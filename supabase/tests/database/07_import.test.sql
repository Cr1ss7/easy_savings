-- =============================================================================
-- Fase 7 · Importación de Excel: public.import_budget_month.
-- Definición segura (SECURITY INVOKER, search_path vacío, sin EXECUTE para
-- anon), creación y reemplazo de un mes, montos exactos, resolución de
-- categorías, validación de estructura, atomicidad, reglas de negocio
-- (mes cerrado, límites), aislamiento entre usuarios (RLS) y MFA (AAL2).
-- Todo corre dentro de una transacción con ROLLBACK: no deja datos.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(70);

-- ---------------------------------------------------------------------------
-- Usuarios de prueba (como postgres, igual que lo haría Supabase Auth)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-0000000007aa', 'a7@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000007bb', 'b7@test.local', 'authenticated', 'authenticated');

select set_config('test.a_comida', (select id::text from public.categories
  where user_id = '00000000-0000-0000-0000-0000000007aa' and name = 'Comida'), true);
select set_config('test.a_mascotas', (select id::text from public.categories
  where user_id = '00000000-0000-0000-0000-0000000007aa' and name = 'Mascotas'), true);
select set_config('test.b_comida', (select id::text from public.categories
  where user_id = '00000000-0000-0000-0000-0000000007bb' and name = 'Comida'), true);

-- ---------------------------------------------------------------------------
-- 1-4: definición de la función
-- ---------------------------------------------------------------------------
select is(
  (select prosecdef from pg_proc
   where oid = 'public.import_budget_month(integer, integer, boolean, jsonb, jsonb)'::regprocedure),
  false, 'import_budget_month es SECURITY INVOKER');
select ok(
  (select 'search_path=""' = any(proconfig) from pg_proc
   where oid = 'public.import_budget_month(integer, integer, boolean, jsonb, jsonb)'::regprocedure),
  'import_budget_month fija search_path vacío');
select ok(
  not has_function_privilege('anon',
    'public.import_budget_month(integer, integer, boolean, jsonb, jsonb)', 'execute'),
  'anon no tiene EXECUTE sobre import_budget_month');
select ok(
  has_function_privilege('authenticated',
    'public.import_budget_month(integer, integer, boolean, jsonb, jsonb)', 'execute'),
  'authenticated sí tiene EXECUTE sobre import_budget_month');

-- ---------------------------------------------------------------------------
-- 5: token sin usuario (sin "sub")
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated", "aal": "aal2"}', true);
select throws_ok(
  $$ select import_budget_month(2026, 1, false, '{"planned": [], "actual": []}', '[]') $$,
  '42501', null, 'Sin usuario: no se puede importar');

-- ---------------------------------------------------------------------------
-- 6-16: como usuaria A, importa un mes nuevo
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000007aa", "role": "authenticated", "aal": "aal2"}', true);

select set_config('test.max_sort',
  (select max(sort_order)::text from categories where deleted_at is null), true);
select set_config('test.live_categories',
  (select count(*)::text from categories where deleted_at is null), true);

-- Comida por id; "MASCOTAS" sin id (coincide con Mascotas sin distinguir
-- mayúsculas); "Viajes" sin la clave id (categoría nueva).
select set_config('test.jan', import_budget_month(2026, 1, false,
  '{"planned": [{"name": "Ingreso 1", "amount": "1059.65"},
                {"name": "Ingresos adicionales", "amount": "80.00"}],
    "actual":  [{"name": "Ingreso 1", "amount": null}]}',
  jsonb_build_array(
    jsonb_build_object('id', current_setting('test.a_comida'), 'name', 'Comida', 'items',
      '[{"name": "Alimentos", "planned": "50.00", "actual": "63.57"},
        {"name": "Restaurantes o salidas", "planned": "80.00", "actual": "40.00"}]'::jsonb),
    jsonb_build_object('id', null, 'name', 'MASCOTAS', 'items',
      '[{"name": "Veterinario", "planned": "-1.50", "actual": null}]'::jsonb),
    jsonb_build_object('name', 'Viajes', 'items',
      '[{"name": "Pasajes", "planned": "9999999999.99", "actual": "0.00"}]'::jsonb)
  ))::text, true);

select is(
  (select year || '-' || month || ':' || status from budgets
   where id = current_setting('test.jan')::uuid),
  '2026-1:open', 'Importar: crea el mes (abierto)');
select is(
  array(select kind::text || ':' || name || ':' || sort_order || ':' || coalesce(amount::text, '-')
        from income_items where budget_id = current_setting('test.jan')::uuid
        order by kind::text desc, sort_order),
  array['planned:Ingreso 1:0:1059.65', 'planned:Ingresos adicionales:1:80.00',
        'actual:Ingreso 1:0:-'],
  'Importar: líneas de ingreso con sort_order 0..n-1 y montos exactos');
select is(
  array(select c.name || '/' || i.name || ':' || i.sort_order || ':'
               || coalesce(i.planned_amount::text, '-') || ':' || coalesce(i.actual_amount::text, '-')
        from budget_items i join categories c on c.id = i.category_id
        where i.budget_id = current_setting('test.jan')::uuid
        order by c.sort_order, i.sort_order),
  array['Comida/Alimentos:0:50.00:63.57', 'Comida/Restaurantes o salidas:1:80.00:40.00',
        'Mascotas/Veterinario:0:-1.50:-', 'Viajes/Pasajes:0:9999999999.99:0.00'],
  'Importar: partidas con su categoría, orden y montos');
select is(
  (select actual_amount from budget_items
   where budget_id = current_setting('test.jan')::uuid and name = 'Alimentos'),
  63.57::numeric, 'Importar: 63.57 se guarda exacto');
select is(
  (select category_id::text from budget_items
   where budget_id = current_setting('test.jan')::uuid and name = 'Alimentos'),
  current_setting('test.a_comida'), 'Importar: usa la categoría existente indicada por id');
select is(
  (select category_id::text from budget_items
   where budget_id = current_setting('test.jan')::uuid and name = 'Veterinario'),
  current_setting('test.a_mascotas'),
  'Importar: sin id, reutiliza la categoría con el mismo nombre (sin mayúsculas)');
select is((select count(*)::int from categories where lower(name) = 'mascotas'), 1,
  'Importar: no duplica la categoría existente');
select is((select sort_order from categories where name = 'Viajes'),
  current_setting('test.max_sort')::int + 1,
  'Importar: una categoría nueva se crea al final de la lista');
select is((select count(*)::int from categories where deleted_at is null),
  current_setting('test.live_categories')::int + 1, 'Importar: solo se creó una categoría');
select is(
  (select count(*)::int from budget_items
   where budget_id = current_setting('test.jan')::uuid
     and user_id <> '00000000-0000-0000-0000-0000000007aa'),
  0, 'Importar: el user_id sale de la sesión');
select is((select count(*)::int from budgets where deleted_at is null), 1,
  'Importar: A tiene un solo mes');

-- ---------------------------------------------------------------------------
-- 17-19: categorías ajenas, conflicto e ids inválidos
-- ---------------------------------------------------------------------------
select throws_ok(
  format($f$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
    jsonb_build_array(jsonb_build_object('id', %L, 'name', 'Comida', 'items', '[]'::jsonb))) $f$,
    current_setting('test.b_comida')),
  'P0002', null, 'Importar: rechaza una categoría de otro usuario');
select throws_ok(
  $$ select import_budget_month(2026, 1, false, '{"planned": [], "actual": []}', '[]') $$,
  '23505', null, 'Importar: el mes ya existe y no se pidió reemplazar → conflicto');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"id": "no-es-un-uuid", "name": "X", "items": []}]') $$,
  '22P02', null, 'Importar: un id que no es uuid se rechaza');

-- ---------------------------------------------------------------------------
-- 20-23: periodo inválido
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select import_budget_month(1999, 1, false, '{"planned": [], "actual": []}', '[]') $$,
  '22023', null, 'Periodo: año 1999');
select throws_ok(
  $$ select import_budget_month(2101, 1, false, '{"planned": [], "actual": []}', '[]') $$,
  '22023', null, 'Periodo: año 2101');
select throws_ok(
  $$ select import_budget_month(2026, 0, false, '{"planned": [], "actual": []}', '[]') $$,
  '22023', null, 'Periodo: mes 0');
select throws_ok(
  $$ select import_budget_month(2026, 13, false, '{"planned": [], "actual": []}', '[]') $$,
  '22023', null, 'Periodo: mes 13');

-- ---------------------------------------------------------------------------
-- 24-41: estructura inválida
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '[]', '[]') $$,
  '22023', null, 'Estructura: p_income no es un objeto');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, null, '[]') $$,
  '22023', null, 'Estructura: p_income nulo');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": []}', '[]') $$,
  '22023', null, 'Estructura: falta el arreglo de ingresos reales');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": {}, "actual": []}', '[]') $$,
  '22023', null, 'Estructura: los ingresos previstos no son un arreglo');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}', '{}') $$,
  '22023', null, 'Estructura: p_categories no es un arreglo');
select throws_ok(
  $$ select import_budget_month(2026, 2, null, '{"planned": [], "actual": []}', '[]') $$,
  '22023', null, 'Estructura: p_replace nulo');
select throws_ok(
  $$ select import_budget_month(2026, 2, false,
       (select jsonb_build_object(
                 'planned', jsonb_agg(jsonb_build_object('name', 'L' || g, 'amount', null)),
                 'actual', '[]'::jsonb)
        from generate_series(1, 31) g),
       '[]') $$,
  '22023', null, 'Estructura: más de 30 líneas de ingreso');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       (select jsonb_agg(jsonb_build_object('name', 'C' || g, 'items', '[]'::jsonb))
        from generate_series(1, 51) g)) $$,
  '22023', null, 'Estructura: más de 50 categorías');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       (select jsonb_agg(jsonb_build_object('name', 'C' || c, 'items',
                 (select jsonb_agg(jsonb_build_object('name', 'P' || i, 'planned', null,
                                                      'actual', null))
                  from generate_series(1, 151) i)))
        from generate_series(1, 2) c)) $$,
  '22023', null, 'Estructura: más de 300 partidas en total');
select throws_ok(
  $$ select import_budget_month(2026, 2, false,
       '{"planned": [{"name": "Sueldo", "amount": 12.5}], "actual": []}', '[]') $$,
  '22023', null, 'Montos: un ingreso como número (no texto) se rechaza');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"name": "X", "items": [{"name": "p", "planned": 12, "actual": null}]}]') $$,
  '22023', null, 'Montos: una partida con monto numérico se rechaza');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"name": "X", "items": [{"name": "p", "planned": null, "actual": "1.005"}]}]') $$,
  '22023', null, 'Montos: 3 decimales se rechazan');
select throws_ok(
  $$ select import_budget_month(2026, 2, false,
       '{"planned": [{"name": "Sueldo", "amount": "12345678901.00"}], "actual": []}', '[]') $$,
  '22023', null, 'Montos: más de 10 dígitos enteros se rechazan');
select throws_ok(
  $$ select import_budget_month(2026, 2, false,
       '{"planned": [], "actual": [{"name": "Sueldo", "amount": "12"}]}', '[]') $$,
  '22023', null, 'Montos: sin los 2 decimales se rechaza');
select throws_ok(
  $$ select import_budget_month(2026, 2, false,
       '{"planned": [], "actual": [{"name": "Sueldo", "amount": "1e3"}]}', '[]') $$,
  '22023', null, 'Montos: notación científica se rechaza');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"items": []}]') $$,
  '22023', null, 'Estructura: categoría sin nombre');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"id": 5, "name": "X", "items": []}]') $$,
  '22023', null, 'Estructura: id de categoría numérico');
select throws_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"name": "X", "items": [{"planned": null, "actual": null}]}]') $$,
  '22023', null, 'Estructura: partida sin nombre');

-- ---------------------------------------------------------------------------
-- 42-45: atomicidad — un fallo a mitad de camino no deja nada
-- ---------------------------------------------------------------------------
select throws_ok(
  format($f$ select import_budget_month(2026, 3, false,
    '{"planned": [{"name": "Ingreso atómico", "amount": "1.00"}], "actual": []}',
    jsonb_build_array(
      jsonb_build_object('name', 'Categoría atómica', 'items',
        '[{"name": "Partida atómica", "planned": "1.00", "actual": null}]'::jsonb),
      jsonb_build_object('id', %L, 'name', 'Comida', 'items', '[]'::jsonb))) $f$,
    current_setting('test.b_comida')),
  'P0002', null, 'Atomicidad: la segunda categoría es de otro usuario');
select is((select count(*)::int from budgets where year = 2026 and month = 3), 0,
  'Atomicidad: no se creó el mes');
select is((select count(*)::int from categories where name = 'Categoría atómica'), 0,
  'Atomicidad: no se creó la categoría');
select is(
  (select count(*)::int from budget_items where name = 'Partida atómica')
  + (select count(*)::int from income_items where name = 'Ingreso atómico'),
  0, 'Atomicidad: no quedaron partidas ni ingresos');

-- ---------------------------------------------------------------------------
-- 46-47: límite de categorías (BC002) también al importar
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select import_budget_month(2026, 4, false, '{"planned": [], "actual": []}',
       (select jsonb_agg(jsonb_build_object('name', 'Nueva ' || g, 'items', '[]'::jsonb))
        from generate_series(1, 50 - (select count(*)::int from categories
                                      where deleted_at is null) + 1) g)) $$,
  'BC002', null, 'Límites: importar más categorías de las permitidas se rechaza');
select is((select count(*)::int from categories where deleted_at is null),
  current_setting('test.live_categories')::int + 1,
  'Límites: tras el rechazo no quedó ninguna categoría nueva');

-- ---------------------------------------------------------------------------
-- 48-54: reemplazar un mes existente
-- ---------------------------------------------------------------------------
select set_config('test.old_items',
  array(select id from budget_items
        where budget_id = current_setting('test.jan')::uuid and deleted_at is null)::text, true);
select set_config('test.old_income',
  array(select id from income_items
        where budget_id = current_setting('test.jan')::uuid and deleted_at is null)::text, true);

select is(
  import_budget_month(2026, 1, true,
    '{"planned": [{"name": "Sueldo nuevo", "amount": "2000.00"}], "actual": []}',
    '[{"id": null, "name": "viajes",
       "items": [{"name": "Hotel", "planned": "120.00", "actual": "130.25"}]}]'),
  current_setting('test.jan')::uuid, 'Reemplazar: reutiliza el mismo mes');
select is(
  array(select name || ':' || planned_amount || ':' || actual_amount from budget_items
        where budget_id = current_setting('test.jan')::uuid and deleted_at is null),
  array['Hotel:120.00:130.25'], 'Reemplazar: quedan solo las partidas importadas');
select is(
  array(select kind::text || ':' || name || ':' || sort_order || ':' || amount from income_items
        where budget_id = current_setting('test.jan')::uuid and deleted_at is null),
  array['planned:Sueldo nuevo:0:2000.00'], 'Reemplazar: quedan solo los ingresos importados');
select is((select count(*)::int from categories where lower(name) = 'viajes'), 1,
  'Reemplazar: "viajes" reutiliza la categoría Viajes');
select is(
  (select count(*)::int from budget_items
   where id = any(current_setting('test.old_items')::uuid[]) and deleted_at is not null),
  4, 'Reemplazar: las partidas anteriores se borran lógicamente (siguen en la tabla)');
select is(
  (select count(*)::int from income_items
   where id = any(current_setting('test.old_income')::uuid[]) and deleted_at is not null),
  3, 'Reemplazar: los ingresos anteriores se borran lógicamente (siguen en la tabla)');
select is((select count(*)::int from budgets where year = 2026 and month = 1), 1,
  'Reemplazar: no se crea un segundo mes');

-- ---------------------------------------------------------------------------
-- 55-56: un mes cerrado no se reemplaza (BC001)
-- ---------------------------------------------------------------------------
update budgets set status = 'closed' where id = current_setting('test.jan')::uuid;
select throws_ok(
  $$ select import_budget_month(2026, 1, true, '{"planned": [], "actual": []}', '[]') $$,
  'BC001', null, 'Mes cerrado: no se puede reemplazar');
select is(
  (select count(*)::int from budget_items
   where budget_id = current_setting('test.jan')::uuid and deleted_at is null),
  1, 'Mes cerrado: sus partidas no cambiaron');

-- ---------------------------------------------------------------------------
-- 57-58: MFA — una sesión AAL1 no puede importar
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000007aa", "role": "authenticated", "aal": "aal1"}', true);
select throws_ok(
  $$ select import_budget_month(2026, 5, false, '{"planned": [], "actual": []}', '[]') $$,
  '42501', null, 'AAL1: no puede importar un mes');
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000007aa", "role": "authenticated"}', true);
select throws_ok(
  $$ select import_budget_month(2026, 5, false, '{"planned": [], "actual": []}', '[]') $$,
  '42501', null, 'Sin aal: no puede importar un mes');

-- ---------------------------------------------------------------------------
-- 59-66: como usuario B
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000007bb", "role": "authenticated", "aal": "aal2"}', true);

select is((select count(*)::int from budgets where id = current_setting('test.jan')::uuid), 0,
  'RLS: B no ve el mes importado por A');
select is(
  (select count(*)::int from budget_items where budget_id = current_setting('test.jan')::uuid),
  0, 'RLS: B no ve las partidas importadas por A');
select is(
  (select count(*)::int from income_items where budget_id = current_setting('test.jan')::uuid),
  0, 'RLS: B no ve los ingresos importados por A');
select is((select count(*)::int from categories where name = 'Viajes'), 0,
  'RLS: B no ve la categoría creada por la importación de A');
select throws_ok(
  format($f$ select import_budget_month(2026, 1, false, '{"planned": [], "actual": []}',
    jsonb_build_array(jsonb_build_object('id', %L, 'name', 'Comida', 'items',
      '[{"name": "Intruso", "planned": "1.00", "actual": null}]'::jsonb))) $f$,
    current_setting('test.a_comida')),
  'P0002', null, 'B no puede importar partidas en una categoría de A');
select lives_ok(
  $$ select import_budget_month(2026, 1, true, '{"planned": [], "actual": []}', '[]') $$,
  'B: reemplazar 2026-01 crea SU propio mes (el de A, cerrado, no se toca)');
select lives_ok(
  $$ select import_budget_month(2026, 2, false, '{"planned": [], "actual": []}',
       '[{"name": "comida", "items": [{"name": "Pan", "planned": "1.00", "actual": null}]}]') $$,
  'B importa su propio mes (independiente del de A)');
select is(
  (select c.id::text from budget_items i join categories c on c.id = i.category_id
   where i.name = 'Pan'),
  current_setting('test.b_comida'), 'B: "comida" se resuelve a SU categoría Comida');

-- ---------------------------------------------------------------------------
-- 67-69: los datos de A quedaron intactos (como postgres, sin RLS)
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select count(*)::int from public.budget_items
   where budget_id = current_setting('test.jan')::uuid and deleted_at is null),
  1, 'A sigue teniendo su partida importada');
select is(
  (select count(*)::int from public.budget_items
   where category_id = current_setting('test.a_comida')::uuid
     and user_id = '00000000-0000-0000-0000-0000000007bb'),
  0, 'Ninguna partida de B quedó en una categoría de A');
select is(
  (select count(*)::int from public.budgets
   where user_id = '00000000-0000-0000-0000-0000000007bb'),
  2, 'B tiene solo sus dos meses importados');

-- ---------------------------------------------------------------------------
-- 70: sin sesión (anon)
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select throws_ok(
  $$ select import_budget_month(2026, 6, false, '{"planned": [], "actual": []}', '[]') $$,
  '42501', null, 'anon: no puede ejecutar import_budget_month');

select * from finish();
rollback;
