# TECH_DEBT.md

## Critical Debt (Must Fix Before Scaling)

### TD-01 — God Component Anti-Pattern
**File:** `src/app/app.component.ts` (1,034 lines)  
**Problem:** The entire application — state management, rendering, event handling, AI orchestration, export logic, history, tools, keyboard shortcuts — lives in a single component. This makes testing impossible, feature work risky (every change risks breaking an unrelated part), and onboarding new developers very slow.  
**Fix:** See TODO items #6–#10. Extract `EditorStateService`, split into 5+ components.  
**Effort:** High — 3–5 days  

---

### TD-02 — Wrong Angular Version
**File:** `package.json`  
**Problem:** The project brief says Angular 20 with Signals, Angular Material, and Tailwind. The actual installed version is Angular **17.3** with none of those extras. Any new code written for Angular 20 APIs (new control flow `@if/@for`, defer blocks, improved signals) will not compile.  
**Fix:** `ng update @angular/core@20 @angular/cli@20 --force`; migrate `*ngIf`/`*ngFor` to `@if`/`@for`; then install Material and Tailwind.  
**Effort:** Medium — 1–2 days  

---

### TD-03 — No Angular Signals
**File:** `src/app/app.component.ts`  
**Problem:** All reactive state uses plain class properties with zone.js dirty-checking. Every mouse move event (pointer tracking, zoom, crop drag) triggers a full component check. With Angular 20 signals this would be fine-grained and far more performant.  
**Fix:** Migrate `docs`, `current`, `tool`, `zoom`, `cropRect`, `selected`, `aiBusy`, `loading`, `error` to `signal()`. Derive computed values with `computed()`.  
**Effort:** Medium — 2–3 days (after TD-02)  

---

### TD-04 — No Tests
**File:** `src/app/app.component.spec.ts` (empty)  
**Problem:** Zero test coverage. `image-ops.ts` contains 200 lines of pure functions that are trivially testable. `AiService` message passing is unit-testable with a mock Worker. The state service (once extracted) can be tested in isolation.  
**Fix:** Write unit tests for `image-ops.ts` functions first (high ROI). Then service tests. Component tests via Angular Testing Library.  
**Effort:** Medium — ongoing  

---

### TD-05 — Inline Types / Interfaces in Component
**File:** `src/app/app.component.ts` lines 10–28  
**Problem:** `Tab`, `Tool`, `ShapeKind`, `BgMode`, `Format`, `Pt`, `Rect`, `Stroke`, `LabelItem`, `ShapeItem`, `Item`, `EditState`, `ImageDoc` are all declared inside the component file. They cannot be imported by any other component or test without creating a circular dependency.  
**Fix:** Move to `src/app/models/editor.models.ts` and export.  
**Effort:** Low — 1 hour  

---

## High Debt

### TD-06 — `eraseStrokes` Outside History
**File:** `src/app/app.component.ts` line 118  
**Problem:** `eraseStrokes: Stroke[]` is a component property, not part of `EditState`. This means erase brush strokes are **not undoable** and are silently dropped when undo/redo navigates history.  
**Fix:** Move `eraseStrokes` into `EditState`. Adjust `snapshot()`, `bake()`, and `afterHistory()` to include it.  
**Effort:** Low — 2 hours  

---

### TD-07 — `measureCtx` Created at Field Initialisation
**File:** `src/app/app.component.ts` line 134  
```typescript
private measureCtx = document.createElement('canvas').getContext('2d')!;
```  
**Problem:** This calls `document.createElement` synchronously at class construction time, before Angular has mounted the component. It throws in any SSR context and is fragile in test environments.  
**Fix:** Lazy-initialize in `ngOnInit()` or on first use.  
**Effort:** Low — 30 minutes  

---

### TD-08 — Magic Numbers Throughout Rendering
**File:** `src/app/app.component.ts`, `src/app/image-ops.ts`  
**Problem:** Values like `50` (MAX_HISTORY), `10000` (MAX_OUTPUT_PX), `1600` (PREVIEW_MAX_PX), `0.35` / `0.65` (vignette shape constants), `0.22` (fade lift constant) are either unexplained constants or scattered magic numbers.  
**Fix:** Define all rendering constants in `src/app/constants/editor.constants.ts` with documentation comments.  
**Effort:** Low — 1 hour  

---

### TD-09 — `loadFromUrl()` Has No Timeout
**File:** `src/app/app.component.ts` line 192  
**Problem:** `fetch(url)` with no `AbortController` timeout. A slow server will leave the spinner running indefinitely.  
**Fix:** Wrap with `AbortController` + `setTimeout(() => controller.abort(), 15000)`.  
**Effort:** Low — 30 minutes  

---

### TD-10 — AI Worker Not Cancelled on Doc Close
**File:** `src/app/app.component.ts` `removeDoc()` / `runAi()`  
**Problem:** If the user closes a document while AI is processing it, `bake()` fires when the Worker responds. It calls `this.doc` which now points to a different document or is undefined.  
**Fix:** Store `currentDocId` at `runAi()` start; in the callback, verify `this.doc?.id === currentDocId` before `bake()`.  
**Effort:** Low — 1 hour  

---

### TD-11 — Thumbnail Strip Shows Stale State
**File:** `src/app/app.component.html` line 196  
```html
<img [src]="d.state.src" [alt]="d.name">
```  
**Problem:** Thumbnail shows only the base image blob (`state.src`), not a composited preview with strokes, text, filters, and frames. After drawing on an image the thumbnail still shows the original.  
**Fix:** Generate a small composite thumbnail (`paint()` at ~128px) on each edit, store as `doc.thumb`, use in the strip.  
**Effort:** Medium — 1 day  

---

### TD-12 — Single-Point Stroke Bug
**File:** `src/app/app.component.ts` `strokePaths()` line 879  
```typescript
if (st.points.length === 1) ctx.lineTo(st.points[0].x + 0.01, st.points[0].y);
```  
**Problem:** A single-point stroke (tap without drag) uses a 0.01px line to force a dot. With `lineCap: 'round'` this produces a circle but the shape depends on sub-pixel rendering. The correct approach is `ctx.arc()` for a crisp dot.  
**Fix:** Replace the `0.01` hack with `ctx.arc(p.x, p.y, st.size/2, 0, Math.PI*2); ctx.fill()`.  
**Effort:** Low — 30 minutes  

---

### TD-13 — `presetThumbs` Computed on Every Image Load
**File:** `src/app/app.component.ts` `makePresetThumbs()` line 960  
**Problem:** Generates 12 canvas thumbnails (72×72px each) synchronously on the main thread every time a new image loads. For large images, this is visibly slow.  
**Fix:** Offload to a Worker, or at minimum run the 12 renders inside a `requestIdleCallback` loop so they don't block the UI.  
**Effort:** Medium — 1 day  

---

### TD-14 — No Content Security Policy
**File:** `src/index.html`  
**Problem:** No `<meta http-equiv="Content-Security-Policy">` header. The app loads models from `huggingface.co` and `cdn.jsdelivr.net`; without a CSP this is wide open to XSS.  
**Fix:** Add CSP header in `angular.json` server configuration or via `index.html` meta tag, whitelisting `*.huggingface.co` and `cdn.jsdelivr.net` for `connect-src`.  
**Effort:** Low — 2 hours  

---

### TD-15 — No `trackBy` on `*ngFor` Lists
**File:** `src/app/app.component.html` (multiple `*ngFor` without `trackBy`)  
**Problem:** `*ngFor` over `tabs`, `filters`, `docs`, `items`, `stickers` re-creates DOM nodes on every change detection cycle.  
**Fix:** Add `trackBy` functions for each list. With Signal migration this largely goes away.  
**Effort:** Low — 1 hour  

---

## Dependency Debt

| Package | Issue |
|---|---|
| `onnxruntime-web@1.22.0-dev.*` | Using a **dev pre-release** version. Should pin to a stable release when available. |
| `@huggingface/transformers@^3.8.1` | Semver `^` allows minor bumps that could break ONNX model format. Pin to exact version. |
| `@angular/cli@^17.3.8` | Outdated. Must upgrade to Angular 20 target. |
| No `@supabase/supabase-js` | Listed as available in project brief but not installed. |
| No `@angular/material` | Listed as available in project brief but not installed. |
| No Tailwind | Listed as available in project brief but not installed. |

---

## Summary Scorecard

| Category | Score | Notes |
|---|---|---|
| Architecture | 2/10 | God Component; no services; no routes; no tests |
| Code Quality | 6/10 | Clean logic, well-named; hurt by lack of separation |
| Performance | 5/10 | Good canvas pipeline; blocked by sync thumbnail gen + zone.js |
| Accessibility | 2/10 | No ARIA; minimal keyboard nav; no screen reader support |
| Test Coverage | 0/10 | Zero tests |
| Feature Completeness | 4/10 | Strong core; missing layers, cloud, transform handles |
| Maintainability | 3/10 | Hard to onboard; no components to target; no tests to protect |
