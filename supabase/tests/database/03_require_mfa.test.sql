-- MFA obligatorio en la BD: una sesión AAL1 (solo contraseña) no accede a nada,
-- ni siquiera a sus propios datos.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(7);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-0000000000cc', 'c@test.local', 'authenticated', 'authenticated');

set local role authenticated;

-- Con AAL2 crea su mes sin problema.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000cc", "role": "authenticated", "aal": "aal2"}', true);
select set_config('test.budget', create_budget(2026, 11)::text, true);
select is((select count(*)::int from budgets), 1, 'AAL2: ve su mes');

-- Misma persona, sesión AAL1 (robo de contraseña sin el segundo factor).
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000cc", "role": "authenticated", "aal": "aal1"}', true);

select is((select count(*)::int from budgets), 0, 'AAL1: no ve sus meses');
select is((select count(*)::int from profiles), 0, 'AAL1: no ve su perfil');
select is((select count(*)::int from categories), 0, 'AAL1: no ve sus categorías');
select is_empty(
  $$ update budget_items set actual_amount = 1 where budget_id = current_setting('test.budget')::uuid returning id $$,
  'AAL1: no puede modificar partidas');
select throws_ok($$ select create_budget(2026, 10) $$, '42501', null,
                 'AAL1: no puede crear meses');

-- Sin claim aal (token antiguo o manipulado): tampoco.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000cc", "role": "authenticated"}', true);
select is((select count(*)::int from budgets), 0, 'Sin aal: no ve nada');

select * from finish();
rollback;
