-- =============================================================================
-- 02 · Authentication: profiles + user preferences
-- -----------------------------------------------------------------------------
-- Supabase Auth owns `auth.users` (email, password hash, OAuth identities,
-- sessions). We never write to it. Public app data hangs off it 1:1.
--
-- TABLE public.profiles
--   One row per user. Public-facing identity: display name + avatar.
--   Other members of a shared project can read it, so collaborators see
--   who is editing. Authorization data is NOT stored here (it is
--   user-editable); roles live in project_members.
--
-- TABLE public.user_preferences
--   One row per user. Editor settings that should follow the user across
--   devices: theme, default export format/quality, autosave interval,
--   panel layout (today in localStorage, see src/app/ui/layout.ts) and
--   custom shortcuts. Private to the owner.
--
-- Both rows are created automatically by a trigger on auth.users, so the
-- client never has to "create profile" after sign-up.
-- =============================================================================

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  avatar_path  text,                       -- object path in the `avatars` bucket
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.user_preferences (
  user_id           uuid primary key references auth.users (id) on delete cascade,
  theme             text not null default 'system' check (theme in ('system', 'light', 'dark')),
  export_format     text not null default 'image/png'
                    check (export_format in ('image/png', 'image/jpeg', 'image/webp')),
  export_quality    smallint not null default 92 check (export_quality between 1 and 100),
  autosave_seconds  smallint not null default 15 check (autosave_seconds between 5 and 600),
  layout            jsonb not null default '{}'::jsonb,   -- panel docking state
  shortcuts         jsonb not null default '{}'::jsonb,   -- custom key bindings
  updated_at        timestamptz not null default now(),
  constraint user_preferences_layout_size check (pg_column_size(layout) <= 65536),
  constraint user_preferences_shortcuts_size check (pg_column_size(shortcuts) <= 16384)
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger user_preferences_updated_at before update on public.user_preferences
  for each row execute function private.set_updated_at();

-- Sign-up hook. SECURITY DEFINER is required: the inserting role is
-- supabase_auth_admin, which has no rights on public tables. It lives in the
-- unexposed `private` schema and only touches the new user's own rows.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)), 80)
  );
  insert into public.user_preferences (user_id) values (new.id);
  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;

grant select, update on public.profiles to authenticated;
grant select, insert, update on public.user_preferences to authenticated;

create policy "profiles: read own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles: update own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- (collaborator read policy is added in the projects migration, once
--  project_members exists)

create policy "preferences: read own" on public.user_preferences
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "preferences: insert own" on public.user_preferences
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "preferences: update own" on public.user_preferences
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
