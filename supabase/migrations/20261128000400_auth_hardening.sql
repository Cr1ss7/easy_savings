-- =============================================================================
-- 0004 · Endurecimiento para la fase de autenticación
--  1. Políticas DELETE explícitas en todas las tablas (SELECT/INSERT/UPDATE/DELETE
--     separadas). El privilegio DELETE sigue SIN concederse a `authenticated` en
--     las tablas con historial (borrado lógico), así que hoy nadie puede borrar
--     físicamente; si algún día se concede, la política limita a filas propias.
--  2. Limitador de intentos (fuerza bruta) para login, registro, recuperación y
--     MFA. Solo lo puede usar el servidor (service_role); las claves llegan
--     ya convertidas en HMAC, sin correos ni IPs en claro.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Políticas DELETE
-- ---------------------------------------------------------------------------
create policy profiles_delete_own on public.profiles
  for delete to authenticated using (id = (select auth.uid()));
create policy categories_delete_own on public.categories
  for delete to authenticated using (user_id = (select auth.uid()));
create policy budgets_delete_own on public.budgets
  for delete to authenticated using (user_id = (select auth.uid()));
create policy income_items_delete_own on public.income_items
  for delete to authenticated using (user_id = (select auth.uid()));
create policy budget_items_delete_own on public.budget_items
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. Limitador de intentos (ventana fija)
-- ---------------------------------------------------------------------------
create table private.rate_limits (
  key           text primary key check (char_length(key) between 8 and 200),
  window_start  timestamptz not null default now(),
  hits          integer not null default 0
);
create index rate_limits_window_idx on private.rate_limits (window_start);

-- Devuelve true si la petición está permitida (y la cuenta), false si se superó el límite.
create or replace function public.consume_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hits integer;
  v_window interval := make_interval(secs => p_window_seconds);
begin
  if p_limit < 1 or p_window_seconds < 1 then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;

  insert into private.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits = case when r.window_start < now() - v_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - v_window then now() else r.window_start end
  returning hits into v_hits;

  -- Limpieza oportunista de registros viejos (~1% de las llamadas).
  if random() < 0.01 then
    delete from private.rate_limits where window_start < now() - interval '1 day';
  end if;

  return v_hits <= p_limit;
end;
$$;

create or replace function public.reset_rate_limit(p_key text)
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from private.rate_limits where key = p_key;
$$;

-- Solo service_role (servidor). Nadie más puede ver ni tocar el limitador.
revoke all on table private.rate_limits from public, anon, authenticated;
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.reset_rate_limit(text) from public, anon, authenticated;

grant usage on schema private to service_role;
grant select, insert, update, delete on table private.rate_limits to service_role;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
grant execute on function public.reset_rate_limit(text) to service_role;
