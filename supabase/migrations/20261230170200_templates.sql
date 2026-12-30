-- =============================================================================
-- 03 · Templates
-- -----------------------------------------------------------------------------
-- TABLE public.templates
--   Starting points for a new project: canvas size + a pre-built document
--   (layers, adjustments, frame). Two kinds share one table:
--     * system templates  -> owner_id IS NULL, inserted by the service role
--                            (dashboard / seed script); read-only for users.
--     * user templates    -> owner_id = the creator; "Save as template".
--   `is_public` lets a user template appear in everyone's gallery.
--   Public templates are readable by anonymous visitors too, so a gallery
--   can render before sign-in.
--
--   `document` has the same shape as projects.document. Image data is never
--   stored inline: it references objects in the `template-assets` bucket.
-- =============================================================================

create table public.templates (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid references auth.users (id) on delete cascade,  -- null = system
  title           text not null check (char_length(title) between 1 and 120),
  description     text check (char_length(description) <= 500),
  category        text not null default 'general' check (char_length(category) <= 40),
  tags            text[] not null default '{}',
  width           integer not null check (width between 1 and 10000),
  height          integer not null check (height between 1 and 10000),
  document        jsonb not null default '{}'::jsonb,
  thumbnail_path  text,                     -- object path in `template-assets`
  is_public       boolean not null default false,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint templates_document_size check (pg_column_size(document) <= 2097152),
  constraint templates_system_are_public check (owner_id is not null or is_public)
);

create trigger templates_updated_at before update on public.templates
  for each row execute function private.set_updated_at();

-- Gallery: public templates by category, in display order.
create index templates_public_category_idx
  on public.templates (category, sort_order, created_at desc)
  where is_public;
-- "My templates".
create index templates_owner_idx on public.templates (owner_id, created_at desc)
  where owner_id is not null;
-- Tag filtering: where tags @> array['instagram'].
create index templates_tags_gin_idx on public.templates using gin (tags);

-- ---------------------------------------------------------------- RLS
alter table public.templates enable row level security;

grant select on public.templates to anon;
grant select, insert, update, delete on public.templates to authenticated;

create policy "templates: anyone reads public" on public.templates
  for select to anon, authenticated
  using (is_public);

create policy "templates: owner reads own" on public.templates
  for select to authenticated
  using ((select auth.uid()) = owner_id);

create policy "templates: owner inserts" on public.templates
  for insert to authenticated
  with check ((select auth.uid()) = owner_id);

create policy "templates: owner updates" on public.templates
  for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "templates: owner deletes" on public.templates
  for delete to authenticated
  using ((select auth.uid()) = owner_id);
