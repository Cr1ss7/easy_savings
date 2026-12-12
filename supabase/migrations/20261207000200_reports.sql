-- =============================================================================
-- 0007 · Fase 5: totales para el dashboard y el historial
-- -----------------------------------------------------------------------------
-- El historial de 12 meses puede tener miles de partidas: traerlas todas choca
-- con el límite de filas de la API (max_rows) y es lento. Estas funciones solo
-- SUMAN en la base de datos (por mes y categoría, y por mes y tipo de ingreso).
-- Las fórmulas del Excel (diferencias, saldos, yo futuro) siguen viviendo en un
-- único lugar: lib/budget/calculations.ts.
--
-- Seguridad:
--  * SECURITY INVOKER: RLS (user_id = auth.uid() y AAL2) se aplica igual que en
--    una consulta normal; además filtran explícitamente por auth.uid().
--  * Como máximo 24 meses por llamada (anti-abuso).
--  * Los montos salen como TEXTO decimal exacto ("1139.65"), para convertirlos a
--    centavos sin pasar por coma flotante.
-- =============================================================================

create or replace function public.budget_category_totals(p_budget_ids uuid[])
returns table (budget_id uuid, category_id uuid, planned text, actual text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_budget_ids is null or cardinality(p_budget_ids) > 24 then
    raise exception 'Lista de meses inválida' using errcode = '22023';
  end if;

  return query
    select bi.budget_id,
           bi.category_id,
           coalesce(sum(bi.planned_amount), 0)::text,
           coalesce(sum(bi.actual_amount), 0)::text
    from public.budget_items bi
    join public.budgets b
      on b.id = bi.budget_id and b.user_id = v_uid and b.deleted_at is null
    where bi.budget_id = any (p_budget_ids)
      and bi.user_id = v_uid
      and bi.deleted_at is null
    group by bi.budget_id, bi.category_id;
end;
$$;

create or replace function public.budget_income_totals(p_budget_ids uuid[])
returns table (budget_id uuid, kind public.income_kind, total text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_budget_ids is null or cardinality(p_budget_ids) > 24 then
    raise exception 'Lista de meses inválida' using errcode = '22023';
  end if;

  return query
    select ii.budget_id,
           ii.kind,
           coalesce(sum(ii.amount), 0)::text
    from public.income_items ii
    join public.budgets b
      on b.id = ii.budget_id and b.user_id = v_uid and b.deleted_at is null
    where ii.budget_id = any (p_budget_ids)
      and ii.user_id = v_uid
      and ii.deleted_at is null
    group by ii.budget_id, ii.kind;
end;
$$;

revoke all on function public.budget_category_totals(uuid[]) from public, anon;
revoke all on function public.budget_income_totals(uuid[]) from public, anon;
grant execute on function public.budget_category_totals(uuid[]) to authenticated;
grant execute on function public.budget_income_totals(uuid[]) to authenticated;
