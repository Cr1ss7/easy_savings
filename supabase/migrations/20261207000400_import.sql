-- =============================================================================
-- Fase 7: importación de Excel
--
-- public.import_budget_month: importa UN mes de forma atómica (todo o nada).
--
--  * SECURITY INVOKER: corre con los permisos del usuario. RLS (user_id =
--    auth.uid() y AAL2), los GRANT por columna, las FKs compuestas y TODOS los
--    triggers de reglas de negocio (mes cerrado, límites de filas, categoría
--    borrada) se aplican igual que en el editor.
--  * El user_id sale SIEMPRE de auth.uid(); nunca del cliente.
--  * Valida estructura, tamaños y formato de montos (texto decimal exacto, sin
--    coma flotante) antes de escribir. El servidor ya validó con Zod: esto es
--    defensa en profundidad.
--  * Si el mes existe: sin p_replace → 23505 (conflicto); con p_replace, sus
--    partidas e ingresos se borran LÓGICAMENTE (recuperables) y se insertan los
--    importados. Un mes cerrado no se toca (BC001).
--  * Las categorías llegan ya resueltas por nombre en el servidor: con "id" se
--    usa esa categoría (debe ser del usuario y estar viva, si no P0002); sin id
--    se busca por nombre exacto (sin distinguir mayúsculas) y, si no existe, se
--    crea al final de la lista.
-- =============================================================================

create or replace function public.import_budget_month(
  p_year integer,
  p_month integer,
  p_replace boolean,
  p_income jsonb,
  p_categories jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_budget_id uuid;
  v_status public.budget_status;
  v_category_id uuid;
  v_name text;
  v_sort integer;
  r record;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;

  if p_year is null or p_year not between 2000 and 2100
     or p_month is null or p_month not between 1 and 12 then
    raise exception 'Periodo inválido' using errcode = '22023';
  end if;

  -- --- Estructura y tamaños -------------------------------------------------
  if p_replace is null
     or p_income is null or jsonb_typeof(p_income) <> 'object'
     or jsonb_typeof(p_income -> 'planned') is distinct from 'array'
     or jsonb_typeof(p_income -> 'actual') is distinct from 'array'
     or jsonb_array_length(p_income -> 'planned') > 30
     or jsonb_array_length(p_income -> 'actual') > 30
     or p_categories is null or jsonb_typeof(p_categories) <> 'array'
     or jsonb_array_length(p_categories) > 50 then
    raise exception 'Datos de importación inválidos' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_categories) c
    where jsonb_typeof(c) <> 'object'
       or jsonb_typeof(c -> 'name') is distinct from 'string'
       or jsonb_typeof(c -> 'items') is distinct from 'array'
       or (c ? 'id' and jsonb_typeof(c -> 'id') not in ('string', 'null'))
  ) or (
    select coalesce(sum(jsonb_array_length(c -> 'items')), 0)
    from jsonb_array_elements(p_categories) c
  ) > 300 then
    raise exception 'Datos de importación inválidos' using errcode = '22023';
  end if;

  -- Montos: null o texto decimal con 2 decimales que cabe en NUMERIC(12,2).
  if exists (
    select 1
    from (
      select l -> 'amount' as amount, l -> 'name' as name
      from jsonb_array_elements(p_income -> 'planned') l
      union all
      select l -> 'amount', l -> 'name'
      from jsonb_array_elements(p_income -> 'actual') l
    ) lines
    where jsonb_typeof(lines.name) is distinct from 'string'
       or not (jsonb_typeof(lines.amount) = 'null'
               or (jsonb_typeof(lines.amount) = 'string'
                   and lines.amount #>> '{}' ~ '^-?[0-9]{1,10}\.[0-9]{2}$'))
  ) or exists (
    select 1
    from jsonb_array_elements(p_categories) c,
         jsonb_array_elements(c -> 'items') i
    where jsonb_typeof(i -> 'name') is distinct from 'string'
       or not (jsonb_typeof(i -> 'planned') = 'null'
               or (jsonb_typeof(i -> 'planned') = 'string'
                   and i ->> 'planned' ~ '^-?[0-9]{1,10}\.[0-9]{2}$'))
       or not (jsonb_typeof(i -> 'actual') = 'null'
               or (jsonb_typeof(i -> 'actual') = 'string'
                   and i ->> 'actual' ~ '^-?[0-9]{1,10}\.[0-9]{2}$'))
  ) then
    raise exception 'Datos de importación inválidos' using errcode = '22023';
  end if;

  -- --- Mes: crear o reemplazar ---------------------------------------------
  select b.id, b.status into v_budget_id, v_status
  from public.budgets b
  where b.user_id = v_uid and b.year = p_year and b.month = p_month and b.deleted_at is null
  for update;

  if found then
    if not p_replace then
      raise exception 'El mes ya existe' using errcode = '23505';
    end if;
    if v_status = 'closed' then
      raise exception 'El mes está cerrado' using errcode = 'BC001';
    end if;
    update public.budget_items set deleted_at = now()
    where budget_id = v_budget_id and user_id = v_uid and deleted_at is null;
    update public.income_items set deleted_at = now()
    where budget_id = v_budget_id and user_id = v_uid and deleted_at is null;
  else
    insert into public.budgets (user_id, year, month)
    values (v_uid, p_year::smallint, p_month::smallint)
    returning id into v_budget_id;
  end if;

  -- --- Ingresos ---------------------------------------------------------------
  insert into public.income_items (budget_id, user_id, kind, name, amount, sort_order)
  select v_budget_id, v_uid, k.kind::public.income_kind, l.value ->> 'name',
         (l.value ->> 'amount')::numeric(12, 2), (l.ordinality - 1)::integer
  from (values ('planned'), ('actual')) as k(kind)
  cross join lateral jsonb_array_elements(p_income -> k.kind) with ordinality as l(value, ordinality);

  -- --- Categorías y partidas -------------------------------------------------
  for r in
    select c.value as cat, c.ordinality
    from jsonb_array_elements(p_categories) with ordinality as c(value, ordinality)
    order by c.ordinality
  loop
    v_category_id := null;
    v_name := r.cat ->> 'name';

    if r.cat ->> 'id' is not null then
      select c.id into v_category_id
      from public.categories c
      where c.id = (r.cat ->> 'id')::uuid and c.user_id = v_uid and c.deleted_at is null;
      if v_category_id is null then
        raise exception 'Categoría no encontrada' using errcode = 'P0002';
      end if;
    else
      select c.id into v_category_id
      from public.categories c
      where c.user_id = v_uid and c.deleted_at is null and lower(c.name) = lower(v_name)
      order by c.sort_order, c.id
      limit 1;

      if v_category_id is null then
        select coalesce(max(c.sort_order) + 1, 0) into v_sort
        from public.categories c
        where c.user_id = v_uid and c.deleted_at is null;

        insert into public.categories (user_id, name, sort_order)
        values (v_uid, v_name, v_sort)
        returning id into v_category_id;
      end if;
    end if;

    insert into public.budget_items
      (budget_id, category_id, user_id, name, planned_amount, actual_amount, sort_order)
    select v_budget_id, v_category_id, v_uid, i.value ->> 'name',
           (i.value ->> 'planned')::numeric(12, 2), (i.value ->> 'actual')::numeric(12, 2),
           (i.ordinality - 1)::integer
    from jsonb_array_elements(r.cat -> 'items') with ordinality as i(value, ordinality);
  end loop;

  return v_budget_id;
end;
$$;

comment on function public.import_budget_month(integer, integer, boolean, jsonb, jsonb) is
  'Importa un mes desde Excel de forma atómica (SECURITY INVOKER: aplica RLS y reglas).';

revoke all on function public.import_budget_month(integer, integer, boolean, jsonb, jsonb)
  from public, anon;
grant execute on function public.import_budget_month(integer, integer, boolean, jsonb, jsonb)
  to authenticated;
