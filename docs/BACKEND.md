# Backend (Supabase)

The backend is Postgres on Supabase, with Auth, Storage and Realtime. Every rule about who can do what lives in the database, as row-level security (RLS) policies. The Angular app talks to it directly through `@supabase/supabase-js` with the publishable key. No custom API server is needed.

Migrations are in [supabase/migrations](../supabase/migrations) and run in filename order.

| File | Creates |
|---|---|
| `…170000_foundation.sql` | `private` schema, shared `updated_at` trigger |
| `…170100_profiles_and_preferences.sql` | `profiles`, `user_preferences`, sign-up trigger |
| `…170200_templates.sql` | `templates` |
| `…170300_projects_and_members.sql` | `projects`, `project_members`, role helpers |
| `…170400_versions_autosave_cloud_save.sql` | `project_versions`, `save_project`, `create_project_version`, `restore_project_version` |
| `…170500_assets_and_storage.sql` | 3 storage buckets, `project_assets`, storage policies |
| `…170600_realtime.sql` | Realtime publication and channel policies |

## ERD

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "has"
  AUTH_USERS ||--|| USER_PREFERENCES : "has"
  AUTH_USERS ||--o{ PROJECTS : "owns"
  AUTH_USERS ||--o{ PROJECT_MEMBERS : "is member"
  AUTH_USERS ||--o{ TEMPLATES : "creates (null = system)"
  TEMPLATES |o--o{ PROJECTS : "started from"
  PROJECTS ||--|{ PROJECT_MEMBERS : "shared with"
  PROJECTS ||--o{ PROJECT_VERSIONS : "history"
  PROJECTS ||--o{ PROJECT_ASSETS : "files"
  PROJECT_ASSETS ||--|| STORAGE_OBJECTS : "describes"

  PROFILES {
    uuid id PK "= auth.users.id"
    text display_name
    text avatar_path "avatars bucket"
  }
  USER_PREFERENCES {
    uuid user_id PK
    text theme
    text export_format
    smallint export_quality
    smallint autosave_seconds
    jsonb layout
    jsonb shortcuts
  }
  TEMPLATES {
    uuid id PK
    uuid owner_id FK "nullable"
    text title
    text category
    text_array tags
    int width
    int height
    jsonb document
    bool is_public
  }
  PROJECTS {
    uuid id PK
    uuid owner_id FK
    text title
    int width
    int height
    jsonb document "live working copy"
    bigint revision "optimistic lock"
    text thumbnail_path
    uuid template_id FK
    timestamptz deleted_at "trash"
  }
  PROJECT_MEMBERS {
    uuid project_id PK
    uuid user_id PK
    text role "owner | editor | viewer"
    uuid invited_by FK
  }
  PROJECT_VERSIONS {
    uuid id PK
    uuid project_id FK
    int version_number "unique per project"
    text kind "manual | autosave | restore"
    text label
    jsonb document "immutable snapshot"
    bigint source_revision
    uuid created_by FK
  }
  PROJECT_ASSETS {
    uuid id PK
    uuid project_id FK
    uuid uploaded_by FK
    text object_path "unique"
    text mime_type
    bigint byte_size
  }
```

## Tables

### `profiles`
There is one row per user, and the sign-up trigger creates it. It holds the user's public identity: display name and avatar. The user can read their own row, and so can anyone they share a project with, so collaborators can see who is editing. It never holds anything used for authorization, because users can edit it.

### `user_preferences`
There is one row per user, also created at sign-up. It holds settings that should follow the user to any device: theme, default export format and quality, autosave interval, panel layout, and custom shortcuts. The panel layout is stored in `localStorage` today (`src/app/ui/layout.ts`). Only the owner can read or write the row. The `jsonb` columns have size caps so they can't be used as free storage.

### `templates`
These are starting points for new projects. System templates have `owner_id = null`, are always public, and are inserted with the service role. User templates belong to the user who created them, and the user can make them public. Anonymous visitors can browse public templates. Indexes cover the gallery (category + order), "my templates", and tag search (GIN).

### `projects`
There is one row per document. `document` is the live working copy of the editor state (`EditState`). Image bytes are never stored in it, only Storage paths, and it's capped at 2 MB. A trigger bumps `revision` every time `document` changes. That makes autosave safe: a write against an old revision is rejected rather than overwriting someone else's save. `deleted_at` acts as a trash folder, and only the owner can move a project into or out of it. Column-level grants stop clients from writing `owner_id` or `revision` directly.

### `project_members`
This table says who can open a project and what they can do:

- **owner**: full control.
- **editor**: can edit and save versions.
- **viewer**: read-only, but still joins the live session.

The owner's row is added automatically. Every access check, for tables, storage and realtime, goes through `private.has_project_role()`. Sharing a project is just inserting a row here, with no schema change. Only the owner can add or remove members, and any member can leave.

### `project_versions`
These are immutable snapshots, numbered 1, 2, 3 and so on per project. The `kind` column records why each snapshot exists:

- **`manual`**: the user saved to the cloud.
- **`autosave`**: a periodic checkpoint. Only the newest 20 per project are kept.
- **`restore`**: an automatic backup taken just before an older version is restored, so a restore can be undone.

### `project_assets`
This table holds metadata for each file in the `project-assets` bucket: project, uploader, MIME type, byte size and dimensions. It drives the Assets panel and per-user storage quotas without listing the bucket. A check constraint makes sure `object_path` sits inside the project's own folder.

## Save flows

| Flow | Call | Frequency |
|---|---|---|
| Autosave | `rpc('save_project', { p_project_id, p_document, p_base_revision })` returns the new revision | every `autosave_seconds` while the document is dirty |
| Checkpoint | `rpc('create_project_version', { p_project_id, p_kind: 'autosave' })` | every few minutes while editing |
| Cloud save | `rpc('create_project_version', { p_project_id, p_label, p_kind: 'manual' })` | when the user saves |
| Restore | `rpc('restore_project_version', { p_version_id })` returns the new revision | from the History panel |

`save_project` raises `revision_conflict` (SQLSTATE `P0001`) when another device or collaborator has saved since your base revision. The client should then reload, or merge, and retry.

## Storage

| Bucket | Access | Path | Limit |
|---|---|---|---|
| `project-assets` | private; members read, editors write | `{project_id}/{file}` | 50 MB, images |
| `avatars` | public read; owner writes | `{user_id}/{file}` | 2 MB |
| `template-assets` | public read; owner writes | `{user_id}/{file}`, `system/{file}` | 20 MB |

Removing a member takes effect on the server immediately. One exception: the Supabase CDN caches each private file per access token. A removed member can still re-open files they had already downloaded, using the token they had, until that token expires (JWT expiry, 1 hour by default). Other users never get the cached copy. Verified on 2026-12-31 (see "Verification").

Replacing a file (upsert) needs INSERT, SELECT and UPDATE policies, and all three are present. Read files from `project-assets` through signed URLs. Files in public buckets can be fetched by anyone who has the URL, so name them with random IDs.

## Realtime

- **Postgres Changes** cover `projects`, `project_versions` and `project_members`. They are filtered by RLS and suit low-frequency events, such as "someone saved" (revision changed) or "a new version exists".
- **Broadcast + Presence** run on a private channel, `project:{id}`. Members can join and track presence, and only editors can broadcast. Use it for cursors, selections and live edits.

```ts
supabase.channel(`project:${id}`, { config: { private: true } })
```

## Security notes

- RLS is enabled on every table in `public`. Each policy uses `TO authenticated` together with an ownership or role check, and every UPDATE policy has both `USING` and `WITH CHECK`.
- `SECURITY DEFINER` is used in only four places, all in the unexposed `private` schema:
  - the sign-up trigger
  - the owner-membership trigger
  - the two role lookups (they avoid RLS recursion and only answer about `auth.uid()`)
- The public RPCs are `SECURITY INVOKER`, so RLS still applies to them, and they aren't granted to `anon`.
- Authorization never reads `user_metadata`.

## Angular client (`src/app/core/`)

Every service is `providedIn: 'root'`, so there is nothing to register in `app.config.ts`. When `environment.supabaseKey` is empty, `SUPABASE_CLIENT` is `null`, `AuthService.available` is `false`, and the editor runs fully offline as it does today. Any cloud call then throws `BackendError('not_configured')`.

| File | Responsibility |
|---|---|
| `supabase/supabase.client.ts` | `SUPABASE_CLIENT` token and `requireClient()` |
| `supabase/database.types.ts` | Typed schema (hand-written; regenerate with `supabase gen types`) |
| `supabase/backend-error.ts` | Maps Postgres/PostgREST/Storage errors to `BackendError.code` |
| `auth/auth.service.ts` | Session signals (`user`, `isSignedIn`, `ready`); password, magic-link and OAuth sign-in |
| `preferences/preferences.service.ts` | `prefs()` signal, loaded on sign-in; optimistic `update()` |
| `projects/project.repository.ts` | Projects CRUD, trash, `save`, versions, members |
| `projects/autosave.controller.ts` | Debounced single-flight autosave: conflict, offline and backoff handling, checkpoints |
| `projects/autosave.service.ts` | One controller per open project; flushes when the tab is hidden or closed; `cloudSave()` |
| `templates/template.repository.ts` | Public gallery, my templates, save as template |
| `storage/storage.service.ts` | Asset upload with metadata row, thumbnails, signed URLs, avatars |
| `realtime/project-channel.service.ts` | Private `project:{id}` channel: presence (throttled), broadcast, save/version events |

Typical editor wiring:

```ts
const project = await projects.get(id);
const saver = autosave.open(id, project.revision);
// on every history commit:
saver.markDirty(serializeEditState(state));    // status(): dirty -> saving -> saved
// Ctrl+S:
await autosave.cloudSave(id, 'Before colour grade');
// saver.status() === 'conflict': fetch the project, then
await saver.resolveConflict(latest.revision, /* keepLocal */ true);
```

The image itself must be uploaded with `StorageService.uploadProjectAsset()`. The document stores only the returned path, never a data URL, because the document is capped at 2 MB.

## Verification

On 2026-12-31, two anonymous test users ran 64 checks against the live project, covering both what each role can do and what it must not be able to do:

- **Auth:** the sign-up trigger creates the profile and preferences rows.
- **Preferences:** each user can read and change only their own, and invalid values are rejected.
- **Projects:** creating a project and reading it back works; clients can't write `revision` or `owner_id`.
- **Saving:** autosave returns increasing revisions, and a save on an old revision fails with `revision_conflict`.
- **Versions:** cloud save, checkpoints and restore all work; a restore keeps a backup version, and versions can't be edited.
- **Roles:**
  - outsiders can't see, save, version, restore or join the project channel;
  - viewers can read and join realtime but can't save;
  - editors can save and create versions but can't trash, delete or remove the owner.
- **Storage:**
  - each role gets the matching file access;
  - non-image uploads are rejected;
  - nobody can write into another user's avatar folder.
- **Templates:** private templates stay private, public ones are visible to signed-out visitors, and users can't create system templates.
- **Trash:** trashed projects can't be autosaved, and deleting a project removes its versions.

63 checks passed. The only failure was the CDN caching behaviour described under Storage, which turned out to be acceptable.

## Applying

The project is `ttnyxaieseayegfguemd` (`https://ttnyxaieseayegfguemd.supabase.co`). The 7 migrations were applied there with `supabase db push` on 2026-12-30. To apply new migrations, pick one of these:

1. **Supabase CLI:** `npx supabase link --project-ref ttnyxaieseayegfguemd`, then `npx supabase db push`.
2. **MCP, from a terminal Claude Code session:** apply each file in order with `apply_migration`, then run `get_advisors` (security + performance).
3. **Dashboard:** paste each file into the SQL editor in order.

Afterwards, check that the tables are exposed under *Integrations → Data API*. The migrations already include explicit `GRANT`s.
