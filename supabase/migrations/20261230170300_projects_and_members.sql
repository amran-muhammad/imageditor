-- =============================================================================
-- 04 · Projects + membership (collaboration-ready access model)
-- -----------------------------------------------------------------------------
-- TABLE public.projects
--   One row per editable image document. `document` is the live working copy
--   of the editor state (EditState in the Angular app: adjustments, pro
--   settings, preset, rotate/flip/scale, layers, frame). The source image and
--   any uploaded bitmaps live in the `project-assets` bucket; the document only
--   holds their object paths, which keeps rows small (size-capped at 2 MB).
--
--   `revision` is an optimistic-concurrency counter. A trigger bumps it every
--   time `document` changes. Autosave sends the revision it started from; if
--   someone else saved in between, the write matches 0 rows and the client
--   knows it has a conflict instead of silently overwriting.
--
--   `deleted_at` is a soft delete (trash). Only the owner can trash, restore
--   or permanently delete.
--
-- TABLE public.project_members
--   Who can access a project and with what role:
--     owner  - full control, manages members, deletes the project
--     editor - edits the document, creates versions
--     viewer - read-only (still joins the realtime channel for presence)
--   The owner's row is inserted automatically. Every access check (tables,
--   storage, realtime) goes through this table, so sharing a project later
--   needs no schema change: insert a member row.
-- =============================================================================

create table public.projects (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title           text not null default 'Untitled' check (char_length(title) between 1 and 120),
  description     text check (char_length(description) <= 1000),
  width           integer not null check (width between 1 and 10000),
  height          integer not null check (height between 1 and 10000),
  document        jsonb not null default '{}'::jsonb,
  revision        bigint not null default 1,
  thumbnail_path  text,                      -- object path in `project-assets`
  template_id     uuid references public.templates (id) on delete set null,
  last_saved_by   uuid references auth.users (id) on delete set null,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint projects_document_size check (pg_column_size(document) <= 2097152)
);

create table public.project_members (
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('owner', 'editor', 'viewer')),
  invited_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- Dashboard: "my projects", newest first, excluding trash.
create index projects_owner_active_idx on public.projects (owner_id, updated_at desc)
  where deleted_at is null;
-- Trash view.
create index projects_owner_trash_idx on public.projects (owner_id, deleted_at desc)
  where deleted_at is not null;
create index projects_template_idx on public.projects (template_id)
  where template_id is not null;
-- "Shared with me" and every RLS membership lookup.
create index project_members_user_idx on public.project_members (user_id, project_id);

-- ------------------------------------------------------------- helpers
-- SECURITY DEFINER so policies on project_members can consult
-- project_members without infinite RLS recursion. Kept in the unexposed
-- `private` schema; they only answer questions about auth.uid().

create or replace function private.project_role(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.projects p
      where p.id = p_project_id and p.owner_id = (select auth.uid())
    ) then 'owner'
    else (
      select m.role from public.project_members m
      where m.project_id = p_project_id and m.user_id = (select auth.uid())
    )
  end;
$$;

create or replace function private.has_project_role(p_project_id uuid, p_min_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    array_position(array['viewer', 'editor', 'owner'], private.project_role(p_project_id))
      >= array_position(array['viewer', 'editor', 'owner'], p_min_role),
    false
  );
$$;

create or replace function private.shares_project_with(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_members mine
    join public.project_members theirs on theirs.project_id = mine.project_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user_id
  );
$$;

revoke execute on function private.project_role(uuid) from public;
revoke execute on function private.has_project_role(uuid, text) from public;
revoke execute on function private.shares_project_with(uuid) from public;
grant execute on function private.project_role(uuid) to authenticated;
grant execute on function private.has_project_role(uuid, text) to authenticated;
grant execute on function private.shares_project_with(uuid) to authenticated;
-- projects_before_update (SECURITY INVOKER) references has_project_role in an
-- IF that runs on every update. Postgres checks EXECUTE when it prepares that
-- expression, even when auth.uid() is null, so service_role needs it too or
-- every service_role update of projects fails.
grant execute on function private.project_role(uuid) to service_role;
grant execute on function private.has_project_role(uuid, text) to service_role;

-- ------------------------------------------------------------- triggers

create trigger projects_updated_at before update on public.projects
  for each row execute function private.set_updated_at();

-- Bumps revision on document change; only the owner may trash/restore.
create or replace function private.projects_before_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.document is distinct from old.document then
    new.revision := old.revision + 1;
    new.last_saved_by := (select auth.uid());
  else
    new.revision := old.revision;
  end if;

  -- auth.uid() is null for the service role / dashboard SQL: allowed.
  if new.deleted_at is distinct from old.deleted_at
     and (select auth.uid()) is not null
     and not private.has_project_role(old.id, 'owner') then
    raise exception 'only the project owner can move it to or from the trash'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger projects_before_update before update on public.projects
  for each row execute function private.projects_before_update();

-- Owner membership row. SECURITY DEFINER because the member insert policy
-- deliberately refuses to create 'owner' rows from the client.
create or replace function private.projects_add_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.project_members (project_id, user_id, role)
  values (new.id, new.owner_id, 'owner');
  return new;
end;
$$;

revoke execute on function private.projects_add_owner() from public, anon, authenticated;

create trigger projects_add_owner after insert on public.projects
  for each row execute function private.projects_add_owner();

-- ---------------------------------------------------------------- RLS
alter table public.projects enable row level security;
alter table public.project_members enable row level security;

grant select, insert, delete on public.projects to authenticated;
-- Column-level: owner_id, revision, created_at are never client-writable.
grant update (title, description, width, height, document, thumbnail_path, deleted_at)
  on public.projects to authenticated;
grant select, insert, update, delete on public.project_members to authenticated;

-- The owner_id check comes first so insert(...).select() works: Postgres checks
-- RETURNING rows against this policy BEFORE the row (and its owner membership
-- row) exist, so has_project_role() alone would reject the creator.
create policy "projects: members read" on public.projects
  for select to authenticated
  using ((select auth.uid()) = owner_id or private.has_project_role(id, 'viewer'));

create policy "projects: create own" on public.projects
  for insert to authenticated
  with check ((select auth.uid()) = owner_id);

create policy "projects: editors update" on public.projects
  for update to authenticated
  using (private.has_project_role(id, 'editor'))
  with check (private.has_project_role(id, 'editor'));

create policy "projects: owner deletes" on public.projects
  for delete to authenticated
  using ((select auth.uid()) = owner_id);

create policy "members: members read roster" on public.project_members
  for select to authenticated
  using (private.has_project_role(project_id, 'viewer'));

create policy "members: owner invites" on public.project_members
  for insert to authenticated
  with check (
    private.has_project_role(project_id, 'owner')
    and role in ('editor', 'viewer')
    and invited_by = (select auth.uid())
  );

create policy "members: owner changes roles" on public.project_members
  for update to authenticated
  using (private.has_project_role(project_id, 'owner') and role <> 'owner')
  with check (private.has_project_role(project_id, 'owner') and role in ('editor', 'viewer'));

create policy "members: owner removes or member leaves" on public.project_members
  for delete to authenticated
  using (
    role <> 'owner'
    and (private.has_project_role(project_id, 'owner') or user_id = (select auth.uid()))
  );

-- Collaborators can see each other's display name + avatar.
create policy "profiles: collaborators read" on public.profiles
  for select to authenticated
  using (private.shares_project_with(id));
