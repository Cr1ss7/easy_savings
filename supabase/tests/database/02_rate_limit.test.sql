-- Pruebas del limitador de intentos y de las políticas DELETE.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

-- Políticas separadas por operación en todas las tablas de negocio.
select is(
  (select count(distinct cmd)::int from pg_policies
   where schemaname = 'public' and tablename = 'budget_items' and permissive = 'PERMISSIVE'),
  4, 'budget_items tiene políticas SELECT/INSERT/UPDATE/DELETE');
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0, 'Todas las tablas de public tienen RLS activado');

-- service_role: el limitador funciona.
set local role service_role;
select ok(consume_rate_limit('test:key:abcdef', 2, 60), 'Intento 1 permitido');
select ok(consume_rate_limit('test:key:abcdef', 2, 60), 'Intento 2 permitido');
select ok(not consume_rate_limit('test:key:abcdef', 2, 60), 'Intento 3 bloqueado');
select lives_ok($$ select reset_rate_limit('test:key:abcdef') $$, 'Se puede reiniciar');
select ok(consume_rate_limit('test:key:abcdef', 2, 60), 'Tras reiniciar vuelve a permitir');

-- authenticated / anon: sin acceso.
reset role;
set local role authenticated;
select throws_ok($$ select consume_rate_limit('test:key:zzzzzz', 1000, 60) $$, '42501', null,
                 'authenticated no puede usar el limitador');
reset role;
set local role anon;
select throws_ok($$ select reset_rate_limit('test:key:abcdef') $$, '42501', null,
                 'anon no puede reiniciar el limitador');

select * from finish();
rollback;
