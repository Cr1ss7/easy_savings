-- =============================================================================
-- 0003 · Seguridad: privilegios mínimos + Row Level Security en TODAS las tablas
-- -----------------------------------------------------------------------------
--  * anon (sin sesión) no tiene acceso a ninguna tabla ni función.
--  * authenticated solo ve/modifica filas con user_id = auth.uid().
--  * Borrado lógico: no se concede DELETE en tablas con historial; el borrado
--    físico solo ocurre en cascada al eliminar la cuenta (service role).
--  * `(select auth.uid())` en vez de `auth.uid()` para que Postgres lo evalúe
--    una sola vez por consulta (recomendación de rendimiento de Supabase).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Privilegios por defecto para objetos FUTUROS creados en public / private
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema private revoke all on tables from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Funciones
-- ---------------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function public.create_budget(integer, integer, uuid) from public, anon;
grant execute on function public.create_budget(integer, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Tablas: quitar todo y conceder solo lo necesario
-- ---------------------------------------------------------------------------
revoke all on table
  public.profiles, public.categories, public.template_items,
  public.budgets, public.income_items, public.budget_items
from public, anon, authenticated;

-- SELECT/INSERT por tabla; UPDATE solo en columnas editables (nunca id,
-- user_id ni created_at).
grant select on table public.profiles to authenticated;
grant update (full_name, currency) on table public.profiles to authenticated;

grant select, insert on table public.categories to authenticated;
grant update (name, sort_order, group_503020, is_savings, deleted_at)
  on table public.categories to authenticated;

grant select, insert, delete on table public.template_items to authenticated;
grant update (category_id, name, planned_amount, sort_order, deleted_at)
  on table public.template_items to authenticated;

grant select, insert on table public.budgets to authenticated;
grant update (year, month, status, notes, deleted_at)
  on table public.budgets to authenticated;

grant select, insert on table public.income_items to authenticated;
grant update (kind, name, amount, sort_order, deleted_at)
  on table public.income_items to authenticated;

grant select, insert on table public.budget_items to authenticated;
grant update (category_id, name, planned_amount, actual_amount, sort_order, deleted_at)
  on table public.budget_items to authenticated;

-- ---------------------------------------------------------------------------
-- RLS activado en todas las tablas
-- ---------------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.categories     enable row level security;
alter table public.template_items enable row level security;
alter table public.budgets        enable row level security;
alter table public.income_items   enable row level security;
alter table public.budget_items   enable row level security;

-- profiles: el perfil lo crea el trigger de alta; el usuario solo lo lee/edita.
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- categories
create policy categories_select_own on public.categories
  for select to authenticated using (user_id = (select auth.uid()));
create policy categories_insert_own on public.categories
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy categories_update_own on public.categories
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- template_items (sin historial: se permite borrado físico)
create policy template_items_select_own on public.template_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy template_items_insert_own on public.template_items
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy template_items_update_own on public.template_items
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy template_items_delete_own on public.template_items
  for delete to authenticated using (user_id = (select auth.uid()));

-- budgets
create policy budgets_select_own on public.budgets
  for select to authenticated using (user_id = (select auth.uid()));
create policy budgets_insert_own on public.budgets
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy budgets_update_own on public.budgets
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- income_items
create policy income_items_select_own on public.income_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy income_items_insert_own on public.income_items
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy income_items_update_own on public.income_items
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- budget_items
create policy budget_items_select_own on public.budget_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy budget_items_insert_own on public.budget_items
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy budget_items_update_own on public.budget_items
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
