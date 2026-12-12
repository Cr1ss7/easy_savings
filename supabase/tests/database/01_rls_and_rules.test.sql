-- =============================================================================
-- Pruebas de seguridad (RLS/privilegios) y reglas de negocio.
-- Ejecutar con:  npx supabase test db
-- Todo corre dentro de una transacción con ROLLBACK: no deja datos.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(31);

-- ---------------------------------------------------------------------------
-- Usuarios de prueba (como postgres, igual que lo haría Supabase Auth)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000000aa', 'a@test.local', 'authenticated', 'authenticated',
   '{"full_name": "Usuaria A"}'),
  ('00000000-0000-0000-0000-0000000000bb', 'b@test.local', 'authenticated', 'authenticated', '{}');

-- 1-5: trigger de alta
select is((select full_name from profiles where id = '00000000-0000-0000-0000-0000000000aa'),
          'Usuaria A', 'Alta: crea el perfil con el nombre');
select is((select currency from profiles where id = '00000000-0000-0000-0000-0000000000aa'),
          'USD', 'Alta: moneda por defecto USD');
select is((select count(*)::int from categories where user_id = '00000000-0000-0000-0000-0000000000aa'),
          12, 'Alta: crea las 12 categorías');
select is((select count(*)::int from template_items where user_id = '00000000-0000-0000-0000-0000000000aa'),
          57, 'Alta: crea las 57 partidas de la plantilla');
select is((select count(*)::int from categories where is_savings
           and user_id in ('00000000-0000-0000-0000-0000000000aa',
                           '00000000-0000-0000-0000-0000000000bb')),
          2, 'Alta: "Ahorros o inversiones" marcada como ahorro (1 por usuario)');

-- ---------------------------------------------------------------------------
-- Como usuaria A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000aa", "role": "authenticated", "aal": "aal2"}', true);

-- 6-8: crear mes desde plantilla
select set_config('test.dec', create_budget(2026, 12)::text, true);
select is((select count(*)::int from income_items where budget_id = current_setting('test.dec')::uuid),
          4, 'create_budget: 2 líneas de ingreso previstas + 2 reales');
select is((select count(*)::int from budget_items where budget_id = current_setting('test.dec')::uuid),
          57, 'create_budget: partidas desde la plantilla');
select throws_ok($$ select create_budget(2026, 12) $$, '23505', null,
                 'create_budget: no permite duplicar el mismo mes');

-- 9-12: crear mes a partir del anterior
update income_items set amount = 1059.65
  where budget_id = current_setting('test.dec')::uuid and kind = 'planned' and name = 'Ingreso 1';
update income_items set amount = 1000.00
  where budget_id = current_setting('test.dec')::uuid and kind = 'actual' and name = 'Ingreso 1';
update budget_items set planned_amount = 50, actual_amount = 63.57
  where budget_id = current_setting('test.dec')::uuid and name = 'Alimentos';

select set_config('test.jan',
  create_budget(2027, 1, current_setting('test.dec')::uuid)::text, true);
select is((select planned_amount from budget_items
           where budget_id = current_setting('test.jan')::uuid and name = 'Alimentos'),
          50.00::numeric, 'Copiar mes: conserva el monto previsto');
select is((select actual_amount from budget_items
           where budget_id = current_setting('test.jan')::uuid and name = 'Alimentos'),
          null::numeric, 'Copiar mes: deja el real en blanco');
select is((select amount from income_items
           where budget_id = current_setting('test.jan')::uuid and kind = 'planned' and name = 'Ingreso 1'),
          1059.65::numeric, 'Copiar mes: copia ingresos previstos');
select is((select amount from income_items
           where budget_id = current_setting('test.jan')::uuid and kind = 'actual' and name = 'Ingreso 1'),
          null::numeric, 'Copiar mes: ingresos reales en blanco');

-- 13-17: mes cerrado = solo lectura
update budgets set status = 'closed' where id = current_setting('test.dec')::uuid;
select isnt((select closed_at from budgets where id = current_setting('test.dec')::uuid),
            null, 'Cerrar mes: registra closed_at');
select throws_ok(
  $$ update budget_items set actual_amount = 1 where budget_id = current_setting('test.dec')::uuid $$,
  'BC001', null, 'Mes cerrado: no se pueden editar partidas');
select throws_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     values (current_setting('test.dec')::uuid, '00000000-0000-0000-0000-0000000000aa', 'actual', 'X') $$,
  'BC001', null, 'Mes cerrado: no se pueden agregar ingresos');
select throws_ok(
  $$ update budgets set notes = 'x' where id = current_setting('test.dec')::uuid $$,
  'BC001', null, 'Mes cerrado: no se pueden editar sus datos');
select lives_ok(
  $$ update budgets set status = 'open' where id = current_setting('test.dec')::uuid $$,
  'Mes cerrado: se puede reabrir');

-- 18-20: privilegios (borrado lógico y columnas protegidas)
select throws_ok($$ delete from budgets $$, '42501', null,
                 'Sin DELETE físico en meses (solo borrado lógico)');
select throws_ok($$ delete from budget_items $$, '42501', null,
                 'Sin DELETE físico en partidas (solo borrado lógico)');
select throws_ok(
  $$ update budget_items set user_id = '00000000-0000-0000-0000-0000000000bb' $$,
  '42501', null, 'No se puede cambiar el dueño (user_id) de una partida');

-- ---------------------------------------------------------------------------
-- Como usuario B: no puede ver ni tocar nada de A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000bb", "role": "authenticated", "aal": "aal2"}', true);

select is((select count(*)::int from budgets), 0, 'RLS: B no ve meses de A');
select is((select count(*)::int from budget_items), 0, 'RLS: B no ve partidas de A');
select is((select count(*)::int from profiles), 1, 'RLS: B solo ve su propio perfil');
select is((select count(*)::int from categories), 12, 'RLS: B solo ve sus 12 categorías');

select is_empty(
  $$ update budget_items set actual_amount = 999
     where budget_id = current_setting('test.jan')::uuid returning id $$,
  'RLS: B no puede modificar partidas de A');

select throws_ok(
  $$ insert into budget_items (budget_id, category_id, user_id, name)
     select current_setting('test.jan')::uuid, c.id, '00000000-0000-0000-0000-0000000000bb', 'Intruso'
     from categories c limit 1 $$,
  '23503', null, 'FK compuesta: B no puede colgar partidas en un mes de A');
select throws_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     values (current_setting('test.jan')::uuid, '00000000-0000-0000-0000-0000000000aa', 'actual', 'Intruso') $$,
  '42501', null, 'RLS: B no puede insertar filas a nombre de A');
select throws_ok(
  format('select create_budget(2027, 2, %L)', current_setting('test.jan')),
  'P0002', null, 'create_budget: B no puede copiar un mes de A');

-- ---------------------------------------------------------------------------
-- Como anon (sin sesión): sin acceso alguno
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok($$ select * from budgets $$, '42501', null, 'anon: sin acceso a budgets');
select throws_ok($$ select * from profiles $$, '42501', null, 'anon: sin acceso a profiles');
select throws_ok($$ select create_budget(2030, 1) $$, '42501', null,
                 'anon: no puede ejecutar create_budget');

select * from finish();
rollback;
