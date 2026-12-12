-- =============================================================================
-- Eliminar la cuenta borra TODOS los datos del usuario, sin importar cuántos
-- meses (abiertos, cerrados, copiados del anterior) ni el orden en que Postgres
-- ejecute las cascadas. Regresión: con varios meses, la FK de partidas →
-- categorías (NO ACTION) hacía fallar el borrado de auth.users.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(8);

insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000006aa', 'borrar@test.local', 'authenticated',
        'authenticated', '{}');

-- Como la usuaria: tres meses encadenados (copiados del anterior), uno cerrado,
-- una categoría propia con partidas y una categoría borrada lógicamente.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000006aa", "role": "authenticated", "aal": "aal2"}', true);

select set_config('test.m1', create_budget(2026, 10)::text, true);
select set_config('test.m2', create_budget(2026, 11, current_setting('test.m1')::uuid)::text, true);
select set_config('test.m3', create_budget(2026, 12, current_setting('test.m2')::uuid)::text, true);
update budget_items set planned_amount = 10, actual_amount = 12
  where budget_id = current_setting('test.m3')::uuid;

insert into categories (user_id, name, sort_order)
  values ('00000000-0000-0000-0000-0000000006aa', 'Viajes', 13);
insert into budget_items (budget_id, category_id, user_id, name, planned_amount)
  select current_setting('test.m3')::uuid, c.id, c.user_id, 'Pasajes', 300
  from categories c where c.name = 'Viajes';
update budgets set status = 'closed' where id = current_setting('test.m2')::uuid;
select delete_category((select id from categories where name = 'Mascotas'));

select ok((select count(*) from budget_items) > 150, 'Preparación: la usuaria tiene muchas partidas');

-- Como el sistema (lo que hace Supabase Auth al eliminar la cuenta).
reset role;

select lives_ok(
  $$ delete from auth.users where id = '00000000-0000-0000-0000-0000000006aa' $$,
  'Eliminar la cuenta funciona con varios meses, uno cerrado y categorías borradas');

select is((select count(*)::int from public.budget_items
           where user_id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin partidas');
select is((select count(*)::int from public.income_items
           where user_id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin ingresos');
select is((select count(*)::int from public.budgets
           where user_id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin meses');
select is((select count(*)::int from public.categories
           where user_id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin categorías');
select is((select count(*)::int from public.template_items
           where user_id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin plantilla');
select is((select count(*)::int from public.profiles
           where id = '00000000-0000-0000-0000-0000000006aa'), 0, 'Sin perfil');

select * from finish();
rollback;
