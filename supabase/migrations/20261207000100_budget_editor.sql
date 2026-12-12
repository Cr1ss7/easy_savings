-- =============================================================================
-- 0006 · Fase 4: editor de presupuesto mensual
-- -----------------------------------------------------------------------------
--  1. Privilegios mínimos: el periodo de un mes (year/month) y el tipo de una
--     línea de ingreso (kind) ya no se pueden cambiar por la API.
--  2. Guardas: un mes borrado (lógicamente) es inmutable salvo restaurarlo, sus
--     líneas no se pueden editar y no se cuelgan partidas de categorías borradas.
--  3. Límites de cantidad (anti-abuso / agotamiento de recursos, ASVS V2.4):
--     50 categorías por usuario, 300 partidas por mes, 30 ingresos por tipo y
--     mes, 500 partidas de plantilla por usuario. Código de error propio BC002.
--  4. RPCs atómicas para reordenar y para borrar una categoría.
--     TODAS son SECURITY INVOKER: se ejecutan con los permisos del usuario que
--     llama, así que RLS (incluida la exigencia de AAL2) se sigue aplicando.
--     Además filtran explícitamente por auth.uid() (defensa en profundidad).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Privilegios mínimos
-- ---------------------------------------------------------------------------
revoke update (year, month) on table public.budgets from authenticated;
revoke update (kind) on table public.income_items from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Guardas
-- ---------------------------------------------------------------------------

-- Mes: cerrado = solo lectura; borrado = inmutable (solo se puede restaurar).
create or replace function private.guard_budget_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'No se puede cambiar el dueño de un mes' using errcode = '42501';
  end if;

  if old.deleted_at is not null and new.deleted_at is not null then
    raise exception 'El mes fue eliminado' using errcode = 'P0002';
  end if;

  if old.status = 'closed' and new.status = 'closed' then
    raise exception 'El mes está cerrado (solo lectura). Reábrelo para editarlo.'
      using errcode = 'BC001';
  end if;

  if old.status = 'open' and new.status = 'closed' then
    new.closed_at := now();
  elsif old.status = 'closed' and new.status = 'open' then
    new.closed_at := null;
  end if;

  return new;
end;
$$;

-- Líneas de un mes: no se mueven de mes, no se tocan si el mes está cerrado o borrado.
create or replace function private.guard_budget_child()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.budget_status;
  v_deleted_at timestamptz;
begin
  if tg_op = 'UPDATE' and new.budget_id is distinct from old.budget_id then
    raise exception 'No se puede mover una línea a otro mes' using errcode = '22023';
  end if;

  select b.status, b.deleted_at into v_status, v_deleted_at
  from public.budgets b where b.id = new.budget_id;

  if v_status = 'closed' then
    raise exception 'El mes está cerrado (solo lectura). Reábrelo para editarlo.'
      using errcode = 'BC001';
  end if;

  if v_deleted_at is not null then
    raise exception 'El mes fue eliminado' using errcode = 'P0002';
  end if;

  return new;
end;
$$;

-- Partidas (del mes o de la plantilla): no se cuelgan de una categoría borrada.
create or replace function private.guard_item_category()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.category_id is distinct from old.category_id)
     and exists (
       select 1 from public.categories c
       where c.id = new.category_id and c.deleted_at is not null
     ) then
    raise exception 'La categoría fue eliminada' using errcode = 'P0002';
  end if;
  return new;
end;
$$;

create trigger budget_items_guard_category before insert or update of category_id
  on public.budget_items
  for each row execute function private.guard_item_category();
create trigger template_items_guard_category before insert or update of category_id
  on public.template_items
  for each row execute function private.guard_item_category();

-- ---------------------------------------------------------------------------
-- 3. Límites de cantidad
--    Se comprueban al insertar y al restaurar una fila borrada lógicamente.
--    (Bajo concurrencia extrema el límite puede excederse en 1-2 filas: es un
--    freno contra abuso, no una regla contable.)
-- ---------------------------------------------------------------------------
create or replace function private.enforce_row_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_limit integer;
begin
  if tg_op = 'UPDATE' and not (old.deleted_at is not null and new.deleted_at is null) then
    return new;
  end if;
  if new.deleted_at is not null then
    return new;
  end if;

  case tg_table_name
    when 'categories' then
      v_limit := 50;
      select count(*) into v_count from public.categories
      where user_id = new.user_id and deleted_at is null;
    when 'budget_items' then
      v_limit := 300;
      select count(*) into v_count from public.budget_items
      where budget_id = new.budget_id and deleted_at is null;
    when 'income_items' then
      v_limit := 30;
      select count(*) into v_count from public.income_items
      where budget_id = new.budget_id and kind = new.kind and deleted_at is null;
    when 'template_items' then
      v_limit := 500;
      select count(*) into v_count from public.template_items
      where user_id = new.user_id and deleted_at is null;
    else
      return new;
  end case;

  if v_count >= v_limit then
    raise exception 'Se alcanzó el límite de % elementos', v_limit using errcode = 'BC002';
  end if;
  return new;
end;
$$;

create trigger categories_row_limit before insert or update of deleted_at on public.categories
  for each row execute function private.enforce_row_limits();
create trigger budget_items_row_limit before insert or update of deleted_at on public.budget_items
  for each row execute function private.enforce_row_limits();
create trigger income_items_row_limit before insert or update of deleted_at on public.income_items
  for each row execute function private.enforce_row_limits();
create trigger template_items_row_limit before insert or update of deleted_at on public.template_items
  for each row execute function private.enforce_row_limits();

-- ---------------------------------------------------------------------------
-- 4. RPCs (SECURITY INVOKER)
-- ---------------------------------------------------------------------------

-- Cada RPC valida su lista de ids (no vacía, sin nulos ni duplicados, tamaño
-- acotado) DENTRO de la propia función: al ser SECURITY INVOKER, no pueden
-- llamar a funciones del esquema `private`, que `authenticated` no puede usar.

-- Reordena las partidas de UNA categoría en UN mes. La lista debe contener
-- exactamente las partidas vivas de esa categoría (ni más ni menos).
create or replace function public.reorder_budget_items(
  p_budget_id uuid,
  p_category_id uuid,
  p_item_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_live integer;
  v_matched integer;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_item_ids is null or cardinality(p_item_ids) = 0 or cardinality(p_item_ids) > 300
     or array_position(p_item_ids, null) is not null
     or (select count(distinct x) from unnest(p_item_ids) as x) <> cardinality(p_item_ids) then
    raise exception 'Lista de elementos inválida' using errcode = '22023';
  end if;

  select count(*), count(*) filter (where bi.id = any (p_item_ids))
    into v_live, v_matched
  from public.budget_items bi
  where bi.budget_id = p_budget_id
    and bi.category_id = p_category_id
    and bi.user_id = v_uid
    and bi.deleted_at is null;

  if v_matched <> cardinality(p_item_ids) or v_live <> v_matched then
    raise exception 'Las partidas no coinciden con la categoría' using errcode = 'P0002';
  end if;

  update public.budget_items bi
  set sort_order = (t.ord - 1)::integer
  from unnest(p_item_ids) with ordinality as t (id, ord)
  where bi.id = t.id
    and bi.user_id = v_uid
    and bi.sort_order is distinct from (t.ord - 1)::integer;
end;
$$;

-- Reordena las líneas de ingreso de un tipo (previsto/real) en un mes.
create or replace function public.reorder_income_items(
  p_budget_id uuid,
  p_kind public.income_kind,
  p_item_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_live integer;
  v_matched integer;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_item_ids is null or cardinality(p_item_ids) = 0 or cardinality(p_item_ids) > 30
     or array_position(p_item_ids, null) is not null
     or (select count(distinct x) from unnest(p_item_ids) as x) <> cardinality(p_item_ids) then
    raise exception 'Lista de elementos inválida' using errcode = '22023';
  end if;

  select count(*), count(*) filter (where ii.id = any (p_item_ids))
    into v_live, v_matched
  from public.income_items ii
  where ii.budget_id = p_budget_id
    and ii.kind = p_kind
    and ii.user_id = v_uid
    and ii.deleted_at is null;

  if v_matched <> cardinality(p_item_ids) or v_live <> v_matched then
    raise exception 'Las líneas no coinciden con el mes' using errcode = 'P0002';
  end if;

  update public.income_items ii
  set sort_order = (t.ord - 1)::integer
  from unnest(p_item_ids) with ordinality as t (id, ord)
  where ii.id = t.id
    and ii.user_id = v_uid
    and ii.sort_order is distinct from (t.ord - 1)::integer;
end;
$$;

-- Reordena todas las categorías vivas del usuario.
create or replace function public.reorder_categories(p_category_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_live integer;
  v_matched integer;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_category_ids is null or cardinality(p_category_ids) = 0 or cardinality(p_category_ids) > 50
     or array_position(p_category_ids, null) is not null
     or (select count(distinct x) from unnest(p_category_ids) as x) <> cardinality(p_category_ids) then
    raise exception 'Lista de elementos inválida' using errcode = '22023';
  end if;

  select count(*), count(*) filter (where c.id = any (p_category_ids))
    into v_live, v_matched
  from public.categories c
  where c.user_id = v_uid and c.deleted_at is null;

  if v_matched <> cardinality(p_category_ids) or v_live <> v_matched then
    raise exception 'Las categorías no coinciden' using errcode = 'P0002';
  end if;

  update public.categories c
  set sort_order = t.ord::integer
  from unnest(p_category_ids) with ordinality as t (id, ord)
  where c.id = t.id
    and c.user_id = v_uid
    and c.sort_order is distinct from t.ord::integer;
end;
$$;

-- Borra (lógicamente) una categoría: desaparece de la plantilla y de los meses
-- ABIERTOS. Los meses cerrados conservan sus partidas (historial intacto).
create or replace function public.delete_category(p_category_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;

  update public.categories c
  set deleted_at = now()
  where c.id = p_category_id and c.user_id = v_uid and c.deleted_at is null;
  if not found then
    raise exception 'Categoría no encontrada' using errcode = 'P0002';
  end if;

  update public.template_items ti
  set deleted_at = now()
  where ti.category_id = p_category_id and ti.user_id = v_uid and ti.deleted_at is null;

  update public.budget_items bi
  set deleted_at = now()
  from public.budgets b
  where bi.budget_id = b.id
    and b.user_id = v_uid
    and b.status = 'open'
    and b.deleted_at is null
    and bi.category_id = p_category_id
    and bi.user_id = v_uid
    and bi.deleted_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos de las funciones nuevas
-- ---------------------------------------------------------------------------
revoke all on function private.guard_item_category() from public, anon, authenticated;
revoke all on function private.enforce_row_limits() from public, anon, authenticated;

revoke all on function public.reorder_budget_items(uuid, uuid, uuid[]) from public, anon;
revoke all on function public.reorder_income_items(uuid, public.income_kind, uuid[]) from public, anon;
revoke all on function public.reorder_categories(uuid[]) from public, anon;
revoke all on function public.delete_category(uuid) from public, anon;

grant execute on function public.reorder_budget_items(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.reorder_income_items(uuid, public.income_kind, uuid[]) to authenticated;
grant execute on function public.reorder_categories(uuid[]) to authenticated;
grant execute on function public.delete_category(uuid) to authenticated;
