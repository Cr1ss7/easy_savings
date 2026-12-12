-- =============================================================================
-- Fase 4 · Editor de presupuesto mensual: RPCs de reordenar / borrar categoría,
-- guardas de meses borrados, columnas protegidas, límites de cantidad (BC002) y
-- aislamiento entre usuarios (A vs B) y sin sesión (anon).
-- Todo corre dentro de una transacción con ROLLBACK: no deja datos.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(68);

-- ---------------------------------------------------------------------------
-- Usuarios de prueba (como postgres, igual que lo haría Supabase Auth)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-0000000004aa', 'a4@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000004bb', 'b4@test.local', 'authenticated', 'authenticated');

-- ---------------------------------------------------------------------------
-- Como usuaria A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000004aa", "role": "authenticated", "aal": "aal2"}', true);

-- Diciembre (abierto) y noviembre (se cerrará más adelante).
select set_config('test.dec', create_budget(2026, 12)::text, true);
select set_config('test.nov', create_budget(2026, 11)::text, true);
select set_config('test.comida', (select id::text from categories where name = 'Comida'), true);
select set_config('test.mascotas', (select id::text from categories where name = 'Mascotas'), true);
select set_config('test.legal', (select id::text from categories where name = 'Legal'), true);

-- ---------------------------------------------------------------------------
-- 1-7: reorder_budget_items
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
       array(select id from budget_items
             where budget_id = current_setting('test.dec')::uuid
               and category_id = current_setting('test.comida')::uuid
             order by sort_order desc)) $$,
  'reorder_budget_items: A reordena las partidas de su categoría');
select is(
  array(select name || ':' || sort_order from budget_items
        where budget_id = current_setting('test.dec')::uuid
          and category_id = current_setting('test.comida')::uuid
        order by sort_order),
  array['Otros:0', 'Restaurantes o salidas:1', 'Alimentos:2'],
  'reorder_budget_items: guarda sort_order en el orden recibido');

-- Ids de Comida en diciembre (en su orden actual), para reutilizarlos después.
select set_config('test.comida_items',
  array(select id from budget_items
        where budget_id = current_setting('test.dec')::uuid
          and category_id = current_setting('test.comida')::uuid
        order by sort_order)::text, true);

select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
       (current_setting('test.comida_items')::uuid[])[1:2]
         || (current_setting('test.comida_items')::uuid[])[1:1]) $$,
  '22023', null, 'reorder_budget_items: rechaza ids duplicados');
select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid, array[]::uuid[]) $$,
  '22023', null, 'reorder_budget_items: rechaza una lista vacía');
select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
       (current_setting('test.comida_items')::uuid[])[1:2]) $$,
  'P0002', null, 'reorder_budget_items: rechaza una lista parcial');
select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
       current_setting('test.comida_items')::uuid[]
         || (select id from budget_items
             where budget_id = current_setting('test.dec')::uuid
               and category_id = current_setting('test.legal')::uuid limit 1)) $$,
  'P0002', null, 'reorder_budget_items: rechaza partidas de otra categoría');
select is(
  array(select id from budget_items
        where budget_id = current_setting('test.dec')::uuid
          and category_id = current_setting('test.comida')::uuid
        order by sort_order),
  current_setting('test.comida_items')::uuid[],
  'reorder_budget_items: una llamada rechazada no cambia el orden');

-- ---------------------------------------------------------------------------
-- 8-10: reorder_income_items
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select reorder_income_items(
       current_setting('test.dec')::uuid, 'planned',
       array(select id from income_items
             where budget_id = current_setting('test.dec')::uuid and kind = 'planned'
             order by sort_order desc)) $$,
  'reorder_income_items: A reordena sus ingresos previstos');
select is(
  array(select name || ':' || sort_order from income_items
        where budget_id = current_setting('test.dec')::uuid and kind = 'planned'
        order by sort_order),
  array['Ingresos adicionales:0', 'Ingreso 1:1'],
  'reorder_income_items: guarda sort_order en el orden recibido');
select throws_ok(
  $$ select reorder_income_items(
       current_setting('test.dec')::uuid, 'actual',
       array(select id from income_items
             where budget_id = current_setting('test.dec')::uuid and kind = 'planned')) $$,
  'P0002', null, 'reorder_income_items: rechaza líneas de otro tipo');

select set_config('test.planned_items',
  array(select id from income_items
        where budget_id = current_setting('test.dec')::uuid and kind = 'planned'
        order by sort_order)::text, true);

-- ---------------------------------------------------------------------------
-- 11-13: reorder_categories
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select reorder_categories(
       array(select id from categories where deleted_at is null order by sort_order desc)) $$,
  'reorder_categories: A reordena sus categorías');
select is(
  (select name from categories where deleted_at is null order by sort_order limit 1),
  'Legal', 'reorder_categories: la última categoría pasa a ser la primera');
select throws_ok(
  $$ select reorder_categories(
       array(select id from categories where deleted_at is null order by sort_order limit 5)) $$,
  'P0002', null, 'reorder_categories: rechaza una lista parcial');

-- ---------------------------------------------------------------------------
-- 14-16: mes cerrado
-- ---------------------------------------------------------------------------
-- La plantilla numera desde 1 y las RPCs desde 0: se normaliza Comida en
-- noviembre para que "el mismo orden" sea de verdad un no-op.
update budget_items set sort_order = sort_order - 1
where budget_id = current_setting('test.nov')::uuid
  and category_id = current_setting('test.comida')::uuid;
update budgets set status = 'closed' where id = current_setting('test.nov')::uuid;

select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.nov')::uuid, current_setting('test.comida')::uuid,
       array(select id from budget_items
             where budget_id = current_setting('test.nov')::uuid
               and category_id = current_setting('test.comida')::uuid
             order by sort_order desc)) $$,
  'BC001', null, 'reorder_budget_items: no reordena en un mes cerrado');
select lives_ok(
  $$ select reorder_budget_items(
       current_setting('test.nov')::uuid, current_setting('test.comida')::uuid,
       array(select id from budget_items
             where budget_id = current_setting('test.nov')::uuid
               and category_id = current_setting('test.comida')::uuid
             order by sort_order)) $$,
  'reorder_budget_items: el mismo orden en un mes cerrado no escribe nada (no falla)');
select throws_ok(
  $$ select reorder_income_items(
       current_setting('test.nov')::uuid, 'planned',
       array(select id from income_items
             where budget_id = current_setting('test.nov')::uuid and kind = 'planned'
             order by sort_order desc)) $$,
  'BC001', null, 'reorder_income_items: no reordena en un mes cerrado');

-- ---------------------------------------------------------------------------
-- 17-26: delete_category (borrado lógico en plantilla y meses ABIERTOS)
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select delete_category(current_setting('test.mascotas')::uuid) $$,
  'delete_category: A borra su categoría');
select isnt(
  (select deleted_at from categories where id = current_setting('test.mascotas')::uuid),
  null, 'delete_category: la categoría queda borrada lógicamente');
select is(
  (select count(*)::int from template_items
   where category_id = current_setting('test.mascotas')::uuid and deleted_at is null),
  0, 'delete_category: borra sus partidas de la plantilla');
select is(
  (select count(*)::int from budget_items
   where budget_id = current_setting('test.dec')::uuid
     and category_id = current_setting('test.mascotas')::uuid and deleted_at is null),
  0, 'delete_category: borra sus partidas en los meses abiertos');
select is(
  (select count(*)::int from budget_items
   where budget_id = current_setting('test.nov')::uuid
     and category_id = current_setting('test.mascotas')::uuid and deleted_at is null),
  5, 'delete_category: los meses cerrados conservan sus partidas (historial)');
select throws_ok(
  $$ select delete_category(current_setting('test.mascotas')::uuid) $$,
  'P0002', null, 'delete_category: una categoría ya borrada no se encuentra');
select throws_ok(
  $$ insert into budget_items (budget_id, category_id, user_id, name)
     values (current_setting('test.dec')::uuid, current_setting('test.mascotas')::uuid,
             '00000000-0000-0000-0000-0000000004aa', 'Nueva') $$,
  'P0002', null, 'Categoría borrada: no recibe partidas nuevas en un mes');
select throws_ok(
  $$ insert into template_items (category_id, user_id, name)
     values (current_setting('test.mascotas')::uuid,
             '00000000-0000-0000-0000-0000000004aa', 'Nueva') $$,
  'P0002', null, 'Categoría borrada: no recibe partidas nuevas en la plantilla');
select throws_ok(
  $$ update budget_items set category_id = current_setting('test.mascotas')::uuid
     where id = (current_setting('test.comida_items')::uuid[])[1] $$,
  'P0002', null, 'Categoría borrada: no se le pueden mover partidas');
select throws_ok(
  $$ select delete_category('00000000-0000-0000-0000-00000000dead') $$,
  'P0002', null, 'delete_category: id inexistente → P0002');

-- ---------------------------------------------------------------------------
-- 27-37: mes borrado lógicamente = inmutable (salvo restaurarlo)
-- ---------------------------------------------------------------------------
select set_config('test.oct', create_budget(2026, 10)::text, true);
select lives_ok(
  $$ update budgets set deleted_at = now() where id = current_setting('test.oct')::uuid $$,
  'Mes borrado: se puede borrar lógicamente');
select throws_ok(
  $$ update income_items set amount = 1 where budget_id = current_setting('test.oct')::uuid $$,
  'P0002', null, 'Mes borrado: no se editan sus ingresos');
select throws_ok(
  $$ update budget_items set actual_amount = 1 where budget_id = current_setting('test.oct')::uuid $$,
  'P0002', null, 'Mes borrado: no se editan sus partidas');
select throws_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     values (current_setting('test.oct')::uuid, '00000000-0000-0000-0000-0000000004aa',
             'actual', 'X') $$,
  'P0002', null, 'Mes borrado: no se le agregan ingresos');
select throws_ok(
  $$ update budgets set status = 'closed' where id = current_setting('test.oct')::uuid $$,
  'P0002', null, 'Mes borrado: no se puede cerrar');
select throws_ok(
  $$ update budgets set notes = 'x' where id = current_setting('test.oct')::uuid $$,
  'P0002', null, 'Mes borrado: no se editan sus datos');
select throws_ok(
  $$ delete from income_items where budget_id = current_setting('test.oct')::uuid $$,
  '42501', null, 'Sin DELETE físico en ingresos');
select throws_ok(
  $$ delete from budget_items where budget_id = current_setting('test.oct')::uuid $$,
  '42501', null, 'Sin DELETE físico en partidas de un mes borrado');
select throws_ok(
  $$ delete from budgets where id = current_setting('test.oct')::uuid $$,
  '42501', null, 'Sin DELETE físico en meses borrados');
select throws_ok(
  $$ delete from categories where id = current_setting('test.mascotas')::uuid $$,
  '42501', null, 'Sin DELETE físico en categorías');
select lives_ok(
  $$ update budgets set deleted_at = null where id = current_setting('test.oct')::uuid $$,
  'Mes borrado: se puede restaurar');

-- ---------------------------------------------------------------------------
-- 38-41: columnas protegidas (privilegios revocados)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update budgets set year = 2030 where id = current_setting('test.dec')::uuid $$,
  '42501', null, 'No se puede cambiar el año de un mes');
select throws_ok(
  $$ update budgets set month = 1 where id = current_setting('test.dec')::uuid $$,
  '42501', null, 'No se puede cambiar el mes de un mes');
select throws_ok(
  $$ update income_items set kind = 'actual' where budget_id = current_setting('test.dec')::uuid $$,
  '42501', null, 'No se puede cambiar el tipo de una línea de ingreso');
select lives_ok(
  $$ update budgets set notes = 'Notas de prueba' where id = current_setting('test.dec')::uuid $$,
  'Las notas del mes siguen siendo editables');

-- ---------------------------------------------------------------------------
-- 42-48: límites de cantidad (BC002)
-- ---------------------------------------------------------------------------
-- Completa hasta 50 categorías vivas en una sola sentencia.
select lives_ok(
  $$ insert into categories (user_id, name)
     select '00000000-0000-0000-0000-0000000004aa', 'Extra ' || g
     from generate_series(1, 50 - (select count(*)::int from categories where deleted_at is null)) g $$,
  'Límite: se pueden tener hasta 50 categorías');
select is((select count(*)::int from categories where deleted_at is null), 50,
          'Límite: 50 categorías vivas');
select throws_ok(
  $$ insert into categories (user_id, name)
     values ('00000000-0000-0000-0000-0000000004aa', 'La 51') $$,
  'BC002', null, 'Límite: la categoría 51 se rechaza');
select throws_ok(
  $$ update categories set deleted_at = null where id = current_setting('test.mascotas')::uuid $$,
  'BC002', null, 'Límite: restaurar una categoría por encima del límite se rechaza');

-- 30 ingresos por tipo y mes (diciembre ya tiene 2 previstos).
select lives_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     select current_setting('test.dec')::uuid, '00000000-0000-0000-0000-0000000004aa',
            'planned', 'Ingreso extra ' || g
     from generate_series(1, 28) g $$,
  'Límite: se pueden tener hasta 30 ingresos previstos');
select throws_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     values (current_setting('test.dec')::uuid, '00000000-0000-0000-0000-0000000004aa',
             'planned', 'El 31') $$,
  'BC002', null, 'Límite: el ingreso previsto 31 se rechaza');
select lives_ok(
  $$ insert into income_items (budget_id, user_id, kind, name)
     values (current_setting('test.dec')::uuid, '00000000-0000-0000-0000-0000000004aa',
             'actual', 'Real extra') $$,
  'Límite: se cuenta por tipo (los reales no se ven afectados)');

-- ---------------------------------------------------------------------------
-- Foto de los datos de A antes de los ataques de B (como postgres, sin RLS).
-- ---------------------------------------------------------------------------
select set_config('test.cat_ids',
  array(select id from categories where deleted_at is null order by sort_order, id)::text, true);

reset role;
select set_config('test.snapshot', (
  select md5(string_agg(r, '|' order by r)) from (
    select 'c:' || id || ':' || name || ':' || sort_order || ':' || coalesce(deleted_at::text, '-') as r
    from public.categories where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 't:' || id || ':' || sort_order || ':' || coalesce(deleted_at::text, '-')
    from public.template_items where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'b:' || id || ':' || status || ':' || coalesce(notes, '-') || ':' || coalesce(deleted_at::text, '-')
    from public.budgets where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'i:' || id || ':' || name || ':' || sort_order || ':' || coalesce(amount::text, '-')
           || ':' || coalesce(deleted_at::text, '-')
    from public.income_items where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'p:' || id || ':' || name || ':' || sort_order || ':' || coalesce(planned_amount::text, '-')
           || ':' || coalesce(actual_amount::text, '-') || ':' || coalesce(deleted_at::text, '-')
    from public.budget_items where user_id = '00000000-0000-0000-0000-0000000004aa'
  ) s), true);

-- ---------------------------------------------------------------------------
-- 49-58: como usuario B, con los ids de A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000004bb", "role": "authenticated", "aal": "aal2"}', true);

select throws_ok(
  $$ select reorder_budget_items(
       current_setting('test.dec')::uuid, current_setting('test.comida')::uuid,
       array[(current_setting('test.comida_items')::uuid[])[3],
             (current_setting('test.comida_items')::uuid[])[2],
             (current_setting('test.comida_items')::uuid[])[1]]) $$,
  'P0002', null, 'B no puede reordenar las partidas de A');
select throws_ok(
  $$ select reorder_income_items(
       current_setting('test.dec')::uuid, 'planned',
       array[(current_setting('test.planned_items')::uuid[])[2],
             (current_setting('test.planned_items')::uuid[])[1]]) $$,
  'P0002', null, 'B no puede reordenar los ingresos de A');
select throws_ok(
  $$ select reorder_categories(current_setting('test.cat_ids')::uuid[]) $$,
  'P0002', null, 'B no puede reordenar las categorías de A');
select throws_ok(
  $$ select reorder_categories(
       array(select id from categories order by sort_order)
         || (current_setting('test.cat_ids')::uuid[])[1]) $$,
  'P0002', null, 'B no puede colar una categoría de A en su propio reordenamiento');
select throws_ok(
  $$ select delete_category(current_setting('test.comida')::uuid) $$,
  'P0002', null, 'B no puede borrar una categoría de A');
select is_empty(
  $$ update budgets set deleted_at = now() where id = current_setting('test.dec')::uuid returning id $$,
  'RLS: B no puede borrar (lógicamente) un mes de A');
select is_empty(
  $$ update income_items set amount = 999
     where budget_id = current_setting('test.dec')::uuid returning id $$,
  'RLS: B no puede editar los ingresos de A');
select is_empty(
  $$ update categories set name = 'Hackeada'
     where id = current_setting('test.comida')::uuid returning id $$,
  'RLS: B no puede renombrar una categoría de A');
select throws_ok(
  $$ insert into template_items (category_id, user_id, name)
     values (current_setting('test.comida')::uuid, '00000000-0000-0000-0000-0000000004bb', 'Intruso') $$,
  '23503', null, 'FK compuesta: B no puede colgar partidas de plantilla en una categoría de A');
select lives_ok(
  $$ select reorder_categories(array(select id from categories order by sort_order desc)) $$,
  'B sí puede reordenar sus propias categorías');

-- ---------------------------------------------------------------------------
-- 59-60: funciones internas (esquema private) no ejecutables por authenticated
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select private.seed_default_template(gen_random_uuid()) $$,
  '42501', null, 'authenticated no puede ejecutar private.seed_default_template');
select throws_ok(
  $$ select private.enforce_row_limits() $$,
  '42501', null, 'authenticated no puede ejecutar private.enforce_row_limits');

-- ---------------------------------------------------------------------------
-- 61-62: los datos de A quedaron intactos
-- ---------------------------------------------------------------------------
reset role;
select is((
  select md5(string_agg(r, '|' order by r)) from (
    select 'c:' || id || ':' || name || ':' || sort_order || ':' || coalesce(deleted_at::text, '-') as r
    from public.categories where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 't:' || id || ':' || sort_order || ':' || coalesce(deleted_at::text, '-')
    from public.template_items where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'b:' || id || ':' || status || ':' || coalesce(notes, '-') || ':' || coalesce(deleted_at::text, '-')
    from public.budgets where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'i:' || id || ':' || name || ':' || sort_order || ':' || coalesce(amount::text, '-')
           || ':' || coalesce(deleted_at::text, '-')
    from public.income_items where user_id = '00000000-0000-0000-0000-0000000004aa'
    union all
    select 'p:' || id || ':' || name || ':' || sort_order || ':' || coalesce(planned_amount::text, '-')
           || ':' || coalesce(actual_amount::text, '-') || ':' || coalesce(deleted_at::text, '-')
    from public.budget_items where user_id = '00000000-0000-0000-0000-0000000004aa'
  ) s), current_setting('test.snapshot'),
  'Tras los intentos de B, los datos de A no cambiaron');
select is(
  array(select id from public.budget_items
        where budget_id = current_setting('test.dec')::uuid
          and category_id = current_setting('test.comida')::uuid
        order by sort_order),
  current_setting('test.comida_items')::uuid[],
  'Tras los intentos de B, el orden de las partidas de A no cambió');

-- ---------------------------------------------------------------------------
-- 63-66: como anon (sin sesión): no puede ejecutar las RPCs nuevas
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select reorder_budget_items(gen_random_uuid(), gen_random_uuid(), array[gen_random_uuid()]) $$,
  '42501', null, 'anon: no puede ejecutar reorder_budget_items');
select throws_ok(
  $$ select reorder_income_items(gen_random_uuid(), 'planned', array[gen_random_uuid()]) $$,
  '42501', null, 'anon: no puede ejecutar reorder_income_items');
select throws_ok(
  $$ select reorder_categories(array[gen_random_uuid()]) $$,
  '42501', null, 'anon: no puede ejecutar reorder_categories');
select throws_ok(
  $$ select delete_category(gen_random_uuid()) $$,
  '42501', null, 'anon: no puede ejecutar delete_category');

-- ---------------------------------------------------------------------------
-- 67-68: catálogo: las RPCs nuevas son SECURITY INVOKER (RLS sigue aplicando)
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and p.proname in ('reorder_budget_items', 'reorder_income_items',
                       'reorder_categories', 'delete_category')),
  0, 'Las RPCs nuevas no son SECURITY DEFINER');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('reorder_budget_items', 'reorder_income_items',
                       'reorder_categories', 'delete_category')
     and not coalesce(p.proconfig @> array['search_path=""'], false)),
  0, 'Las RPCs nuevas fijan search_path vacío');

select * from finish();
rollback;
