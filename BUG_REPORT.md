# Bug Report: Image Editor

| | |
|---|---|
| **Run** | 2026-12-30, senior QA audit (read-only; no application code was changed) |
| **Commit** | `b204c8c` (plus the uncommitted performance work on `main`) |
| **Environment** | Local. Angular 20.3, headless Microsoft Edge 159 (Chromium) through Karma/Jasmine |
| **Scope** | Image editor front end: `src/app/**`, AI worker, image ops, layout |
| **Out of scope here** | Supabase backend (`supabase/`, `src/app/core/`), which is covered in [SECURITY_REPORT.md](SECURITY_REPORT.md) |
| **Companion reports** | [QA_REPORT.md](QA_REPORT.md) (UX, code smells, edge cases, coverage) · [SECURITY_REPORT.md](SECURITY_REPORT.md) |

## Fix status (updated 2026-12-30, after the audit)

All 17 bugs are fixed. Each one has a regression test in `src/app/app.component.regression.spec.ts` (23 tests). `ng test`: **55 of 55 pass**, and `ng build` succeeds.

| ID | Status | Fix |
|---|---|---|
| BUG-01 | **Fixed** | `bake()` holds a `busy` lock (blocking tab switches and edits) and writes history to the document it started on (`snapshot(label, d)`) |
| BUG-05 | **Fixed** | While AI or a bake runs, `busy` blocks every editing entry point (`edit`, sliders, pointer, nudge, labels, crop, undo/redo/jump). The docks and compact sheet become `inert` and dimmed |
| BUG-09 | **Fixed** | A `beforeunload` prompt when any image has edits. Files dropped anywhere in the window are opened instead of navigating away |
| BUG-02 | **Fixed** | Geometry edits (rotate, flip, resize) clear the crop selection; `applyCrop` clamps to the image |
| BUG-06 | **Fixed** | Cancel button on the busy card → `AiService.cancel()` terminates the worker (aborting downloads) and rejects pending calls; shows a "cancelled" toast |
| BUG-03 | **Fixed** | Drags record a `Gesture` (tool + layer id) at pointer-down; move/up never use the live tool. Tool shortcuts are ignored mid-drag |
| BUG-07 | **Fixed** | Arrow, Home/End, Page and Enter keys are left to a focused control (slider, select, button, link) |
| BUG-04 | **Fixed** | A shape's layer and undo step are created only on the first real movement |
| BUG-12 | **Fixed** | `tsconfig.worker.json` maps `onnxruntime-web` to its `types.d.ts` for type-checking only (the bundle is byte-identical) |
| BUG-15 | **Fixed** | Images over 16384 px per side or 100 MP are scaled down once when opened, with a toast |
| BUG-13 | **Fixed** (Low, fixed along with BUG-07) | Enter on a focused button no longer applies the crop |
| BUG-14 | **Fixed** (Low, fixed along with BUG-01/05) | Undo, redo and jump end any slider gesture |
| BUG-08 | **Fixed** (Low, one line) | `makeThumb` discards its result if the source was released meanwhile |
| BUG-10 | **Fixed** (Low) | A locked layer can't be deleted (button, Delete key, context menu) or have its position, size, colour, text, fill, opacity or blend changed. A toast says why. The Inspector's fields are disabled while it is locked. Hide/Show, Unlock, rename, arrange and duplicate still work |
| BUG-11 | **Fixed** (Low) | Escape calls `cancelRename()`. `renameLayer` ignores the blur that follows when the field is removed, so Escape discards the name and Enter saves it only once |
| BUG-16 | **Fixed** (Low) | `applyPro` takes the preview scale `k` and scales grain amplitude and sharpen amount by it. The preview now shows what the export looks like at the same viewing size. The export (k = 1) is unchanged. Preset thumbnails use their own scale |
| BUG-17 | **Fixed** (Low) | A newly opened file that fails to decode, decodes to 0×0, or can't be read back from a canvas closes its tab. A toast names the file, with a convert-to-JPEG hint for HEIC. A load counter makes sure only the latest load clears the loading state. The file picker still accepts `image/*`, so formats some browsers can decode (HEIC/TIFF in Safari) are not blocked |

## How the bugs were confirmed

Every **Confirmed** bug has a failing Jasmine spec that drives the real `AppComponent` in a real browser engine. Each spec asserts the *correct* behaviour, so it **fails while the bug exists** and will pass once it's fixed.

- **Specs:** `qa-bug-hunt/repros/qa-repros.spec.ts`
- **Final run:** `qa-bug-hunt/evidence/qa-repros-final.txt` → **11 of 11 failing as predicted**

The project's own `ng test` doesn't run (see BUG-12), so the specs run in an isolated copy of the project under `qa-bug-hunt/repros/sandbox/`. That copy differs from the project in three ways, all test-harness only:
- no Tailwind/PostCSS config;
- a `declare module 'onnxruntime-web'` type shim;
- a fixed-order Karma config.

To run the specs yourself:

```bash
cd qa-bug-hunt/repros/sandbox
CHROME_BIN="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
  npx ng test --watch=false --include src/app/qa/qa-repros.spec.ts
```

> `qa-bug-hunt/` is git-ignored. The sandbox's `node_modules` is a **directory junction** to the project's `node_modules`. Delete it with `rmdir qa-bug-hunt\repros\sandbox\node_modules`, never `rm -rf`, which would follow the junction and delete the real packages.

## Summary

| ID | Title | Severity | Status |
|---|---|---|---|
| BUG-01 | Switching tabs while a crop is saving puts the crop in the **other** document's history and loses the original's undo step | **High** | Confirmed |
| BUG-05 | Edits made while AI is running are silently missing from the AI result | **High** | Confirmed |
| BUG-09 | No unsaved-changes warning: refresh, close or an accidental file drop loses all work | **High** | Confirmed |
| BUG-02 | Rotate or resize with an active crop selection gives a crop with transparent empty areas | Medium | Confirmed |
| BUG-06 | AI work can't be cancelled; a stalled model download locks undo, tabs and close | Medium | Confirmed |
| BUG-03 | Pressing a tool shortcut mid-drag throws `TypeError` on every pointer move | Medium | Confirmed |
| BUG-07 | Arrow keys on a focused slider move the selected layer instead of the slider | Medium | Confirmed |
| BUG-04 | A no-op click with the Shape tool wipes the redo history | Medium | Confirmed |
| BUG-11 | Pressing Escape while renaming a layer saves the name instead of cancelling | Low | Confirmed |
| BUG-10 | "Locked" layers can still be deleted, moved from the Inspector, or recoloured | Low | Confirmed |
| BUG-08 | Closing an image right after opening it leaks its thumbnail blob URL | Low | Confirmed |
| BUG-12 | `ng test` can't compile: TS7016 on `onnxruntime-web` in the AI worker | Medium | Confirmed |
| BUG-13 | Enter pressed on a focused button in Crop mode also applies the crop | Low | Suspected |
| BUG-14 | Ctrl+Z during a slider drag corrupts history (later slider edits get no undo step) | Low | Suspected |
| BUG-15 | Very large photos (above the browser's canvas limit) open but can't be exported or processed | Medium | Suspected |
| BUG-16 | Preview and export look different for Sharpness and Grain (resolution-dependent kernels) | Low | Suspected |
| BUG-17 | SVG or unsupported image types open as a broken document | Low | Suspected |

---

## Confirmed

### BUG-01: Crop finishing after a tab switch corrupts two documents' history
- **Status:** Confirmed
- **Severity:** High. The pre-crop state of document A, including editable text, shapes and layers, is gone from undo with no way back. Document B gains a fake "Crop" entry and loses its redo stack. It happens to anyone who switches tabs during the 0.5–3 s it takes to encode a large photo.
- **Location:** `src/app/app.component.ts:1080` (`applyCrop`) → `:1110` (`bake`)
- **Fingerprint:** `app.component.ts · bake · snapshot() uses this.doc after an await while the state is written to the captured doc`
- **Preconditions:** At least two images open; the crop is not guarded by `aiBusy`.
- **Steps to reproduce:**
  1. Run the suite as above; the spec is `BUG-01`.
  2. Output: `doc A should have its pre-crop state in undo history: Expected 0 to be 1` · `doc B was never edited: Expected 1 to be 0` · `doc B label: Expected 'Crop to 50×50' to be 'Open'`.
- **Manual reproduction** (derived from code path, not hand-executed):
  1. Open a large photo (≥ 12 MP) as A and any image as B.
  2. On A, add a text layer, choose Crop, drag a selection and press **Apply crop**.
  3. Click tab B immediately.
  4. Go back to A and press Ctrl+Z. The crop can't be undone and the text layer is gone. B's History shows "Crop to …".
- **Expected:** The crop is recorded in A's history; B is untouched.
- **Actual:** `bake()` captures `d = this.doc`, awaits `toBlob`, then calls `this.snapshot(label)`, which reads `this.doc` (now B). It then assigns `d.state` (A) without a history entry.
- **Root cause:** `snapshot()` and `loadCurrentImage()` always use the *current* document, not the one the async operation started on.
- **Suggested fix:** Pass the document into `snapshot(doc, label)`. Take the snapshot *before* the `await`. Either block tab switching while a bake is pending (as `aiBusy` does) or apply the result to `d` without touching the current document's view.

### BUG-05: Edits made during AI processing are silently dropped
- **Status:** Confirmed
- **Severity:** High. The user sees their rotation, filter or layer change applied, then it vanishes when the AI result lands. It is still in History, but the baked image doesn't contain it, so they export something other than what they edited. The AI run takes 5–60 s, a long window.
- **Location:** `src/app/app.component.ts:1126` (`removeBackground`), `:1159` (`magicErase`), `:1110` (`bake`). The template only disables undo/redo/export/AI buttons during processing (`app.component.html:38,39,67,456,506`).
- **Fingerprint:** `app.component.ts · runAi/bake · AI result baked from a pre-edit snapshot replaces edits made while aiBusy`
- **Steps to reproduce:** Spec `BUG-05`. Output: `user rotated to portrait during processing: Expected $.w = 300 to equal 100. Expected $.h = 100 to equal 300.`
- **Manual reproduction** (derived from code path, not hand-executed):
  1. Open a landscape photo and click AI tools → Remove background → Apply.
  2. While "Finding the subject…" shows, open Crop and click **Rotate right**, or drag any Adjust slider.
  3. When processing ends, the image is landscape again and the adjustment is gone.
- **Expected:** Edits are blocked during AI processing, or applied on top of the AI result.
- **Actual:** `bake()` replaces the state with a fresh state built from the image painted *before* processing started.
- **Suggested fix:** While `aiBusy` is true, disable the side panels and the keyboard shortcuts that edit state (put an `inert` overlay on the docks and return early in `onKey` and `edit()`). Alternatively, re-apply the edits made in the meantime.

### BUG-09: No unsaved-changes guard
- **Status:** Confirmed
- **Severity:** High. All edits live only in memory. F5, Ctrl+W, a mis-click on the browser's Back button, or dropping a file *outside* the canvas area (the browser opens the file and navigates away) loses everything without a prompt. Any user can hit this.
- **Location:** `src/app/app.component.ts` has no `beforeunload` handler. Only the stage element handles `drop` (`app.component.html:108-109`).
- **Fingerprint:** `app.component.ts · (missing) beforeunload · in-memory edits lost on navigation`
- **Steps to reproduce:** Spec `BUG-09`. Output: `no beforeunload guard: Expected false to be true.`
- **Manual reproduction** (derived from code path, not hand-executed):
  1. Open an image and draw a stroke.
  2. Drag a JPG from your desktop and drop it on the **Layers panel** (not the canvas). The browser leaves the app, or press F5.
  3. No confirmation appears; the edits are gone.
- **Suggested fix:**
  - Add `@HostListener('window:beforeunload')` that calls `preventDefault()` when any document has history.
  - Add `window` `dragover`/`drop` handlers that `preventDefault()` for files.
  - Later: autosave to IndexedDB.

### BUG-02: Rotate or resize with an active crop selection gives a broken crop
- **Status:** Confirmed
- **Severity:** Medium. The Rotate and Resize controls sit in the same Crop panel as the selection, so this is easy to hit. The output contains a transparent (or, after JPEG export, white) strip, and History allows recovery.
- **Location:** `src/app/app.component.ts:597` (`rotate`), `:606` (`applyResize`): neither clears or transforms `cropRect`. `:1083` `applyCrop` doesn't clamp the rectangle to the canvas.
- **Fingerprint:** `app.component.ts · applyCrop · cropRect kept in stale canvas coordinates after rotate/resize and not clamped`
- **Steps to reproduce:** Spec `BUG-02`: a 400×200 image, selection x = 250–350, Rotate right, Apply crop. Output: `cropped result must not contain transparent area outside the photo: Expected 0 to be 255.`
- **Manual reproduction** (derived from code path, not hand-executed): Open a landscape photo, choose Crop, drag a selection on the right half, click Rotate right, click Apply crop. Part of the result is empty.
- **Suggested fix:** Clear `cropRect` in `edit()` when the canvas size changes, or map it through the rotation. Clamp `r` to `full.width/height` in `applyCrop`.

### BUG-06: AI work can't be cancelled
- **Status:** Confirmed
- **Severity:** Medium. On a slow or captive network the 28 MB model download can stall forever. Undo, redo, tab switching, closing images and export then stay disabled until the page is reloaded, which (see BUG-09) loses all work.
- **Location:** `src/app/app.component.ts:1181` (`runAi`): no timeout and no abort. `src/app/ai/ai.service.ts:35` (`call`): no cancellation. `ai.worker.ts:59`: `fetch` without an `AbortSignal`.
- **Fingerprint:** `app.component.ts · runAi · no cancel/timeout; aiBusy blocks undo/close indefinitely`
- **Steps to reproduce:** Spec `BUG-06` (the AI promise never settles). Output: `there should be a cancel path: Expected 'undefined' to be 'function'` · `undo is blocked while aiBusy: Expected 90 to be 0`.
- **Manual reproduction** (derived from code path, not hand-executed): In DevTools → Network, set throttling to "Offline" after the download starts, then click Magic erase → Erase. The spinner never ends and there's no Cancel button.
- **Suggested fix:**
  - Add a Cancel button to the busy card.
  - Give the worker an `AbortController` and a stall timeout.
  - On cancel, `terminate()` the worker, reject pending calls and reset `aiBusy`.

### BUG-03: Pressing a tool shortcut mid-drag throws
- **Status:** Confirmed
- **Severity:** Medium. It throws an uncaught `TypeError` on every pointer move until the button is released, and the stroke or shape ends up half-built. Tool letters (B, U, M, E, Space) are pressed this way by Photoshop users.
- **Location:** `src/app/app.component.ts:997` (`onPointerMove`): it branches on the *current* `this.tool` and casts the last layer (`as StrokeLayer` / `as ShapeLayer`).
- **Fingerprint:** `app.component.ts · onPointerMove · tool read live during a drag; last layer cast to the wrong type`
- **Steps to reproduce:** Spec `BUG-03` (Shape drag, press `b`, move). Output: `Expected function not to throw, but it threw TypeError: Cannot read properties of undefined (reading 'push').`
- **Manual reproduction** (derived from code path, not hand-executed): Choose Shapes, press and hold on the canvas, press **B**, move the mouse. The console fills with TypeErrors.
- **Suggested fix:** Store the active gesture (tool plus layer id) in `onPointerDown` and use it until `onPointerUp`. Ignore tool shortcuts while `pointerDown` is true.

### BUG-07: Arrow keys on a focused slider move the selected layer
- **Status:** Confirmed
- **Severity:** Medium. This is an accessibility bug: keyboard users can't adjust any slider while a layer is selected, and the layer moves unexpectedly, with an undo entry.
- **Location:** `src/app/app.component.ts:1646-1647`: `typing` treats `range`, `checkbox` and `color` inputs as "not typing". `:1684-1689`: arrows call `preventDefault()` and `nudge()`.
- **Fingerprint:** `app.component.ts · onKey · range inputs excluded from typing check; arrow nudge steals slider keys`
- **Steps to reproduce:** Spec `BUG-07`. Output: `slider key was swallowed: Expected true to be false` · `layer moved instead of slider: Expected 151.01 to be 150`.
- **Manual reproduction** (derived from code path, not hand-executed): Add a text layer and leave it selected. Open Adjust, Tab to the Brightness slider, press →. The text moves; Brightness doesn't change.
- **Suggested fix:** Only handle arrows, Delete, `[`/`]` and letters when focus is on the body or the canvas, the same `onCanvas` test already used for Space and Tab.

### BUG-04: A no-op Shape click wipes redo history
- **Status:** Confirmed
- **Severity:** Medium. The redo stack is lost on an accidental click, and baked images in it (crop, AI) are freed for good.
- **Location:** `src/app/app.component.ts:934` (the snapshot on pointer-down clears `future` and releases its blobs), then `:1037-1046` (`onPointerUp` → `dropSnapshot`, which restores the state but not `future`).
- **Fingerprint:** `app.component.ts · onPointerDown/dropSnapshot · snapshot clears redo before the gesture is known to be real`
- **Steps to reproduce:** Spec `BUG-04`. Output: `a discarded click should not destroy redo: Expected false to be true.`
- **Manual reproduction** (derived from code path, not hand-executed): Rotate, press Ctrl+Z (Redo is now enabled), choose Shapes, click once without dragging. Redo is disabled.
- **Suggested fix:** Take the snapshot on the first real movement, the way `dragMoved` works for moves. Or have `dropSnapshot` restore the saved `future` as well.

### BUG-11: Escape while renaming a layer saves the name
- **Status:** Confirmed
- **Severity:** Low. It contradicts the universal convention, and the user must undo the rename.
- **Location:** `src/app/app.component.html:592-593`: `(keydown.escape)="editingLayer = 0"` removes the input, the removal fires `(blur)="renameLayer(...)"`, and that commits the typed value.
- **Fingerprint:** `app.component.html · layer-rename · blur on removal commits the rename after Escape`
- **Steps to reproduce:** Spec `BUG-11`. Output: `Escape should cancel the rename: Expected 'Typo name' to be 'Sticker 1'.`
- **Manual reproduction** (derived from code path, not hand-executed): Double-click a layer name, type "abc", press Esc. The layer is renamed "abc".
- **Suggested fix:** On Escape, set a `cancelRename` flag (or reset `input.value` to the old name) before clearing `editingLayer`; have the blur handler respect it.

### BUG-10: "Locked" layers aren't protected
- **Status:** Confirmed
- **Severity:** Low. Lock only blocks dragging on the canvas and arrow-key nudges. Delete/Backspace, Inspector X/Y/size/opacity/colour, arrange and the context-menu Delete all still work.
- **Location:** `src/app/app.component.ts:724` (`deleteLayer`), `:806` (`setLayerProp`) and the other `set*` methods. None of them check `locked`.
- **Fingerprint:** `app.component.ts · deleteLayer/setLayerProp · locked flag not enforced`
- **Steps to reproduce:** Spec `BUG-10`. Output: `locked layer was deleted: Expected 0 to be 1.`
- **Manual reproduction** (derived from code path, not hand-executed): Add a sticker, click its lock icon, press Delete. It disappears.
- **Suggested fix:** Decide what Lock means (Photoshop's "lock all" blocks edits and deletion), enforce it in `updateLayer`/`deleteLayer`, and disable the Inspector fields for locked layers.

### BUG-08: Thumbnail blob URL leaks when an image is closed quickly
- **Status:** Confirmed
- **Severity:** Low. It leaks one small JPEG (≈ 5–15 KB) per occurrence; it needs a close within roughly 100 ms of opening.
- **Location:** `src/app/app.component.ts:411` (`makeThumb`): after its `await`s it stores the URL without checking that `src` is still referenced. `releaseSrcs` (`:435`) already ran.
- **Fingerprint:** `app.component.ts · makeThumb · thumbnail created after its source was released`
- **Steps to reproduce:** Spec `BUG-08`. Output: `thumbnail blob URLs left after close: Expected 1 to be 0.`
- **Manual reproduction:** Not manually reproducible. The window is about 100 ms and the leak is invisible in the UI (DevTools → Memory shows it).
- **Suggested fix:** After the awaits, if no document references `src` any more, revoke the new URL instead of storing it.

### BUG-12: `ng test` doesn't compile
- **Status:** Confirmed
- **Severity:** Medium. The test suite (including the new `core/` specs) can't run, so CI can't catch regressions.
- **Location:** `src/app/ai/ai.worker.ts:3,42,96`; `tsconfig.worker.json` under the Karma builder.
- **Fingerprint:** `tsconfig.worker.json · karma webpack · onnxruntime-web types unresolved (TS7016)`
- **Steps to reproduce:**
  1. Run `npx ng test --watch=false --browsers=ChromeHeadless` at the project root.
  2. Output (`qa-bug-hunt/evidence/project-ng-test.txt`): `error TS7016: Could not find a declaration file for module 'onnxruntime-web'` ×3, then `Found 1 load error`.
- **Manual reproduction:** Run `npm test`, which fails the same way (walked by hand: the command above was executed this run).
- **Root cause:** The Karma/webpack builder resolves `onnxruntime-web` to `dist/ort.bundle.min.mjs`. Its typings are only exposed through the package's `exports` `types` condition, which this TypeScript resolution doesn't use. `ng build` (esbuild) is unaffected.
- **Suggested fix:** Set `"moduleResolution": "bundler"` for the spec and worker tsconfigs, or migrate tests to the `@angular/build:unit-test` builder. A shim (`declare module 'onnxruntime-web'`) also works. Earlier in this session `ng test` also failed on the Tailwind PostCSS config; check that again once this is fixed.

---

## Suspected (read in code; not reproduced)

### BUG-13: Enter on a focused button in Crop mode also applies the crop
- **Status:** Suspected. Reasoned from code; there's no repro because the order of keyboard activation vs. the window listener needs a real user-agent check.
- **Severity:** Low.
- **Location:** `app.component.ts:1696` reacts to Enter even when focus is on a `<button>` (for example **Cancel** in the floating crop bar).
- **Steps attempted:** Code reading only.
- **Manual reproduction** (derived, not hand-executed): Drag a crop, Tab to "Cancel", press Enter. Expect a cancel; probably the crop is applied.
- **Suggested fix:** Use the same `onCanvas` focus test (see BUG-07).

### BUG-14: Ctrl+Z during a slider drag corrupts history
- **Status:** Suspected.
- **Severity:** Low.
- **Location:** `beginSlide`/`endSlide` (`app.component.ts:563-574`). `undo()` doesn't reset `sliderActive`, so further `input` events modify the restored state with no snapshot, while the redo stack still holds the newer state.
- **Steps attempted:** Code reading only; it needs a held mouse button plus a key chord.
- **Suggested fix:** Reset `sliderActive` (and end the gesture) in `undo`, `redo`, `jumpTo` and `selectDoc`.

### BUG-15: Photos above the browser canvas limit can't be exported or processed
- **Status:** Suspected.
- **Severity:** Medium (panoramas, scans).
- **Location:**
  - `MAX_OUTPUT_PX` (10000) is enforced only in `applyResize` (`app.component.ts:610`), not when a file is opened.
  - Export, crop and AI all `paint(..., 1)` at full size.
  - Chromium limits are 16384 px per side and about 268 MP in area; Safari's is about 16.7 MP.
  - Above those, `toBlob` returns null → "Export failed.", and `getImageData` throws.
- **Steps attempted:** None; it needs a > 16k px test image.
- **Suggested fix:** On open, warn and offer to downscale when the size exceeds the platform canvas limit.

### BUG-16: Preview doesn't match export for Sharpness and Grain
- **Status:** Suspected. This is a visual/tolerance question; no golden-image tooling was available.
- **Severity:** Low.
- **Location:** `src/app/image-ops.ts:102` (3×3 sharpen) and `:95` (per-pixel grain) operate in *canvas* pixels. The preview renders at k ≤ 1600 px (900 px while dragging), the export at full size. Large photos therefore look much sharper and grainier in the preview than in the export.
- **Suggested fix:** Scale the kernel radius and grain cell size by `1/k`, or sharpen with a blur-based unsharp mask whose radius scales with `k`.

### BUG-17: Unsupported image types open as a broken document
- **Status:** Suspected.
- **Severity:** Low.
- **Location:**
  - `addFiles` (`app.component.ts:392`) accepts any `image/*`, including HEIC/HEIF (not decodable in Chrome or Firefox) and SVG.
  - On decode failure a toast appears, but the tab stays with an empty stage.
  - SVGs that contain `<foreignObject>` taint the canvas, so export and AI throw `SecurityError` ("Export failed.").
- **Suggested fix:** Remove the document when decoding fails; reject or rasterise SVG; list the supported formats in the picker (`accept=`).
