-- =============================================================================
-- 08 · Advisor fixes
-- -----------------------------------------------------------------------------
-- unindexed_foreign_keys: project_members.invited_by and projects.last_saved_by
--   are ON DELETE SET NULL references to auth.users. Without an index, deleting
--   a user scans both tables.
--
-- multiple_permissive_policies: profiles and templates each had two SELECT
--   policies for `authenticated`, so Postgres evaluated both on every row.
--   Each pair is merged into one policy with the same meaning. templates keeps
--   a separate anon-only policy so the gallery still works before sign-in.
-- =============================================================================

create index project_members_invited_by_idx on public.project_members (invited_by);
create index projects_last_saved_by_idx on public.projects (last_saved_by);

-- profiles: own row, or anyone you share a project with.
drop policy "profiles: read own" on public.profiles;
drop policy "profiles: collaborators read" on public.profiles;

create policy "profiles: read own or collaborators" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id or private.shares_project_with(id));

-- templates: anon sees public ones; signed-in users see public ones plus their own.
drop policy "templates: anyone reads public" on public.templates;
drop policy "templates: owner reads own" on public.templates;

create policy "templates: anon reads public" on public.templates
  for select to anon
  using (is_public);

create policy "templates: read public or own" on public.templates
  for select to authenticated
  using (is_public or (select auth.uid()) = owner_id);
