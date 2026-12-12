-- =============================================================================
-- Fase 5 · Dashboard e historial: funciones de totales
--   public.budget_category_totals(uuid[])  y  public.budget_income_totals(uuid[])
-- Sumas exactas (texto decimal), exclusión de partidas/ingresos/meses borrados,
-- límite de 24 meses, aislamiento entre usuarios (A vs B), AAL1, sin sesión
-- (anon) y sin `sub` en el JWT, y catálogo (SECURITY INVOKER + search_path '').
-- Todo corre dentro de una transacción con ROLLBACK: no deja datos.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(42);

-- ---------------------------------------------------------------------------
-- Usuarios de prueba (como postgres, igual que lo haría Supabase Auth)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-0000000005aa', 'a5@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000005bb', 'b5@test.local', 'authenticated', 'authenticated');

-- ---------------------------------------------------------------------------
-- Como usuaria A (AAL2): tres meses con montos conocidos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000005aa", "role": "authenticated", "aal": "aal2"}', true);

select set_config('test.oct', create_budget(2026, 10)::text, true);
select set_config('test.nov', create_budget(2026, 11)::text, true);
select set_config('test.dec', create_budget(2026, 12)::text, true);
select set_config('test.comida', (select id::text from categories where name = 'Comida'), true);
select set_config('test.entretenimiento',
  (select id::text from categories where name = 'Entretenimiento'), true);
select set_config('test.legal', (select id::text from categories where name = 'Legal'), true);

-- Diciembre: Comida = Alimentos (50 / 63.57) + Restaurantes (80 / 40) + Otros (en blanco).
update budget_items set planned_amount = 50, actual_amount = 63.57
where budget_id = current_setting('test.dec')::uuid and name = 'Alimentos';
update budget_items set planned_amount = 80, actual_amount = 40
where budget_id = current_setting('test.dec')::uuid and name = 'Restaurantes o salidas';
update budget_items set planned_amount = 10, actual_amount = 5.25
where budget_id = current_setting('test.dec')::uuid and name = 'Cine';
-- Ingresos de diciembre: previstos 1059.65 + 80, real 1000.01.
update income_items set amount = 1059.65
where budget_id = current_setting('test.dec')::uuid and kind = 'planned' and name = 'Ingreso 1';
update income_items set amount = 80
where budget_id = current_setting('test.dec')::uuid and kind = 'planned'
  and name = 'Ingresos adicionales';
update income_items set amount = 1000.01
where budget_id = current_setting('test.dec')::uuid and kind = 'actual' and name = 'Ingreso 1';

-- Noviembre: Alimentos 20 / 25.50; ingreso previsto 900; reales en blanco.
update budget_items set planned_amount = 20, actual_amount = 25.50
where budget_id = current_setting('test.nov')::uuid and name = 'Alimentos';
update income_items set amount = 900
where budget_id = current_setting('test.nov')::uuid and kind = 'planned' and name = 'Ingreso 1';

-- Octubre: se borrará lógicamente más adelante.
update budget_items set planned_amount = 777, actual_amount = 777
where budget_id = current_setting('test.oct')::uuid and name = 'Alimentos';
update income_items set amount = 777
where budget_id = current_setting('test.oct')::uuid and kind = 'planned' and name = 'Ingreso 1';

-- Partida e ingreso extra en diciembre que se borrarán lógicamente.
insert into budget_items (budget_id, category_id, user_id, name, planned_amount, actual_amount)
values (current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
        '00000000-0000-0000-0000-0000000005aa', 'Café', 999, 999);
insert into income_items (budget_id, user_id, kind, name, amount)
values (current_setting('test.dec')::uuid, '00000000-0000-0000-0000-0000000005aa',
        'planned', 'Bono', 500);

-- ---------------------------------------------------------------------------
-- 1-9: sumas exactas por (mes, categoría) y por (mes, tipo de ingreso)
-- ---------------------------------------------------------------------------
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.dec')::uuid])
   where category_id = current_setting('test.comida')::uuid),
  '1129.00|1102.57', 'category_totals: Comida incluye la partida extra mientras está viva');
select is(
  (select total from budget_income_totals(array[current_setting('test.dec')::uuid])
   where kind = 'planned'),
  '1639.65', 'income_totals: previsto incluye el ingreso extra mientras está vivo');

-- Borrado lógico de la partida y del ingreso extra.
update budget_items set deleted_at = now()
where budget_id = current_setting('test.dec')::uuid and name = 'Café';
update income_items set deleted_at = now()
where budget_id = current_setting('test.dec')::uuid and name = 'Bono';

select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.dec')::uuid])
   where category_id = current_setting('test.comida')::uuid),
  '130.00|103.57', 'category_totals: suma exacta de Comida y excluye partidas borradas');
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.dec')::uuid])
   where category_id = current_setting('test.entretenimiento')::uuid),
  '10.00|5.25', 'category_totals: suma exacta de Entretenimiento');
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.dec')::uuid])
   where category_id = current_setting('test.legal')::uuid),
  '0|0', 'category_totals: una categoría con montos en blanco suma 0');
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.dec')::uuid])),
  12, 'category_totals: una fila por categoría del mes');
select is(
  (select total from budget_income_totals(array[current_setting('test.dec')::uuid])
   where kind = 'planned'),
  '1139.65', 'income_totals: previsto exacto y excluye ingresos borrados');
select is(
  (select total from budget_income_totals(array[current_setting('test.dec')::uuid])
   where kind = 'actual'),
  '1000.01', 'income_totals: real exacto');
select is(
  array(select budget_id || ':' || kind || ':' || total
        from budget_income_totals(array[current_setting('test.nov')::uuid,
                                        current_setting('test.dec')::uuid])
        order by 1),
  (select array_agg(x order by x) from unnest(array[
     current_setting('test.nov') || ':planned:900.00',
     current_setting('test.nov') || ':actual:0',
     current_setting('test.dec') || ':planned:1139.65',
     current_setting('test.dec') || ':actual:1000.01']) x),
  'income_totals: varios meses en una llamada, agrupado por (mes, tipo)');

-- ---------------------------------------------------------------------------
-- 10-12: varios meses en una llamada (categorías)
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.nov')::uuid,
                                     current_setting('test.dec')::uuid])),
  24, 'category_totals: dos meses → 24 filas (mes, categoría)');
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.nov')::uuid,
                                     current_setting('test.dec')::uuid])
   where budget_id = current_setting('test.nov')::uuid
     and category_id = current_setting('test.comida')::uuid),
  '20.00|25.50', 'category_totals: noviembre no se mezcla con diciembre');
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.nov')::uuid,
                                     current_setting('test.dec')::uuid])
   where budget_id = current_setting('test.dec')::uuid
     and category_id = current_setting('test.comida')::uuid),
  '130.00|103.57', 'category_totals: diciembre no se mezcla con noviembre');

-- ---------------------------------------------------------------------------
-- 13-17: mes borrado lógicamente
-- ---------------------------------------------------------------------------
select is(
  (select planned || '|' || actual
   from budget_category_totals(array[current_setting('test.oct')::uuid])
   where category_id = current_setting('test.comida')::uuid),
  '777.00|777.00', 'category_totals: octubre se ve mientras no está borrado');

update budgets set deleted_at = now() where id = current_setting('test.oct')::uuid;

select is_empty(
  $$ select * from budget_category_totals(array[current_setting('test.oct')::uuid]) $$,
  'category_totals: excluye un mes borrado lógicamente');
select is_empty(
  $$ select * from budget_income_totals(array[current_setting('test.oct')::uuid]) $$,
  'income_totals: excluye un mes borrado lógicamente');
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.oct')::uuid,
                                     current_setting('test.dec')::uuid])
   where budget_id = current_setting('test.oct')::uuid),
  0, 'category_totals: mezclado con un mes vivo, el borrado sigue sin aparecer');
select is_empty(
  $$ select * from budget_category_totals(array['00000000-0000-0000-0000-00000000dead'::uuid]) $$,
  'category_totals: un id inexistente no devuelve filas');

-- ---------------------------------------------------------------------------
-- 18-23: límites de entrada (máx. 24 meses, sin null)
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select * from budget_category_totals(array(select gen_random_uuid() from generate_series(1, 24))) $$,
  'category_totals: acepta 24 ids');
select throws_ok(
  $$ select * from budget_category_totals(array(select gen_random_uuid() from generate_series(1, 25))) $$,
  '22023', null, 'category_totals: rechaza 25 ids');
select throws_ok(
  $$ select * from budget_income_totals(array(select gen_random_uuid() from generate_series(1, 25))) $$,
  '22023', null, 'income_totals: rechaza 25 ids');
select throws_ok(
  $$ select * from budget_category_totals(null) $$,
  '22023', null, 'category_totals: rechaza null');
select throws_ok(
  $$ select * from budget_income_totals(null) $$,
  '22023', null, 'income_totals: rechaza null');
select lives_ok(
  $$ select * from budget_income_totals(array(select gen_random_uuid() from generate_series(1, 24))) $$,
  'income_totals: acepta 24 ids');

-- ---------------------------------------------------------------------------
-- 24-25: misma usuaria A con sesión AAL1 (sin segundo factor): nada
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000005aa", "role": "authenticated", "aal": "aal1"}', true);

select is_empty(
  $$ select * from budget_category_totals(array[current_setting('test.nov')::uuid,
                                                current_setting('test.dec')::uuid]) $$,
  'AAL1: category_totals no devuelve filas (políticas restrictivas)');
select is_empty(
  $$ select * from budget_income_totals(array[current_setting('test.nov')::uuid,
                                              current_setting('test.dec')::uuid]) $$,
  'AAL1: income_totals no devuelve filas (políticas restrictivas)');

-- ---------------------------------------------------------------------------
-- 26-31: como usuario B (AAL2), con los ids de A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000005bb", "role": "authenticated", "aal": "aal2"}', true);
select set_config('test.b_dec', create_budget(2026, 12)::text, true);

select is_empty(
  $$ select * from budget_category_totals(array[current_setting('test.nov')::uuid,
                                                current_setting('test.dec')::uuid]) $$,
  'B no ve los totales por categoría de A');
select is_empty(
  $$ select * from budget_income_totals(array[current_setting('test.nov')::uuid,
                                              current_setting('test.dec')::uuid]) $$,
  'B no ve los totales de ingresos de A');
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.dec')::uuid,
                                     current_setting('test.b_dec')::uuid])
   where budget_id <> current_setting('test.b_dec')::uuid),
  0, 'B mezclando sus ids con los de A: solo recibe filas de su propio mes');
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.dec')::uuid,
                                     current_setting('test.b_dec')::uuid])
   where budget_id = current_setting('test.b_dec')::uuid),
  12, 'B sí ve los totales de su propio mes');
select is(
  (select count(*)::int
   from budget_income_totals(array[current_setting('test.dec')::uuid,
                                   current_setting('test.b_dec')::uuid])
   where budget_id <> current_setting('test.b_dec')::uuid),
  0, 'B mezclando sus ids con los de A: solo recibe ingresos de su propio mes');
select is(
  (select count(*)::int
   from budget_category_totals(array[current_setting('test.dec')::uuid])
   where category_id = current_setting('test.comida')::uuid),
  0, 'B no obtiene la categoría de A ni con su id exacto');

-- ---------------------------------------------------------------------------
-- 32-33: authenticated con JWT sin `sub` (auth.uid() null) → 42501
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "authenticated", "aal": "aal2"}', true);

select throws_ok(
  $$ select * from budget_category_totals(array[current_setting('test.dec')::uuid]) $$,
  '42501', null, 'Sin sub: category_totals exige sesión');
select throws_ok(
  $$ select * from budget_income_totals(array[current_setting('test.dec')::uuid]) $$,
  '42501', null, 'Sin sub: income_totals exige sesión');

-- ---------------------------------------------------------------------------
-- 34-35: como anon (sin sesión): sin permiso de ejecución
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select * from budget_category_totals(array[current_setting('test.dec')::uuid]) $$,
  '42501', null, 'anon: no puede ejecutar budget_category_totals');
select throws_ok(
  $$ select * from budget_income_totals(array[current_setting('test.dec')::uuid]) $$,
  '42501', null, 'anon: no puede ejecutar budget_income_totals');

-- ---------------------------------------------------------------------------
-- 36-42: catálogo y privilegios
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and p.proname in ('budget_category_totals', 'budget_income_totals')),
  0, 'Las funciones de totales no son SECURITY DEFINER');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('budget_category_totals', 'budget_income_totals')
     and coalesce(p.proconfig @> array['search_path=""'], false)),
  2, 'Las funciones de totales fijan search_path vacío');
select ok(
  not has_function_privilege('anon', 'public.budget_category_totals(uuid[])', 'execute'),
  'anon no tiene EXECUTE sobre budget_category_totals');
select ok(
  not has_function_privilege('anon', 'public.budget_income_totals(uuid[])', 'execute'),
  'anon no tiene EXECUTE sobre budget_income_totals');
select ok(
  has_function_privilege('authenticated', 'public.budget_category_totals(uuid[])', 'execute'),
  'authenticated tiene EXECUTE sobre budget_category_totals');
select ok(
  has_function_privilege('authenticated', 'public.budget_income_totals(uuid[])', 'execute'),
  'authenticated tiene EXECUTE sobre budget_income_totals');
select is(
  (select count(*)::int from information_schema.routine_privileges
   where routine_schema = 'public'
     and routine_name in ('budget_category_totals', 'budget_income_totals')
     and grantee = 'PUBLIC'),
  0, 'PUBLIC no tiene privilegios sobre las funciones de totales');

select * from finish();
rollback;
