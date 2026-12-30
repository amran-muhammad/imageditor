-- =============================================================================
-- 07 · Realtime collaboration readiness
-- -----------------------------------------------------------------------------
-- No new tables. Two mechanisms, both gated by project membership:
--
-- 1. Postgres Changes (low-frequency, durable events)
--    projects, project_versions and project_members are added to the
--    supabase_realtime publication. Clients subscribed with RLS only receive
--    rows they can SELECT. Use for: "a new version was saved", "the document
--    was saved by someone else" (revision changed -> reload), roster changes.
--
-- 2. Broadcast + Presence on private channels (high-frequency, ephemeral)
--    Channel topic: project:{project_id}, created with { config: { private: true } }.
--    Use for: cursors, selection highlights, live layer drags, who-is-online.
--    Authorization is enforced by RLS on realtime.messages:
--      - any member (viewer+) may join, receive, and track presence
--      - only editors may send broadcast messages (edits)
-- =============================================================================

alter publication supabase_realtime add table public.projects;
alter publication supabase_realtime add table public.project_versions;
alter publication supabase_realtime add table public.project_members;

create or replace function private.topic_project_id(p_topic text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_topic ~* '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then substr(p_topic, 9)::uuid
  end;
$$;

grant execute on function private.topic_project_id(text) to authenticated;

create policy "realtime: members receive on project channels" on realtime.messages
  for select to authenticated
  using (private.has_project_role(private.topic_project_id((select realtime.topic())), 'viewer'));

create policy "realtime: members track presence" on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and private.has_project_role(private.topic_project_id((select realtime.topic())), 'viewer')
  );

create policy "realtime: editors broadcast" on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and private.has_project_role(private.topic_project_id((select realtime.topic())), 'editor')
  );
