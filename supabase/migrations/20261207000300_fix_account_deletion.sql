-- =============================================================================
-- 0008 · Corrección: eliminar la cuenta debe funcionar SIEMPRE
-- -----------------------------------------------------------------------------
-- Problema (desde 0001): la FK budget_items → categories era NO ACTION. Al
-- borrar un usuario de auth.users, Postgres ejecuta las cascadas (categorías y
-- meses) en un orden no garantizado; si borraba las categorías antes que las
-- partidas, la comprobación fallaba y la cuenta NO se podía eliminar (con varios
-- meses ocurría de forma reproducible). Eso impide ejercer el derecho a borrar
-- los propios datos.
--
-- Solución: ON DELETE CASCADE. Es seguro porque el borrado FÍSICO de categorías
-- no está permitido a los usuarios (`authenticated` no tiene privilegio DELETE en
-- categories: solo borrado lógico con deleted_at). Únicamente ocurre en cascada
-- al eliminar la cuenta completa.
-- =============================================================================

alter table public.budget_items drop constraint budget_items_category_fk;

alter table public.budget_items
  add constraint budget_items_category_fk
  foreign key (category_id, user_id) references public.categories (id, user_id)
  on delete cascade;
