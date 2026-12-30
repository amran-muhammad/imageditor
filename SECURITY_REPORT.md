# Security Report: Image Editor

| | |
|---|---|
| **Audit date** | 2026-12-30 |
| **Commit** | `b204c8c`, plus the working-tree state of `supabase/migrations/` at 23:40 local |
| **Method** | Read-only static review. Front-end findings come from reading the source and running `npm audit`. Backend findings come from reading the SQL migrations and the `src/app/core/` client layer, applying Supabase/Postgres RLS guidance |
| **Not done** | Nothing was executed against a database or a deployed site |
| **Companion reports** | [BUG_REPORT.md](BUG_REPORT.md) · [QA_REPORT.md](QA_REPORT.md) |

> **The backend is a moving target.** `supabase/` and `src/app/core/` were committed *during* this audit (`3d00fe3`, `b204c8c`). Two migration files have uncommitted edits in progress (`20261230170000_foundation.sql`, `20261230170300_projects_and_members.sql`). One reviewer finding (the `projects` INSERT…RETURNING RLS failure) was already fixed in the working tree before this report was written, so it's listed as resolved. Re-run this review once the backend settles.
>
> **Status labels:** **Proven from code** = the defect follows directly from the text, with no assumption about runtime defaults. **Suspected** = static reasoning that depends on Supabase/Postgres behaviour this review didn't execute. Nothing here was exploited against a live system.

## Summary

| ID | Finding | Area | Severity | Status |
|---|---|---|---|---|
| SEC-01 | An editor can make themselves project **owner** via `owner_id`, then delete the project or manage members | Supabase RLS / grants | **High** (Critical if confirmed) | Suspected |
| SEC-02 | Editors can insert `project_versions` directly: they can break version numbering, forge snapshots and bypass the storage cap | Supabase grants | Medium | Suspected |
| SEC-03 | Realtime DELETE events on `project_members` leak who belongs to which project, across tenants | Supabase Realtime | Medium | Suspected |
| SEC-04 | SVG uploads allowed in the **public** `template-assets` bucket (stored XSS / phishing on the storage origin) | Supabase Storage | Medium | Suspected |
| SEC-05 | Third-party code runs in the AI worker from jsDelivr (a **dev** build of onnxruntime-web) with no Subresource Integrity check; the model comes from a mutable `resolve/main` URL and is cached forever without verification | Front-end supply chain | Medium | Proven from code |
| SEC-06 | No Content-Security-Policy | Front-end hardening | Medium | Proven from code |
| SEC-07 | Vulnerable dependencies: `sharp`/libvips/libheif (via transformers.js → onnxruntime-node), `tar`, `semver` | Dependencies | Medium (build/dev machines; not shipped to browsers) | Proven (`npm audit`) |
| SEC-08 | Former members can reclaim orphaned files of a deleted project (client-chosen project ids; no server-side cleanup) | Supabase Storage | Low–Medium | Suspected |
| SEC-09 | No quotas: client-reported `byte_size`; unlimited assets, avatars and versions | Abuse / cost | Low–Medium | Suspected |
| SEC-10 | `save_project` reports "revision conflict" to viewers and for trashed projects, so the client loops on "conflict" | Supabase RPC | Low (integrity/UX) | Proven from code |
| SEC-11 | Owners can add any user without their consent and rewrite membership columns | Supabase RLS | Low | Suspected |
| SEC-12 | Anyone can publish to the public template gallery and rank above system templates | Supabase RLS | Low | Suspected |
| SEC-13 | Auth uses the implicit flow with the session in `localStorage`; PKCE is recommended | Auth | Low | Proven from code |
| SEC-14 | Smaller items: presence spoofing, anon `USAGE` on `private`, writes on trashed projects, raw Postgres messages passed toward the UI | Mixed | Low | Mixed |
| – | `projects` INSERT … RETURNING blocked by the SELECT policy | Supabase RLS | – | **Resolved in working tree** |

**No Critical issue is confirmed.** The front end has no XSS sinks: no `innerHTML`, no `bypassSecurityTrust*`, and all user text (layer names, file names, toasts) goes through Angular interpolation. Photos are processed on the device. No secrets are committed.

---

## Backend (Supabase)

### SEC-01: Editor → owner takeover through `projects.owner_id`
- **Status:** Suspected. It depends on the project's default table privileges, which this review couldn't check (`supabase/config.toml` isn't in the repo).
- **Severity:** High; Critical if confirmed. An existing editor can become owner, then `DELETE` the project, manage members, and trash or restore it. Reach is limited to people already invited as editors.
- **Location:** `supabase/migrations/20261230170300_projects_and_members.sql`:
  - The column-level `grant update (title, description, width, height, document, thumbnail_path, deleted_at) on public.projects` (about line 194).
  - The `"projects: editors update"` policy.
  - `private.projects_before_update()` guards `revision` and `deleted_at` but not `owner_id`.
- **Fingerprint:** `projects_and_members.sql · grant update(cols) + editors update policy · column grant doesn't revoke Supabase's default table-wide privileges`
- **Scenario:**
  1. Standard Supabase projects grant `ALL` on new `public` tables to `anon` and `authenticated` through default privileges.
  2. The migration adds a column-limited UPDATE grant but never runs `revoke all on public.projects from anon, authenticated` first, so the table-wide UPDATE privilege remains.
  3. An editor sends `PATCH /rest/v1/projects?id=eq.<id>` with `{"owner_id":"<editor uid>"}`.
  4. RLS passes (`has_project_role(id,'editor')`) and the trigger allows it.
  5. The `"projects: owner deletes"` policy (`auth.uid() = owner_id`) now lets the editor delete the project.
- **Same mechanism:** `last_saved_by` and `created_at` are also client-writable.
- **How to confirm:** In a local stack, `supabase start`, apply the migrations, sign in as an editor, send the PATCH above, and check `owner_id`.
- **Suggested fix:**
  - Explicitly `revoke all on all tables in schema public from anon, authenticated` (or per table) before the explicit grants.
  - Add `if new.owner_id is distinct from old.owner_id then raise exception … using errcode='42501'` (and the same for `created_at`) to `projects_before_update`.

### SEC-02: Direct `INSERT` on `project_versions`
- **Status:** Suspected.
- **Severity:** Medium. An editor can permanently break saving for the project's owner and other collaborators.
- **Location:** `20261230170400_versions_autosave_cloud_save.sql`: `grant select, insert, delete on public.project_versions to authenticated` (line 53), plus the `max(version_number)+1` numbering in the RPCs.
- **Scenario:**
  - An editor inserts a row with `version_number = 2147483647`. Every later `create_project_version` or `restore_project_version` then fails with "integer out of range".
  - Editors can forge `kind='manual'`/`'restore'` rows with arbitrary documents.
  - Direct inserts bypass the 20-autosave cap (2 MB rows, unlimited count).
  - Direct inserts skip the RPC's `FOR UPDATE` lock, so they can race RPC numbering (23505).
- **Suggested fix:** Revoke `INSERT` on `project_versions` from `authenticated`; route all writes through the RPCs; add a per-project cap.

### SEC-03: Realtime DELETE events leak membership
- **Status:** Suspected. It relies on documented Supabase behaviour: RLS isn't applied to DELETE change payloads, which carry the primary key.
- **Severity:** Medium. Any signed-in user can watch every membership removal across all tenants (`project_id` + `user_id` pairs).
- **Location:** `20261230170600_realtime.sql` adds `project_members` to the `supabase_realtime` publication. Its primary key is `(project_id, user_id)`.
- **Suggested fix:** Remove `project_members` from the publication and broadcast roster changes on the private project channel, or give the table a surrogate key.

### SEC-04: SVG in the public `template-assets` bucket
- **Status:** Suspected. It depends on Storage serving the object inline as `image/svg+xml`.
- **Severity:** Medium. Script runs on the project's storage origin, enabling phishing pages, or stored XSS if the app ever embeds the file with `<object>`, `<iframe>` or `innerHTML`.
- **Location:** `20261230170500_assets_and_storage.sql` (the allowed MIME list for `template-assets`); `src/app/core/storage/storage.paths.ts:9` maps `svg`.
- **Note:** The MIME check uses the client-declared `Content-Type`, so the public bucket also works as free file hosting.
- **Suggested fix:** Disallow SVG in public buckets, or sanitize it server-side and serve it with `Content-Disposition: attachment`.

### SEC-08: Orphaned project files can be reclaimed
- **Status:** Suspected.
- **Severity:** Low–Medium.
- **Location:**
  - `project.repository.ts` (delete), `storage.service.ts` (`removeAllProjectFiles`).
  - The projects INSERT policy lets the client choose `id`.
  - Storage policies key on the `{project_id}/…` path.
- **Scenario:**
  1. A project is deleted, but its files remain because client-side cleanup was skipped or failed.
  2. A former collaborator who knows the old id inserts a new project with **that id**.
  3. They become its owner and can list and read the old files.
- **Related:** `removeAllProjectFiles` can loop forever when RLS silently removes 0 objects.
- **Suggested fix:** Server-side cleanup (a trigger or Edge Function); generate `projects.id` server-side only.

### SEC-09: No quotas
- **Status:** Suspected.
- **Severity:** Low–Medium (cost and abuse).
- **Location:** `project_assets.byte_size` and `mime_type` are client-reported; there's no per-user cap on assets, versions or avatars (old avatars aren't deleted).
- **Suggested fix:** Fill size and type from `storage.objects.metadata` in a trigger; enforce per-user limits in policies or RPCs.

### SEC-10: Misleading `revision_conflict`
- **Status:** Proven from code.
- **Severity:** Low.
- **Location:** `save_project` in `20261230170400_…sql`. When RLS blocks a viewer, or the project is trashed, the UPDATE matches 0 rows. The fallback SELECT still sees the row, so the function raises `revision_conflict`. The client maps that to `'conflict'` (`backend-error.ts`), and "keep my version" loops forever.
- **Suggested fix:** Check the role and `deleted_at` first and raise 42501 or P0002.

### SEC-11 to SEC-14: Low
- **SEC-11:** The owner can insert any `user_id` as a member without consent, which exposes the victim's profile through `shares_project_with`. The member UPDATE grant covers every column (`user_id`, `project_id`, `invited_by`). *Fix:* an invite/accept flow and a role-only column grant.
- **SEC-12:** Any user can set `templates.is_public = true` and a negative `sort_order` to rank above system templates. There's no moderation and `tags` has no size limit.
- **SEC-13:** `auth.service.ts` uses the default implicit flow (tokens in the URL hash) and the session lives in `localStorage`, so an XSS would steal it. *Fix:* `flowType: 'pkce'`. `redirectTo: location.origin` isn't attacker-controlled, but the dashboard redirect allow-list should be checked (it isn't in the repo).
- **SEC-14:**
  - Presence payloads are client-set, so a member can impersonate another user's name or cursor.
  - `grant usage on schema private to … anon` is unnecessary; this is harmless only while `private` isn't an exposed API schema (`config.toml` is missing).
  - Trashed projects still accept title, thumbnail and asset writes.
  - Raw Postgres messages are passed into `BackendError` and may reach the UI.

### Resolved during the audit
- **`ProjectRepository.create()` blocked by RLS.** `INSERT … RETURNING` is checked against the SELECT policy before the owner membership row exists. The working-tree policy now reads `(select auth.uid()) = owner_id or private.has_project_role(id, 'viewer')`, with a comment explaining why. Verify it with a local test.

### Done well (backend)
- RLS is enabled on every public table. UPDATE policies have both `USING` and `WITH CHECK`, and `auth.uid()` is wrapped in `(select …)`.
- Membership helpers are `SECURITY DEFINER` with `search_path = ''`, live in a non-exposed `private` schema, and have execute revoked from `public`, so there's no RLS recursion on `project_members`.
- Public RPCs are `SECURITY INVOKER` with execute revoked from `anon`. Optimistic concurrency (`revision` bumped by a trigger, `WHERE revision = base`) is correct, and version numbering inside the RPCs is serialized with `FOR UPDATE`.
- Storage path ownership is enforced **in policies**, not just in client code. The project-assets bucket is private and served through signed URLs.
- Realtime uses private channels with RLS on `realtime.messages`: viewers receive, and only editors broadcast.
- No service-role key or JWT secret is committed; `environment*.ts` contain only the public project URL and an empty anon key.

---

## Front end (editor)

### SEC-05: Unpinned third-party code in the AI worker
- **Status:** Proven from code.
- **Severity:** Medium. The code runs with the app's origin privileges inside the worker: same-origin `fetch` with cookies, `IndexedDB` and `CacheStorage`. Reach: every user who opens an AI tool.
- **Location:** `src/app/ai/ai.worker.ts`:
  - `:43`: `ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0-dev.20250409-89f8206ba4/dist/'`. A **dev** prerelease, loaded with no Subresource Integrity check.
  - transformers.js also fetches its ONNX runtime from jsDelivr by default.
  - `:7`: `INPAINT_MODEL_URL = 'https://huggingface.co/…/resolve/main/…'` points at a **mutable branch**.
  - `fetchCached` (`:54`) stores the model in Cache Storage **forever**, with no hash check and no size check against `content-length`.
- **Impact:** A compromised CDN path or model repository serves code or models to every user. A corrupted or truncated download stays cached, and the AI fails permanently until site data is cleared.
- **Suggested fix:**
  - Self-host the ORT wasm/mjs files and models under `/assets` (or pin exact release versions with SRI, using a hashed import map for the `.mjs`).
  - Pin the model to a commit hash (`/resolve/<sha>/`) and verify a SHA-256 before caching.
  - Version the cache key.

### SEC-06: No Content-Security-Policy
- **Status:** Proven from code.
- **Severity:** Medium (defence in depth; it matters more once Supabase sessions live in `localStorage`, see SEC-13).
- **Location:** `src/index.html` has no CSP `<meta>`, and the repo has no hosting config defining security headers.
- **Suggested fix:** A CSP along these lines:
  - `default-src 'self'`
  - `script-src 'self' 'wasm-unsafe-eval'`
  - `worker-src 'self' blob:`
  - `connect-src 'self' https://*.supabase.co https://huggingface.co https://*.hf.co https://cdn.jsdelivr.net`
  - `img-src 'self' blob: data:`
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`
  - `font-src https://fonts.gstatic.com`

  Plus `X-Content-Type-Options: nosniff`, `Referrer-Policy` and `frame-ancestors 'none'` (or `X-Frame-Options`) at the host.

### SEC-07: Vulnerable dependencies (`npm audit --omit=dev`)
- **Status:** Proven (`npm audit` output).
- **Severity:** Medium for developer and CI machines. None of these packages are bundled into the browser build; transformers.js's web build doesn't use `sharp`.

| Package | Severity | Path | Fix |
|---|---|---|---|
| `sharp` (libvips CVE-2026-33327/33328/35590/35591; libheif advisories) | High | `@huggingface/transformers@3.8.1` → `onnxruntime-node` / `sharp` | `@huggingface/transformers@4.x` (semver-major) |
| `tar@7.5.24` (symlink containment bypass, extraction hang) | High | `@angular/cli` → `pacote`; transformers → `onnxruntime-node` | `npm audit fix` |
| `semver` (ReDoS in range parsing) | Moderate | transitive | `npm audit fix` |

- **Suggested fix:** Run `npm audit fix`. Plan the transformers.js 4.x upgrade, or install it with `--omit=optional` / `overrides` so `onnxruntime-node` and `sharp` aren't installed for a browser-only app.

### Front-end items checked and found safe
- **XSS:** no `innerHTML`, `[innerHTML]`, `bypassSecurityTrust*`, `eval` or `new Function`. User-controlled strings (file names, layer names, text, URL errors) are rendered by interpolation only.
- **Open from URL:** this is a client-side `fetch` of a URL the user typed, so there's no server and no SSRF. Requests carry no credentials (the default `same-origin` mode). Only `image/*` responses are accepted. The user's IP is revealed to that host, as expected.
- **Downloads:** the file name comes from the user and is sanitized by the browser.
- **Clipboard:** reads happen only on a user gesture through the async Clipboard API, which is permission-gated.
- **Privacy claim:** "AI runs on your device. Photos are never uploaded" is **accurate today**. Only model files are downloaded from Hugging Face and jsDelivr, which do see the IP and timing. **Revisit this wording when Supabase cloud save ships.**
- **Drag and drop:** `JSON.parse` of the custom `application/x-ie-asset` payload has no `try/catch` (a crash only, no injection). See QA_REPORT §6.

## Recommended order of work
1. **SEC-01**, then SEC-02 and SEC-03. Verify each against a local Supabase stack (`supabase start`, then sign in as editor or viewer and replay the requests). Add pgTAP or SQL tests for every policy.
2. **SEC-05 and SEC-06**: self-host and pin the AI runtime and models; add a CSP.
3. **SEC-07**: `npm audit fix`; drop or upgrade the transformers.js Node dependencies.
4. SEC-04, SEC-08 and SEC-09 before the template gallery or project sharing goes public.
5. The remaining Low items with the cloud-save rollout.
