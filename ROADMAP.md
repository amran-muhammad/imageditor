# ROADMAP.md

## Priority Definitions

- **P0 — Critical**: Blocks professional use or is a fundamental stability/architecture issue
- **P1 — Important**: Major feature gaps vs. competitors; significantly increases value
- **P2 — Nice to Have**: Polish, power-user features, long-term differentiation

---

## Phase 1 — Foundation (P0)

> Goal: Fix the architecture so the app can grow. No new visible features until the foundation is solid.

| # | Task | Rationale |
|---|---|---|
| 1.1 | **Upgrade to Angular 20** | package.json says 17.3; bring it in line with the stated target |
| 1.2 | **Decompose AppComponent** | 1,034-line God Component is untestable and unscalable. Split into: `CanvasComponent`, `ToolbarComponent`, `SidebarComponent`, `ExportBarComponent`, `DocumentTabsComponent` |
| 1.3 | **Migrate to Angular Signals** | Replace zone.js property bindings with `signal()` / `computed()` for fine-grained reactivity |
| 1.4 | **State management service** | Extract `EditorStateService` holding `docs`, `current`, `tool`, `zoom`; components inject and read signals |
| 1.5 | **Install Angular Material** | Replace hand-rolled buttons/inputs/sliders; get accessible components for free |
| 1.6 | **Install Tailwind CSS** | Eliminate 638 lines of hand-written utility CSS; unify spacing/color tokens |
| 1.7 | **Add Supabase client** | Install `@supabase/supabase-js`; wire environment config; create Supabase project (Auth + Storage + DB) |
| 1.8 | **Add routing** | `/editor`, `/login`, `/projects`, `/templates` — lazy-loaded feature modules |
| 1.9 | **Add unit tests** | `EditorStateService`, `image-ops.ts` pure functions, `AiService` — these are easy wins |

---

## Phase 2 — Core Editor UX (P0 / P1)

> Goal: Match the minimum bar set by Canva Express and Pixlr.

| # | Task | Priority |
|---|---|---|
| 2.1 | **Selection resize handles** | P0 — drag corner to resize text/shapes |
| 2.2 | **Selection rotation handle** | P0 — rotate individual items |
| 2.3 | **In-canvas text editing** | P0 — double-click to edit text in place |
| 2.4 | **Font picker** | P1 — Google Fonts integration |
| 2.5 | **Text formatting** (bold, italic, align) | P1 |
| 2.6 | **Multi-line text** | P1 |
| 2.7 | **Multi-select + group move** | P1 |
| 2.8 | **Z-order controls** (bring forward/send back) | P1 |
| 2.9 | **Arrow key nudge** (1px / 10px with Shift) | P1 |
| 2.10 | **Copy to clipboard** | P1 — `navigator.clipboard.write()` |
| 2.11 | **Pan tool** (Space + drag or hand tool) | P1 |
| 2.12 | **Eyedropper / color sampler** | P1 |
| 2.13 | **Social media size presets** in Crop tab | P1 — Instagram, Twitter, Facebook, LinkedIn |

---

## Phase 3 — Layer System (P1)

> Goal: Enable the kind of compositing that separates a toy editor from a professional one.

| # | Task | Priority |
|---|---|---|
| 3.1 | **Layer data model** | P1 — `Layer { id, name, visible, locked, opacity, blendMode, items }` |
| 3.2 | **Layer panel UI** | P1 — list, reorder (drag), show/hide, lock, rename |
| 3.3 | **Per-layer opacity** | P1 |
| 3.4 | **Blend modes** | P1 — Multiply, Screen, Overlay, Soft Light, Hard Light |
| 3.5 | **Custom image layer** | P1 — place a logo/watermark/overlay image |
| 3.6 | **Layer merge / flatten** | P1 |

---

## Phase 4 — Advanced Adjustments (P1)

> Goal: Match Lightroom-style non-destructive editing.

| # | Task | Priority |
|---|---|---|
| 4.1 | **Histogram display** | P1 — live RGB histogram in Adjust panel |
| 4.2 | **Levels adjustment** | P1 — black/white/mid point input sliders |
| 4.3 | **Curves adjustment** | P1 — cubic spline control points per channel |
| 4.4 | **HSL panel** (Hue, Saturation, Luminance per color range) | P1 |
| 4.5 | **Before/after split view** | P1 — draggable divider |
| 4.6 | **Color temperature** (Kelvin slider) | P2 |
| 4.7 | **Noise reduction** | P2 |

---

## Phase 5 — Cloud & Auth (P1)

> Goal: Use the already-connected Supabase project for persistence and user accounts.

| # | Task | Priority |
|---|---|---|
| 5.1 | **Auth: Sign up / Sign in** (email + OAuth) | P1 |
| 5.2 | **Auth guards** on /projects, /editor | P1 |
| 5.3 | **Project save to Supabase Storage** | P1 — serialize EditState JSON + image blob |
| 5.4 | **Project list page** | P1 — browse, open, delete saved projects |
| 5.5 | **Auto-save** (debounced on edit) | P1 |
| 5.6 | **Share link** (public read-only export URL) | P2 |
| 5.7 | **Template gallery** (Supabase DB + Storage) | P2 |
| 5.8 | **Collaboration** (Supabase Realtime) | P2 |

---

## Phase 6 — Export & Integration (P2)

| # | Task | Priority |
|---|---|---|
| 6.1 | **Batch export** (all open docs as ZIP) | P2 |
| 6.2 | **Export to PDF** | P2 |
| 6.3 | **Print dialog** | P2 |
| 6.4 | **Social share** (Twitter, Instagram direct) | P2 |
| 6.5 | **SVG export** of text/shape overlays | P2 |

---

## Phase 7 — AI Expansion (P2)

| # | Task | Priority |
|---|---|---|
| 7.1 | **AI upscale** (ESRGAN 2×/4×) | P2 |
| 7.2 | **AI colorize** (grayscale → color) | P2 |
| 7.3 | **AI face retouch** (skin smooth, teeth) | P2 |
| 7.4 | **AI caption / alt-text generation** | P2 |
| 7.5 | **AI style transfer** | P2 |

---

## Phase 8 — Polish & Accessibility (P2)

| # | Task | Priority |
|---|---|---|
| 8.1 | **Dark / light / system theme** | P2 |
| 8.2 | **Pinch-to-zoom** on touch devices | P2 |
| 8.3 | **Full ARIA labels** + keyboard toolbar nav | P2 |
| 8.4 | **Undo/Redo history panel** | P2 |
| 8.5 | **Onboarding tour** (first visit) | P2 |
| 8.6 | **Toast notifications** | P2 |
| 8.7 | **Healing brush** | P2 |
| 8.8 | **Clone stamp** | P2 |
| 8.9 | **Grid + snap to grid** | P2 |
| 8.10 | **Ruler** | P2 |

---

## Competitor Gap Summary

| Feature | Canva | Photopea | Pixlr | Figma | Adobe Express | This App |
|---|---|---|---|---|---|---|
| Layers | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Resize handles | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Font picker | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Curves | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| AI bg remove | ✅ | ❌ | ✅ | ❌ | ✅ | ✅ |
| AI magic eraser | ✅ | ❌ | ✅ | ❌ | ✅ | ✅ |
| Cloud save | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Templates | ✅ | ❌ | ✅ | ✅ | ✅ | ❌ |
| Collaboration | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Copy to clipboard | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Multi-select | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Blend modes | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
