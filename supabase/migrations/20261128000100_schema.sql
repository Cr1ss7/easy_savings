-- =============================================================================
-- 0001 · Esquema base de la app de presupuesto personal
-- -----------------------------------------------------------------------------
-- Decisiones clave:
--  * Dinero en NUMERIC(12,2). NULL = "campo en blanco" (cuenta como 0 en cálculos).
--  * Borrado lógico (deleted_at) en categorías, partidas, ingresos y meses.
--  * Las tablas hijas usan FKs compuestas (padre_id, user_id) -> (id, user_id):
--    la BD garantiza que una partida SIEMPRE pertenece al mismo usuario que su
--    mes y su categoría (defensa en profundidad además de RLS).
--  * Funciones internas viven en el esquema `private`, que NO se expone por la API.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------
create type public.budget_status as enum ('open', 'closed');
create type public.income_kind as enum ('planned', 'actual');
create type public.spending_group as enum ('need', 'want', 'saving');

-- ---------------------------------------------------------------------------
-- Utilidad: updated_at automático
-- ---------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 con auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text check (full_name is null or char_length(full_name) <= 120),
  currency    text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table public.profiles is 'Perfil de usuario. id = auth.users.id';

-- ---------------------------------------------------------------------------
-- categories (por usuario, compartidas por todos sus meses)
-- ---------------------------------------------------------------------------
create table public.categories (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  sort_order    integer not null default 0,
  group_503020  public.spending_group not null default 'need',
  -- Marca la categoría "Ahorros o inversiones" (se reporta aparte como
  -- "dinero que pagué a mi yo futuro") aunque el usuario la renombre.
  is_savings    boolean not null default false,
  is_default    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  constraint categories_id_user_key unique (id, user_id)
);
create index categories_user_sort_idx
  on public.categories (user_id, sort_order) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- template_items: plantilla por defecto de partidas (para meses sin origen)
-- ---------------------------------------------------------------------------
create table public.template_items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null,
  category_id     uuid not null,
  name            text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  planned_amount  numeric(12, 2),
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  constraint template_items_category_fk
    foreign key (category_id, user_id) references public.categories (id, user_id) on delete cascade
);
create index template_items_category_idx
  on public.template_items (category_id, sort_order) where deleted_at is null;
create index template_items_user_idx on public.template_items (user_id);

-- ---------------------------------------------------------------------------
-- budgets: un presupuesto por usuario y mes
-- ---------------------------------------------------------------------------
create table public.budgets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  year        smallint not null check (year between 2000 and 2100),
  month       smallint not null check (month between 1 and 12),
  status      public.budget_status not null default 'open',
  notes       text check (notes is null or char_length(notes) <= 2000),
  closed_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  constraint budgets_id_user_key unique (id, user_id)
);
-- UNIQUE(user_id, year, month) solo entre meses no borrados (permite recrear
-- un mes que se borró lógicamente). También sirve para listar por periodo.
create unique index budgets_user_period_key
  on public.budgets (user_id, year, month) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- income_items: líneas de ingreso previstas / reales
-- ---------------------------------------------------------------------------
create table public.income_items (
  id          uuid primary key default gen_random_uuid(),
  budget_id   uuid not null,
  user_id     uuid not null,
  kind        public.income_kind not null,
  name        text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  amount      numeric(12, 2),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  constraint income_items_budget_fk
    foreign key (budget_id, user_id) references public.budgets (id, user_id) on delete cascade
);
create index income_items_budget_idx
  on public.income_items (budget_id, kind, sort_order) where deleted_at is null;
create index income_items_user_idx on public.income_items (user_id);

-- ---------------------------------------------------------------------------
-- budget_items: partidas de gasto del mes
-- ---------------------------------------------------------------------------
create table public.budget_items (
  id              uuid primary key default gen_random_uuid(),
  budget_id       uuid not null,
  category_id     uuid not null,
  user_id         uuid not null,
  name            text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  planned_amount  numeric(12, 2),
  actual_amount   numeric(12, 2),
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  constraint budget_items_budget_fk
    foreign key (budget_id, user_id) references public.budgets (id, user_id) on delete cascade,
  -- NO ACTION (por defecto): no se puede borrar físicamente una categoría con
  -- partidas, pero sí en cascada cuando se elimina la cuenta completa.
  constraint budget_items_category_fk
    foreign key (category_id, user_id) references public.categories (id, user_id)
);
create index budget_items_budget_idx
  on public.budget_items (budget_id, category_id, sort_order) where deleted_at is null;
create index budget_items_category_idx on public.budget_items (category_id, user_id);
create index budget_items_user_idx on public.budget_items (user_id);

-- ---------------------------------------------------------------------------
-- Triggers updated_at
-- ---------------------------------------------------------------------------
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger categories_set_updated_at before update on public.categories
  for each row execute function private.set_updated_at();
create trigger template_items_set_updated_at before update on public.template_items
  for each row execute function private.set_updated_at();
create trigger budgets_set_updated_at before update on public.budgets
  for each row execute function private.set_updated_at();
create trigger income_items_set_updated_at before update on public.income_items
  for each row execute function private.set_updated_at();
create trigger budget_items_set_updated_at before update on public.budget_items
  for each row execute function private.set_updated_at();
