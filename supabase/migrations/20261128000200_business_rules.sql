-- =============================================================================
-- 0002 · Reglas de negocio en la BD
--  * Meses cerrados = solo lectura (aplicado por triggers, no solo por la UI).
--  * Plantilla por defecto (12 categorías del Excel) al registrarse un usuario.
--  * RPC create_budget: crea un mes vacío (desde plantilla) o copiando el anterior.
-- Código de error propio: BC001 = "mes cerrado".
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Mes cerrado: bloquea cambios en el mes salvo reabrirlo
-- ---------------------------------------------------------------------------
create or replace function private.guard_budget_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'closed' and new.status = 'closed' then
    raise exception 'El mes está cerrado (solo lectura). Reábrelo para editarlo.'
      using errcode = 'BC001';
  end if;

  if new.user_id is distinct from old.user_id then
    raise exception 'No se puede cambiar el dueño de un mes' using errcode = '42501';
  end if;

  if old.status = 'open' and new.status = 'closed' then
    new.closed_at := now();
  elsif old.status = 'closed' and new.status = 'open' then
    new.closed_at := null;
  end if;

  return new;
end;
$$;

create trigger budgets_guard_update before update on public.budgets
  for each row execute function private.guard_budget_update();

-- ---------------------------------------------------------------------------
-- Líneas de un mes (ingresos y partidas): no se editan si el mes está cerrado
-- y no se pueden mover a otro mes.
-- ---------------------------------------------------------------------------
create or replace function private.guard_budget_child()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.budget_status;
begin
  if tg_op = 'UPDATE' and new.budget_id is distinct from old.budget_id then
    raise exception 'No se puede mover una línea a otro mes' using errcode = '22023';
  end if;

  select b.status into v_status from public.budgets b where b.id = new.budget_id;

  if v_status = 'closed' then
    raise exception 'El mes está cerrado (solo lectura). Reábrelo para editarlo.'
      using errcode = 'BC001';
  end if;

  return new;
end;
$$;

create trigger income_items_guard before insert or update on public.income_items
  for each row execute function private.guard_budget_child();
create trigger budget_items_guard before insert or update on public.budget_items
  for each row execute function private.guard_budget_child();

-- ---------------------------------------------------------------------------
-- Plantilla por defecto (idéntica al Excel; Impuestos adaptado a El Salvador)
-- ---------------------------------------------------------------------------
create or replace function private.seed_default_template(p_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Idempotente: si el usuario ya tiene categorías no hace nada.
  if exists (select 1 from public.categories c where c.user_id = p_user_id) then
    return;
  end if;

  with defaults (ord, name, grp, is_savings, items) as (
    values
      (1,  'Alojamiento', 'need', false, array[
             'Hipoteca o alquiler', 'Teléfono', 'Electricidad', 'Gas',
             'Agua y alcantarillado', 'Televisión por cable', 'Recogida de residuos',
             'Mantenimiento o reparaciones', 'Suministros', 'Otros']),
      (2,  'Transporte', 'need', false, array[
             'Pago del vehículo', 'Gastos de taxi o bus', 'Seguro', 'Licencias',
             'Combustible', 'Mantenimiento', 'Otros']),
      (3,  'Seguro', 'need', false, array['Casa', 'Salud', 'Vida', 'Auto', 'Otros']),
      (4,  'Comida', 'need', false, array['Alimentos', 'Restaurantes o salidas', 'Otros']),
      (5,  'Mascotas', 'want', false, array['Comida', 'Médicos', 'Limpieza', 'Juguetes', 'Otros']),
      (6,  'Cuidado personal', 'want', false, array[
             'Salud', 'Pelo y uñas', 'Ropa', 'Tintorería', 'Gimnasio',
             'Tasas o cuotas de la organización', 'Otros']),
      (7,  'Entretenimiento', 'want', false, array['Cine', 'Otros']),
      (8,  'Préstamos', 'need', false, array['Personal', 'Estudiante', 'Tarjeta de crédito', 'Otros']),
      (9,  'Impuestos', 'need', false, array['Nacionales', 'Municipales', 'Otros']),
      (10, 'Ahorros o inversiones', 'saving', true, array[
             'Cuenta de jubilación', 'Cuenta de inversión', 'Universidad', 'Otros']),
      (11, 'Regalos y donaciones', 'want', false, array[
             'Organización benéfica 1', 'Organización benéfica 2', 'Organización benéfica 3']),
      (12, 'Legal', 'need', false, array[
             'Abogados', 'Pensión alimenticia', 'Pagos por retención o fallo', 'Otros'])
  ),
  inserted as (
    insert into public.categories (user_id, name, sort_order, group_503020, is_savings, is_default)
    select p_user_id, d.name, d.ord, d.grp::public.spending_group, d.is_savings, true
    from defaults d
    returning id, name
  )
  insert into public.template_items (user_id, category_id, name, sort_order)
  select p_user_id, i.id, t.item_name, t.ord::integer
  from inserted i
  join defaults d on d.name = i.name
  cross join lateral unnest(d.items) with ordinality as t (item_name, ord);
end;
$$;

-- ---------------------------------------------------------------------------
-- Alta de usuario: perfil + plantilla por defecto
-- SECURITY DEFINER porque se ejecuta desde auth (sin auth.uid()).
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120), '')
  )
  on conflict (id) do nothing;

  perform private.seed_default_template(new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Usuarios que ya existían antes de esta migración (p. ej. si ya te registraste).
insert into public.profiles (id, full_name)
select u.id, nullif(left(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), 120), '')
from auth.users u
on conflict (id) do nothing;

select private.seed_default_template(u.id) from auth.users u;

-- ---------------------------------------------------------------------------
-- RPC: crear un mes
--   p_source_budget_id NULL  -> partidas desde la plantilla por defecto
--   p_source_budget_id = id  -> "Crear mes a partir del anterior": copia
--                               categorías/partidas y montos PREVISTOS; los
--                               montos REALES quedan en blanco.
-- SECURITY INVOKER: RLS se aplica con los permisos del usuario que llama.
-- ---------------------------------------------------------------------------
create or replace function public.create_budget(
  p_year integer,
  p_month integer,
  p_source_budget_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_budget_id uuid;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;

  if p_year is null or p_year not between 2000 and 2100
     or p_month is null or p_month not between 1 and 12 then
    raise exception 'Periodo inválido' using errcode = '22023';
  end if;

  if p_source_budget_id is not null and not exists (
    select 1 from public.budgets b
    where b.id = p_source_budget_id and b.user_id = v_uid and b.deleted_at is null
  ) then
    raise exception 'Mes de origen no encontrado' using errcode = 'P0002';
  end if;

  -- Si ya existe el mes, la restricción única lanza 23505 y la app lo informa.
  insert into public.budgets (user_id, year, month)
  values (v_uid, p_year::smallint, p_month::smallint)
  returning id into v_budget_id;

  if p_source_budget_id is not null then
    insert into public.income_items (budget_id, user_id, kind, name, amount, sort_order)
    select v_budget_id, v_uid, ii.kind, ii.name,
           case when ii.kind = 'planned' then ii.amount else null end,
           ii.sort_order
    from public.income_items ii
    where ii.budget_id = p_source_budget_id
      and ii.user_id = v_uid
      and ii.deleted_at is null;

    insert into public.budget_items
      (budget_id, category_id, user_id, name, planned_amount, actual_amount, sort_order)
    select v_budget_id, bi.category_id, v_uid, bi.name, bi.planned_amount, null, bi.sort_order
    from public.budget_items bi
    join public.categories c on c.id = bi.category_id and c.deleted_at is null
    where bi.budget_id = p_source_budget_id
      and bi.user_id = v_uid
      and bi.deleted_at is null;
  else
    insert into public.income_items (budget_id, user_id, kind, name, amount, sort_order)
    values
      (v_budget_id, v_uid, 'planned', 'Ingreso 1', null, 0),
      (v_budget_id, v_uid, 'planned', 'Ingresos adicionales', null, 1),
      (v_budget_id, v_uid, 'actual', 'Ingreso 1', null, 0),
      (v_budget_id, v_uid, 'actual', 'Ingresos adicionales', null, 1);

    insert into public.budget_items
      (budget_id, category_id, user_id, name, planned_amount, actual_amount, sort_order)
    select v_budget_id, ti.category_id, v_uid, ti.name, ti.planned_amount, null, ti.sort_order
    from public.template_items ti
    join public.categories c on c.id = ti.category_id and c.deleted_at is null
    where ti.user_id = v_uid
      and ti.deleted_at is null;
  end if;

  return v_budget_id;
end;
$$;

comment on function public.create_budget(integer, integer, uuid) is
  'Crea un mes desde la plantilla o copiando otro mes (reales en blanco).';
