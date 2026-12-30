-- =============================================================================
-- 05 · Project version history, autosave and cloud save
-- -----------------------------------------------------------------------------
-- TABLE public.project_versions
--   Immutable snapshots of a project's document. Rows are never updated.
--   `version_number` counts up per project (1, 2, 3...) and is what the UI
--   shows ("Version 12"). `kind` records why the snapshot exists:
--     manual   - the user pressed Save / "Save version" (cloud save)
--     autosave - periodic checkpoint taken by the client during autosave;
--                only the newest 20 per project are kept
--     restore  - automatic backup of the current state taken right before
--                an older version is restored, so a restore can be undone
--
-- How the three save paths fit together:
--   Autosave   -> public.save_project(): writes projects.document every few
--                 seconds with an optimistic revision check. Cheap, no
--                 history row.
--   Checkpoint -> public.create_project_version(id, null, 'autosave') every
--                 few minutes while editing.
--   Cloud save -> public.create_project_version(id, label, 'manual').
--   Restore    -> public.restore_project_version(version_id).
--
-- All functions are SECURITY INVOKER: RLS still decides who may call them
-- successfully (editors write, viewers read).
-- =============================================================================

create table public.project_versions (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.projects (id) on delete cascade,
  version_number  integer not null,
  kind            text not null default 'manual' check (kind in ('manual', 'autosave', 'restore')),
  label           text check (char_length(label) <= 120),
  document        jsonb not null,
  width           integer not null check (width between 1 and 10000),
  height          integer not null check (height between 1 and 10000),
  thumbnail_path  text,
  source_revision bigint not null,          -- projects.revision at snapshot time
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint project_versions_number_unique unique (project_id, version_number),
  constraint project_versions_document_size check (pg_column_size(document) <= 2097152)
);

-- History panel: (project_id, version_number desc) is served by the unique
-- index above. Autosave pruning scans only autosave rows:
create index project_versions_autosave_idx on public.project_versions (project_id, version_number desc)
  where kind = 'autosave';
create index project_versions_created_by_idx on public.project_versions (created_by);

-- ---------------------------------------------------------------- RLS
alter table public.project_versions enable row level security;

grant select, insert, delete on public.project_versions to authenticated;

create policy "versions: members read" on public.project_versions
  for select to authenticated
  using (private.has_project_role(project_id, 'viewer'));

create policy "versions: editors create" on public.project_versions
  for insert to authenticated
  with check (
    private.has_project_role(project_id, 'editor')
    and created_by = (select auth.uid())
  );

create policy "versions: owner deletes any, editors prune autosaves" on public.project_versions
  for delete to authenticated
  using (
    private.has_project_role(project_id, 'owner')
    or (kind = 'autosave' and private.has_project_role(project_id, 'editor'))
  );

-- ------------------------------------------------------------- RPCs

-- Autosave. Returns the new revision. Raises 'revision_conflict' (P0001)
-- when the project changed since p_base_revision; the client should reload
-- or merge, then retry.
create or replace function public.save_project(
  p_project_id     uuid,
  p_document       jsonb,
  p_base_revision  bigint,
  p_thumbnail_path text default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_revision bigint;
begin
  update public.projects
     set document = p_document,
         thumbnail_path = coalesce(p_thumbnail_path, thumbnail_path)
   where id = p_project_id
     and revision = p_base_revision
     and deleted_at is null
  returning revision into v_revision;

  if v_revision is null then
    select revision into v_revision from public.projects where id = p_project_id;
    if v_revision is null then
      raise exception 'project not found or not accessible' using errcode = 'P0002';
    end if;
    raise exception 'revision_conflict'
      using errcode = 'P0001', detail = format('current revision is %s', v_revision);
  end if;

  return v_revision;
end;
$$;

-- Cloud save / checkpoint. Snapshots the CURRENT working copy, so call
-- save_project first if there are unsaved local changes.
create or replace function public.create_project_version(
  p_project_id uuid,
  p_label      text default null,
  p_kind       text default 'manual'
)
returns public.project_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_project public.projects;
  v_version public.project_versions;
begin
  if p_kind not in ('manual', 'autosave') then
    raise exception 'kind must be manual or autosave' using errcode = '22023';
  end if;

  -- Row lock serialises version numbering for this project. FOR UPDATE also
  -- requires the caller to pass the editor UPDATE policy.
  select * into v_project
    from public.projects
   where id = p_project_id and deleted_at is null
     for update;
  if not found then
    raise exception 'project not found or not editable' using errcode = 'P0002';
  end if;

  insert into public.project_versions
    (project_id, version_number, kind, label, document, width, height, thumbnail_path, source_revision)
  values (
    v_project.id,
    coalesce((select max(version_number) from public.project_versions where project_id = v_project.id), 0) + 1,
    p_kind, p_label, v_project.document, v_project.width, v_project.height,
    v_project.thumbnail_path, v_project.revision
  )
  returning * into v_version;

  if p_kind = 'autosave' then
    delete from public.project_versions
     where project_id = v_project.id
       and kind = 'autosave'
       and version_number < (
         select version_number from public.project_versions
          where project_id = v_project.id and kind = 'autosave'
          order by version_number desc
          offset 19 limit 1
       );
  end if;

  return v_version;
end;
$$;

-- Restore. Backs up the current state as a 'restore' version, then copies
-- the chosen version into the working copy. Returns the new revision.
create or replace function public.restore_project_version(p_version_id uuid)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_target   public.project_versions;
  v_project  public.projects;
  v_revision bigint;
begin
  select * into v_target from public.project_versions where id = p_version_id;
  if not found then
    raise exception 'version not found or not accessible' using errcode = 'P0002';
  end if;

  select * into v_project
    from public.projects
   where id = v_target.project_id and deleted_at is null
     for update;
  if not found then
    raise exception 'project not found or not editable' using errcode = 'P0002';
  end if;

  insert into public.project_versions
    (project_id, version_number, kind, label, document, width, height, thumbnail_path, source_revision)
  values (
    v_project.id,
    coalesce((select max(version_number) from public.project_versions where project_id = v_project.id), 0) + 1,
    'restore',
    format('Before restoring version %s', v_target.version_number),
    v_project.document, v_project.width, v_project.height, v_project.thumbnail_path, v_project.revision
  );

  update public.projects
     set document = v_target.document,
         width = v_target.width,
         height = v_target.height,
         thumbnail_path = v_target.thumbnail_path
   where id = v_project.id
  returning revision into v_revision;

  return v_revision;
end;
$$;

revoke execute on function public.save_project(uuid, jsonb, bigint, text) from public, anon;
revoke execute on function public.create_project_version(uuid, text, text) from public, anon;
revoke execute on function public.restore_project_version(uuid) from public, anon;
grant execute on function public.save_project(uuid, jsonb, bigint, text) to authenticated;
grant execute on function public.create_project_version(uuid, text, text) to authenticated;
grant execute on function public.restore_project_version(uuid) to authenticated;
