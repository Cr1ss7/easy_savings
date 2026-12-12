-- =============================================================================
-- 0005 · MFA obligatorio también en la base de datos
-- -----------------------------------------------------------------------------
-- La publishable key es pública: alguien con solo la contraseña de un usuario
-- podría llamar a la API de Supabase directamente con una sesión AAL1 (sin MFA)
-- y saltarse las comprobaciones de la app. Estas políticas RESTRICTIVAS se
-- combinan con AND con las demás: sin `aal = aal2` en el JWT no se ve ni se
-- modifica ninguna fila, aunque la sesión sea válida.
-- =============================================================================

create policy profiles_require_aal2 on public.profiles
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');

create policy categories_require_aal2 on public.categories
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');

create policy template_items_require_aal2 on public.template_items
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');

create policy budgets_require_aal2 on public.budgets
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');

create policy income_items_require_aal2 on public.income_items
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');

create policy budget_items_require_aal2 on public.budget_items
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.jwt() ->> 'aal') = 'aal2');
