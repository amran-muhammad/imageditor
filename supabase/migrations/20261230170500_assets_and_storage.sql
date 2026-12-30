-- =============================================================================
-- 06 · Storage buckets + asset metadata
-- -----------------------------------------------------------------------------
-- BUCKETS
--   project-assets  private, 50 MB/file, images only.
--                   Path: {project_id}/{file}. Holds the source photo, pasted
--                   or uploaded images, AI results and {project_id}/thumbnail.webp.
--                   Access follows project membership (viewer reads, editor writes).
--   avatars         public read, 2 MB/file. Path: {user_id}/{file}.
--   template-assets public read, 20 MB/file. Path: {user_id}/{file} for user
--                   templates; system/{file} for system templates (service role).
--                   Public so the template gallery loads without sign-in. Use
--                   random file names: a public bucket serves any object by URL.
--
-- TABLE public.project_assets
--   One row per file uploaded into project-assets. Storage keeps the bytes;
--   this table keeps what the app needs to query cheaply: which project,
--   who uploaded, MIME type, size, pixel dimensions. It powers the Assets
--   panel ("images in this project") and per-user storage quotas
--   (sum(byte_size) by uploaded_by) without listing the bucket.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('project-assets', 'project-assets', false, 52428800,
   array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']),
  ('avatars', 'avatars', true, 2097152,
   array['image/png', 'image/jpeg', 'image/webp']),
  ('template-assets', 'template-assets', true, 20971520,
   array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;

create table public.project_assets (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects (id) on delete cascade,
  uploaded_by  uuid default auth.uid() references auth.users (id) on delete set null,
  object_path  text not null unique,         -- full path inside project-assets
  mime_type    text not null,
  byte_size    bigint not null check (byte_size >= 0),
  width        integer check (width > 0),
  height       integer check (height > 0),
  created_at   timestamptz not null default now(),
  constraint project_assets_path_in_project check (object_path like project_id::text || '/%')
);

create index project_assets_project_idx on public.project_assets (project_id, created_at desc);
create index project_assets_uploader_idx on public.project_assets (uploaded_by);

alter table public.project_assets enable row level security;

grant select, insert, delete on public.project_assets to authenticated;

create policy "assets: members read" on public.project_assets
  for select to authenticated
  using (private.has_project_role(project_id, 'viewer'));

create policy "assets: editors add" on public.project_assets
  for insert to authenticated
  with check (
    private.has_project_role(project_id, 'editor')
    and uploaded_by = (select auth.uid())
  );

create policy "assets: editors remove" on public.project_assets
  for delete to authenticated
  using (private.has_project_role(project_id, 'editor'));

-- ------------------------------------------------------ storage policies

-- First path segment as a project id; null (never an error) for bad paths.
create or replace function private.path_project_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(p_name, '/', 1)::uuid
  end;
$$;

grant execute on function private.path_project_id(text) to authenticated;

-- project-assets: upsert needs INSERT + SELECT + UPDATE.
create policy "project-assets: members read" on storage.objects
  for select to authenticated
  using (bucket_id = 'project-assets'
         and private.has_project_role(private.path_project_id(name), 'viewer'));

create policy "project-assets: editors upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'project-assets'
              and private.has_project_role(private.path_project_id(name), 'editor'));

create policy "project-assets: editors replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'project-assets'
         and private.has_project_role(private.path_project_id(name), 'editor'))
  with check (bucket_id = 'project-assets'
              and private.has_project_role(private.path_project_id(name), 'editor'));

create policy "project-assets: editors delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'project-assets'
         and private.has_project_role(private.path_project_id(name), 'editor'));

-- avatars + template-assets: users write only inside their own {user_id}/ folder.
-- (Public buckets serve reads by URL; the SELECT policy is still needed for
--  upsert and for listing your own files.)
create policy "user folders: owner reads" on storage.objects
  for select to authenticated
  using (bucket_id in ('avatars', 'template-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user folders: owner uploads" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('avatars', 'template-assets')
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user folders: owner replaces" on storage.objects
  for update to authenticated
  using (bucket_id in ('avatars', 'template-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id in ('avatars', 'template-assets')
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "user folders: owner deletes" on storage.objects
  for delete to authenticated
  using (bucket_id in ('avatars', 'template-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);
