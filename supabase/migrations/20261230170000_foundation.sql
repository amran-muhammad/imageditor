-- =============================================================================
-- 01 · Foundation
-- -----------------------------------------------------------------------------
-- `private` schema: holds helper functions and triggers. It is NOT exposed
-- through the Data API, so nothing here is callable over REST unless a
-- policy calls it.
--
-- private.set_updated_at(): one shared trigger function that every table with
-- an `updated_at` column uses, instead of each table defining its own.
-- =============================================================================

create schema if not exists private;

revoke all on schema private from public;
-- RLS policies run as the calling role, so that role needs to see the helpers.
-- service_role also fires the private trigger functions (seed scripts, edge functions).
grant usage on schema private to authenticated, anon, service_role;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
