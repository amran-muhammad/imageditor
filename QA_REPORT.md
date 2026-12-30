# QA Report: Image Editor

| | |
|---|---|
| **Audit date** | 2026-12-30 |
| **Commit** | `b204c8c` + uncommitted performance work |
| **Type** | Read-only senior QA audit; nothing was fixed |
| **Companion reports** | [BUG_REPORT.md](BUG_REPORT.md) (each defect with repro steps) · [SECURITY_REPORT.md](SECURITY_REPORT.md) |

## 1. Verdict

The editor works for the main single-image flow: open, adjust, filter, draw, text, export. Rendering, the blob-URL lifecycle and image loading are handled carefully. The weak spots are **state integrity around async operations** and **protecting the user's work**:

- **Edits can be lost or misplaced, with no warning:**
  - A crop that finishes after a tab switch is written into the wrong document's history (BUG-01).
  - Edits made during AI processing vanish from the result (BUG-05).
  - Leaving the page discards everything without asking (BUG-09).
- **AI processing has no cancel.** A stalled download locks the UI until reload, and reloading loses the work (BUG-06).
- **The tests don't run** (BUG-12). The editor itself has three trivial tests and none for history, rendering or input, which is where every confirmed bug lives.

**Release recommendation:** fix BUG-01, BUG-05, BUG-09 and BUG-06, and get `ng test` running (BUG-12), before calling this production-ready. The rest can go to the backlog.

| Category | Confirmed | Suspected / observations |
|---|---:|---:|
| Bugs, broken states, race conditions | 12 | 5 |
| Bad UX / accessibility | 3 of the bugs above | 14 |
| Memory | 1 | 4 |
| Code smells | – | 12 |
| Security | see [SECURITY_REPORT.md](SECURITY_REPORT.md) | |

"Confirmed" means a failing automated repro exists (`qa-bug-hunt/repros/qa-repros.spec.ts`; run output in `qa-bug-hunt/evidence/qa-repros-final.txt`: 11 of 11 failing as predicted). Everything else here comes from reading the code and is labelled as such.

## 2. Race conditions

| # | Race | Status | Ref |
|---|---|---|---|
| R1 | `bake()` awaits `toBlob`, then snapshots `this.doc`. If the user switches tabs meanwhile, history is written to the wrong document | Confirmed | BUG-01 |
| R2 | The AI result is baked from the pre-processing state, overwriting edits made meanwhile | Confirmed | BUG-05 |
| R3 | `makeThumb` finishes after its source was released, leaking a URL | Confirmed | BUG-08 |
| R4 | Ctrl+Z during a slider drag leaves `sliderActive` set, so later changes have no undo step | Suspected | BUG-14 |
| R5 | Double-pressing Enter or "Apply crop" starts two bakes from the same pre-crop state, giving a duplicate "Crop" history entry. Harmless but untidy | Suspected (code) | – |
| R6 | A window `keydown` handler and focused-button activation both react to Enter | Suspected | BUG-13 |

Handled well:
- `loadCurrentImage` re-checks `this.doc === doc && doc.state.src === src` after each `await`, so a fast tab switch never shows the wrong image.
- `AiService` rejects every pending call when the worker crashes, and recreates the worker.
- Model downloads are de-duplicated with a shared promise, which is reset on failure.

## 3. Broken states

| State | How you get there | Way out | Ref |
|---|---|---|---|
| `aiBusy` stuck `true` | Model download stalls or the worker hangs | Reload only, which loses work | BUG-06 |
| Half-built layer and console errors | Pressing a tool shortcut mid-drag | Release the mouse; Undo | BUG-03 |
| Document tab with an empty stage | Opening HEIC, a corrupt file, or an SVG with `foreignObject` | Close the tab | BUG-17 |
| Crop output with transparent gaps | Rotate or resize with a crop selection active | Undo | BUG-02 |
| Redo permanently lost | A no-op Shape click | None | BUG-04 |
| A panel disappears for good | A stale or corrupted `image-editor.layout.v1` in localStorage. `loadLayout` (`ui/layout.ts:45`) doesn't validate `dock`, `weight` or width ranges | Window → Reset layout | observation |

## 4. Bad UX

| # | Issue | Where | Severity |
|---|---|---|---|
| U1 | **No unsaved-changes warning, and dropping a file anywhere outside the canvas navigates away** | BUG-09 | High |
| U2 | **The busy overlay covers only the canvas.** Panels, sliders, rotate and the Delete key stay live during AI work, and those edits are then discarded | BUG-05 | High |
| U3 | **No Cancel for AI tasks**, and no time estimate before the 28 MB download | BUG-06 | Medium |
| U4 | **Crop, Remove background and Magic erase silently flatten the image.** Text, stickers and shapes stop being editable layers and adjustments reset to 0, with no warning or explanation (History can undo it) | `bake()` `app.component.ts:1110` | Medium |
| U5 | **The selection handles are decorative.** The four corner squares look like resize handles, but dragging them moves the layer; on-canvas scale/rotate doesn't exist | `paint()` overlay; `onPointerDown` | Medium |
| U6 | **Arrow keys, Delete and letter shortcuts fire while a slider, checkbox or button has focus** | BUG-07, BUG-13 | Medium |
| U7 | **Strokes are hit-tested by bounding box.** Clicking empty space near a long diagonal stroke selects it and drags it | `hitLayer`/`layerBox` | Low |
| U8 | **Text and stickers don't rotate or flip with the image**: they're drawn screen-aligned, while shapes and strokes do rotate | `paint()` label branch | Low (may be intended; it should be a deliberate choice) |
| U9 | **Auto enhance replaces any manual adjustments** instead of building on them | `autoEnhance()` | Low |
| U10 | **Resize fails silently**: an empty or 0 width does nothing, with no feedback | `applyResize()` | Low |
| U11 | **Open from URL fails on most sites** (CORS) and has no timeout, so a hanging server leaves the spinner indefinitely | `loadFromUrl()` | Low |
| U12 | **Ctrl+wheel zooms around the centre**, not the cursor, and the view jumps | `setZoom()` / `fitToStage()` | Low |
| U13 | **Escape commits a rename; Lock doesn't prevent deletion or edits** | BUG-11, BUG-10 | Low |
| U14 | **AI error toasts show raw exception text** (`'AI processing failed: ' + e.message`), which can be technical, e.g. ORT wasm errors | `runAi()` | Low |

### Accessibility

| # | Issue | Where |
|---|---|---|
| A1 | Dialogs set `aria-modal="true"` but have no focus trap, no `aria-labelledby`, and focus isn't returned to the opener on close | `app.component.html:211-212` |
| A2 | Document tabs (`div role="tab"`), layer rows and asset tiles are clickable `div`s: not focusable, and no Enter/Space activation | template |
| A3 | Canvas editing is pointer-only (no keyboard way to place text, draw shapes or crop). Expected for a pixel editor, but layer selection could be keyboard-driven through the Layers panel | – |
| A4 | Slider keys are hijacked when a layer is selected | BUG-07 |

## 5. Memory

| # | Finding | Status |
|---|---|---|
| M1 | A thumbnail blob URL leaks when an image is closed right after opening | Confirmed (BUG-08) |
| M2 | **History stores a full `structuredClone` of the state per step** (60 steps per document). Every step copies every brush point of every layer: 50 strokes × 500 points × 60 steps ≈ 1.5 M point objects per document | Observation; recommend structural sharing |
| M3 | **AI on large photos needs about 4–5 copies of the full image at once**: main-thread `getImageData`, the transferred buffer, the worker's CHW copy, the model output and the RGBA output. A 24 MP photo needs about 400–500 MB, which can crash mobile tabs | Suspected |
| M4 | The AI worker and its loaded models (about 45 MB of model weights plus the wasm heap) are never released after use | Observation |
| M5 | Each undo or redo across a crop or AI step re-decodes the full image (no decoded-image cache) | Observation (performance, not a leak) |

Handled well:
- Blob URLs are revoked when they leave history or a document closes.
- `ImageBitmap`s are closed.
- Export canvases are freed right after encoding.
- Listeners and observers are removed in `ngOnDestroy`.

## 6. Edge cases checked

| Case | Result |
|---|---|
| Open 2+ files at once | Works. The last one is selected |
| Close the last document | Works. Caches reset |
| 61+ history steps | Works. Oldest steps dropped, baked images freed |
| Undo or redo across crop / AI | Works. The image is reloaded each time |
| > 40 layers | Works. Switches to the virtual list (performance work) |
| Rotate four times; flip with rotate | Works (labels stay upright, see U8) |
| Resize width empty / 0 / > 10000 | Silent no-op / silent no-op / error toast |
| Non-image file | Toast "Please choose an image file." |
| HEIC / corrupt file / SVG with `foreignObject` | Broken tab or export failure (BUG-17) |
| Photo > 16384 px per side | Opens, but export and AI fail (BUG-15) |
| Tool shortcut pressed mid-drag | TypeError (BUG-03) |
| Rotate during an active crop | Bad crop (BUG-02) |
| Tab switch during crop | History corruption (BUG-01) |
| Clipboard permission denied | Toast with a fallback hint |
| Copy image in a browser without `ClipboardItem` (older Firefox) | Toast "not supported" |
| WebP export where unsupported | Falls back to PNG and uses the right extension |
| Drag data with a malformed `application/x-ie-asset` payload | Uncaught `JSON.parse` exception (`app.component.ts:340`). Only reachable from another page that sets this MIME type |

## 7. Code smells

| # | Smell | Impact |
|---|---|---|
| C1 | **God component.** `AppComponent` is 2,144 lines with about 150 members. It mixes the document model, history, rendering, pointer input, keyboard, panels/docking, menus, export and AI orchestration | It's the root cause of the async-state bugs (BUG-01, 05): every method reaches for `this.doc` implicitly. It's hard to unit-test |
| C2 | **Implicit "current document" everywhere.** `snapshot()`, `edit()`, `loadCurrentImage()`, `layer` and `paint()` all read `this.doc` | Async flows can't say which document they mean |
| C3 | **Mutable state plus clone-on-snapshot history.** Live objects are mutated in place, so a reference captured before an `await` silently points at a different history entry later | Fragile; costs memory (M2) |
| C4 | **Type assertions instead of narrowing**: `as StrokeLayer`, `as ShapeLayer` (in `onPointerMove`/`onPointerUp`), `as unknown as Record<string, number>`, `$any(...)` in the template, and many `!` (`this.doc!`, `this.img!`, `this.stageEl!`) | BUG-03 is exactly this |
| C5 | **Global DOM queries in `setTimeout`**: `document.querySelector('.layer-rename')`, `'.dialog input'` | Breaks with two editors on a page or a different render order; use `viewChild` and `afterNextRender` instead |
| C6 | **Method calls in template bindings**: `layerSize(l)` twice per row, `thumb()`, `dockPanels()`, `history`, `layerPos()` | Re-run on every change-detection pass (partly memoised already) |
| C7 | **Magic numbers**: 600 ms nudge-merge window, 3 px shape threshold, 248 px menu width, 30/9 px menu row heights, the 1.4 sharpen factor | Hard to tune; undocumented |
| C8 | **Swallowed errors**: `catch {}` in `makeThumb`, `saveLayout` and clipboard code, with generic toasts and no logging | Field failures are invisible |
| C9 | **Tests run with zone.js while the app is zoneless.** `angular.json` test polyfills still include `zone.js` and `zone.js/testing` | Tests can pass while a missing `markDirty()` breaks production UI |
| C10 | **Unused or partially integrated dependencies**: the Angular Material theme (about 12 KB CSS) with no Material components; a Tailwind config with no Tailwind classes; `src/app/core` (Supabase) not wired into the app | Bundle weight, build fragility, confusion |
| C11 | **Third-party runtime pinned to a dev build**: `onnxruntime-web@1.22.0-dev.20250409…`, with the model pulled from a mutable `resolve/main` URL | Reproducibility; see SECURITY_REPORT |
| C12 | **The spec tests trivia**: `app.component.spec.ts` checks `title === 'imageditor'` (a dead field kept for the test) and an `h1` | No behavioural coverage |

## 8. Test coverage

| Area | Tests before the audit | Risk |
|---|---|---|
| Editor (`AppComponent`): history, layers, crop, input, AI orchestration | 3 trivial tests | **High.** All 11 confirmed bugs are here |
| `image-ops.ts` (pure functions: `applyPro`, `autoEnhance`, `filterCss`, `drawFrame`) | 0 | Medium. Easy to cover |
| `ui/layout.ts` (`loadLayout` validation) | 0 | Low |
| `ai.service.ts` / worker protocol | 0 | Medium |
| `core/**` (Supabase data layer) | specs exist (`autosave.controller`, `backend-error`, `storage.paths`) | Can't run: BUG-12 |

Suggested next steps:
1. Fix BUG-12 so `ng test` runs.
2. Move the 11 repro specs from `qa-bug-hunt/repros/qa-repros.spec.ts` into `src/app/` as regression tests. They go green when each bug is fixed.
3. Add pure unit tests for `image-ops.ts`.
4. Add one Playwright smoke test: open, draw, crop, export, reload warning.

## 9. What this audit did not cover

- **No interactive browser session.** Bugs were proven with component tests in headless Edge (Chromium). Visual layout, touch and mobile behaviour, and Safari/Firefox differences were not exercised by hand.
- **The real AI models were not run.** `AiService` was mocked; model quality, download behaviour and memory peaks (M3) are unverified.
- **No performance profiling.** See PERFORMANCE_REPORT.md for reasoning-based claims.
- **The Supabase backend** (added during this audit in commits `3d00fe3` and `b204c8c`) was statically reviewed for security only. It wasn't executed against a database, and its client layer isn't used by the app yet.

## 10. Artifacts

| Path | Content |
|---|---|
| `qa-bug-hunt/repros/qa-repros.spec.ts` | 11 failing repro specs (BUG-01 to BUG-11) |
| `qa-bug-hunt/repros/sandbox/` | Isolated test copy of the project (no Tailwind/PostCSS, an onnxruntime type shim, fixed-order Karma) |
| `qa-bug-hunt/evidence/qa-repros-final.txt` | Final run: 11 of 11 failing as predicted |
| `qa-bug-hunt/evidence/qa-repros-run*.txt` | Intermediate runs |
| `qa-bug-hunt/evidence/project-ng-test.txt` | The project's own `ng test` failing (BUG-12) |

`qa-bug-hunt/` is git-ignored (it contains `.gitignore` with `*`). `sandbox/node_modules` is a directory junction: remove it with `rmdir`, never `rm -rf`.
