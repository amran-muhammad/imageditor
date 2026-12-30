# Performance Report

Audit and optimisation pass over the image editor (Angular 20.3, esbuild application builder).
Scope: memory, canvas rendering, bundle size, lazy loading, tree shaking, image handling,
virtual rendering, debouncing, caching, signals, and change detection.

## Summary

| Metric (production build) | Before | After | Change |
|---|---:|---:|---:|
| Initial JS + CSS, raw | 443.67 KB | **371.88 KB** | −71.8 KB (−16%) |
| Initial JS + CSS, gzip (est.) | 112.68 KB | **94.82 KB** | −17.9 KB (−16%) |
| `polyfills` chunk (zone.js) | 34.6 KB | **0** (removed) | −34.6 KB |
| `@angular/router` in main | 64.8 KB | **0** (removed) | −64.8 KB |
| Material Icons web font request | 1 render-blocking CSS + font | **removed** | −1 request |
| Change detection | Zone.js, Default strategy: every event, timer and pointer move checks the whole tree | Zoneless + OnPush + signals | — |
| Pointer move (hover, no button pressed) | Full app check + hit-test on every event | Hit-test once per frame; only the status-bar readout refreshes | — |
| Re-render while drawing or moving a layer | Redraw image + CSS filter + per-pixel pass every frame | Cached base layer, overlays only | — |

Sizes come from `ng build --stats-json`. The "Before" figures are from the build just before this pass.

### Where the initial bundle goes now

| Module | Size in initial JS |
|---|---:|
| `app.component.ts` (editor) | 138.6 KB |
| `@angular/core` | 122.7 KB |
| `@angular/forms` | 28.9 KB |
| `rxjs` (pulled in by forms) | 21.5 KB |
| `@angular/platform-browser` | 11.1 KB |
| icons, image-ops, layout, AI service, models | ≈ 14 KB |

### Lazy chunks (none load at startup)

| Chunk | Raw | Gzip | Loaded when |
|---|---:|---:|---|
| `transformers-web` | 493.7 KB | 104.9 KB | First "Remove background" |
| `onnxruntime-web` | 395.6 KB | 91.0 KB | First "Magic erase" |
| `scrolling` (CDK virtual scroll) | 27.8 KB | 7.1 KB | First time a document has more than 40 layers |
| `ai-worker` | 2.6 KB | 1.2 KB | First AI action |

---

## 1. Change detection

**Problem.** The app used Zone.js with the Default strategy. Every `pointermove` on the canvas (often 120+ per second on pen and high-refresh devices) ran change detection across the whole ~700-line template, as did every `setTimeout`, `ResizeObserver` callback and `requestAnimationFrame`.

**Done**
- **Zoneless.** `provideZonelessChangeDetection()` in `app.config.ts`; `zone.js` removed from the build polyfills (still in the test polyfills).
- **OnPush** on `AppComponent`, `IconComponent` and the new `CursorReadoutComponent`.
- **Explicit `markDirty()`** (a `markForCheck` wrapper) only where state changes outside a template event:
  - image load / decode
  - thumbnail generation
  - AI completion
  - export and save
  - URL load errors
  - `matchMedia` changes
  - idle preset thumbnails
- **Canvas `pointermove` moved out of the template.** It is now a native listener added in the `@ViewChild('canvas')` setter (and removed in the setter and in `ngOnDestroy`). Pointer moves no longer schedule change detection by themselves.
- **Cursor coordinates moved to their own view.** The status-bar X/Y readout gets the `cursor` **signal object**, not its value. Only that small view is refreshed on each move; the editor template is not re-checked.

## 2. Signals

| State | Before | After |
|---|---|---|
| Zoom, fit scale | plain fields | `zoom = signal(1)`, `fit = signal(1)` |
| Zoom % label | getter recomputed on every check | `zoomPct = computed(...)` |
| Pointer position | plain field | `cursor = signal<Pt \| null>` (only set when the integer value changes) |
| AI progress text | plain field set from worker callbacks | `aiStatus = signal('')` |
| Toasts | array reassigned from timers | `toasts = signal<Toast[]>` with `update()` |

These are the values that change asynchronously or at high frequency. Signals let zoneless Angular schedule exactly the views that read them, with no manual `markForCheck`.

**Recommended next:** move `docs`, `current`, `mode` and `layout` into signals and derive `layersTopDown`, `history`, `canUndo` and `canRedo` with `computed()`. The `@angular/forms` `ngModel` bindings could then become plain `[value]` / `(input)` bindings. That would drop `@angular/forms` and most of `rxjs` from the bundle, about 50 KB raw / 13 KB gzip.

## 3. Canvas rendering

**Problem.** Every frame redrew the full image through a CSS `filter`, then ran `applyPro` (a JavaScript loop over every pixel, plus a 3×3 sharpen convolution), and only then drew layers and overlays. This happened while drawing, moving a layer, cropping and hovering. The preview canvas also used `willReadFrequently`, which forces a CPU-backed (non-GPU) canvas for every draw.

**Done**

| Optimisation | Effect |
|---|---|
| **Base-layer cache** (`cachedBase`): image + filter + `applyPro` rendered once into an offscreen canvas, keyed on source, adjust, pro, rotate, flip, scale and size | Drawing, moving layers, selection and crop now cost one `drawImage` instead of a full per-pixel pass |
| **Downscaled preview source** (`previewSrc`: an `ImageBitmap` created with `createImageBitmap(..., resizeQuality: 'high')`, at most 1600 px) | A 24 MP photo is no longer resampled from full size every frame. Exports still use the full image |
| **Interactive resolution** (`INTERACTIVE_MAX_PX = 900`) while a slider is being dragged; full-resolution re-render on release (`endSlide`) | About 3× fewer pixels through `applyPro` per slider tick |
| `willReadFrequently` **only on the cache canvas** (the one `applyPro` reads back) | The visible canvas stays GPU-accelerated |
| **Canvas size only reassigned when it changes** | Avoids reallocating the backing store on every frame |
| **Scratch canvas pool** (3 reusable canvases) for pixelate/blur brush layers | No longer creates 2–3 full-size canvases per brush layer per frame. Export uses throwaway canvases that are freed right after |
| **rAF-coalesced `render()`** (already present; kept) | Any number of state changes in a frame cause one paint |
| **`fitToStage` writes `style.width/height` only when they changed** | No forced layout per frame |

## 4. Memory

**Done**
- **Blob URL lifecycle** (`releaseSrcs`):
  - Every baked result (crop, AI, bake) used to stay in memory forever as a `blob:` URL.
  - URLs are now revoked when no document, past state or redo state references them: when history overflows `MAX_HISTORY`, when a new edit clears the redo stack, and when a document is closed.
  - Their thumbnails are revoked at the same time.
- **`ImageBitmap.close()`** on the preview source when switching or closing images, and in `ngOnDestroy`.
- **Export canvases released immediately.** After encoding, the canvas is resized to 0×0, which releases its backing store instead of waiting for GC. A 6000×4000 export is about 96 MB of RGBA.
- **JPEG export draws the white background on the same canvas** (`destination-over`) instead of allocating a second full-size canvas.
- **Preset thumbnails** are rendered from a single 96 px downscale, reusing one canvas, instead of drawing the full photo 12 times into 12 canvases.
- **Bounding-box cache** is a `WeakMap<Layer, …>`, so entries go away with their layers.
- **Listeners**: the native `pointermove` listener, the `ResizeObserver`, the `matchMedia` listeners and the pending rAFs are all removed or cancelled in `ngOnDestroy`.

**Recommended next:** history stores a full `structuredClone` of `EditState` per step. With thousands of brush points across 50 steps this grows to several MB. Structural sharing (immutable layers that are only copied when changed) would cut that.

## 5. Image optimisation

- **Thumbnails** (`makeThumb`):
  - Document tabs, the Assets grid and the Background row in Layers used to use the full-resolution photo as `<img src>`. That decoded a 4000×3000 image (about 48 MB) for a 32 px tile, once per place it was shown.
  - They now use a 160 px JPEG generated with `createImageBitmap(..., { resizeWidth })`, which decodes off the main thread in Chromium.
- `loading="lazy"` and `decoding="async"` on all thumbnail `<img>`s.
- **A transparent 1×1 placeholder** is shown until the thumbnail is ready, so the full photo is never used as a fallback.
- **Main image** is loaded with `img.decoding = 'async'` and `await img.decode()`, so decoding doesn't block the first paint.

## 6. Bundle size and tree shaking

**Done**
- **Removed `@angular/router`** (−64.8 KB). It was provided but there are no routes. `app.routes.ts` was deleted.
- **Removed `zone.js`** (−34.6 KB polyfills chunk).
- **CDK virtual scroll is `@defer`red** into a 27.8 KB lazy chunk. It loads only when a layer stack exceeds 40 rows.
- **Removed the Material Icons font** from `index.html`. It was a render-blocking stylesheet plus a font download, and no element used it. The app draws its own inline SVG icons.
- **Added `preconnect`** for Google Fonts and `dns-prefetch` for the AI model and runtime CDNs.

**Already good (verified in stats)**
- `transformers.js` and `onnxruntime-web` are loaded by dynamic `import()` inside the Web Worker. Neither is in the initial bundle.
- `@angular/common` contributes only 1.4 KB; the unused pipes and directives are tree-shaken.
- `@angular/material`, `tailwindcss` and `@supabase/supabase-js` are installed but **not imported in source**. None of their JavaScript reaches the bundle.

**Recommended (not changed: these are your project choices)**

| Item | Cost | Action if unused |
|---|---|---|
| Angular Material theme (`mat.theme` in `styles.scss`) | about 12 KB of the 15 KB global CSS | Remove the `@include mat.theme` until Material components are used |
| Tailwind (`postcss.config.js`, `tailwind.config.js`) | Build time; also **breaks `ng test`** (PostCSS plugin error) | Remove the config files or finish the setup with `@tailwindcss/postcss` v4 |
| `@supabase/supabase-js` and `src/environments` | 0 KB now; would be about 100 KB if imported eagerly | When added, lazy-load it behind the feature that needs it |
| `@angular/forms` + `rxjs` | about 50 KB raw | See §2: migrate the `ngModel` inputs to signals |

## 7. Lazy loading

| Feature | Strategy |
|---|---|
| AI background removal | Web Worker + dynamic `import('@huggingface/transformers')`; model cached with the Cache API after first download |
| AI magic erase | Web Worker + dynamic `import('onnxruntime-web')`; 28 MB model cached the same way |
| Virtual layer list | `@defer (on immediate)` inside the `> 40 layers` branch |
| Preset filter thumbnails | Built in `requestIdleCallback` (timeout 1.5 s; `setTimeout` fallback) after the image appears, not during load |

**Possible next step:** the Export, Open-URL and Keyboard-shortcuts dialogs and the Assets sticker/frame grids could become `@defer (on interaction)` child components. Most of the 138 KB editor chunk is template code, so splitting dialogs out would shave a further 10–20 KB from the initial load.

## 8. Virtual rendering

- **Layers panel:** above 40 layers (`VIRTUAL_LAYERS_AT`), rows render inside a `cdk-virtual-scroll-viewport` with a fixed `itemSize` of 37 px (`LAYER_ROW_PX`: a 36 px row plus a 1 px gap). Only the visible rows plus a 200–400 px buffer exist in the DOM.
  - The drag-and-drop indicator used to be an extra `<div>` between rows. It is now a `drop-before` class on the row itself, so every row keeps a fixed height and the virtual offsets stay correct.
  - The row markup is one `<ng-template>` shared by the plain list and the virtual list.
- **`layersTopDown`** (the reversed layer array) used to allocate a new array on every check. It is now cached and recomputed only when the history revision changes.
- **`dockPanels(side)`** is called about 10 times per check. It is now cached and the cache is cleared only when the layout changes (`persist`, `ensurePanel`).

## 9. Debounce and throttle

| Source | Before | After |
|---|---|---|
| Canvas hover hit-testing | Every `pointermove` | Once per animation frame (`scheduleHover`); cursor style only written when it changes |
| Cursor coordinate signal | n/a | Only set when the rounded value changes |
| Stage `ResizeObserver` | Every callback | rAF-throttled (`fitRaf`) |
| `render()` requests | rAF-coalesced | unchanged (already optimal) |
| Slider drags | Full-resolution pixel pass per tick | Reduced resolution during the drag, one full pass on release |
| Layout persistence | Every change | Unchanged: changes are discrete (drop, toggle, resize end), not per-frame |

## 10. Caching

| Cache | Key | Invalidated by |
|---|---|---|
| Base layer (`baseCache`) | image src, adjust, pro, rotate, flip, scale, w×h | Any of those changing; a new image loading |
| Preview source (`previewSrc`) | current image | Image change or document close (bitmap closed) |
| Stroke bounding boxes (`boxCache`, WeakMap) | point count, first and last point, stroke size, matrix | Geometry or zoom change; GC of the layer |
| Thumbnails (`thumbs`) | source blob URL | `releaseSrcs` when the source is no longer referenced |
| Preset thumbnails | current image src (`thumbsFor`) | Image change |
| Reversed layer list | history revision (`rev`) | `snapshot()` / `dropSnapshot()` |
| Dock panel lists | layout | `persist()` / `ensurePanel()` |
| AI models | URL (Cache API, in the worker) | Never (manual browser cache clear) |

---

## Further recommendations (ranked by impact)

1. **Move `applyPro` to a worker with `OffscreenCanvas`.** It is the only remaining O(pixels) JavaScript loop on the main thread. It now runs only when adjust/pro values change, but at 1600 px it still takes about 30–60 ms per slider tick on mid-range phones. A worker would keep the UI at 60 fps during slider drags.
2. **Replace `applyPro` with a WebGL fragment shader.** The per-pixel colour maths (temperature, tint, highlights/shadows, vignette, sharpen) maps directly to a shader. That is about 100× faster and frees the CPU entirely.
3. **Signals migration** of `docs`, `mode` and `layout`, and dropping `@angular/forms` (§2): about 13 KB gzip and finer-grained updates.
4. **Defer the dialogs and asset grids** into child components (§7).
5. **Structural sharing in history** (§4).
6. **Remove the unused Material theme CSS and the Tailwind config** (§6). This also unblocks `ng test`.

## Verification and limitations

- `ng build` passes with no errors or warnings. The numbers above come from `dist/imageditor/stats.json`.
- **Not tested in a browser in this session:** no browser was available to the tooling. Rendering speed-ups are reasoned from the code paths (per-pixel work removed from the per-frame path), not profiled. Before relying on them, check in Chrome DevTools → Performance:
  - Open a large (≥ 12 MP) photo.
  - Draw with the brush and confirm the frames show no `applyPro` / `getImageData` work.
  - Drag the Brightness slider and confirm the preview is softer during the drag and sharp on release.
  - Add more than 40 strokes and confirm the Layers panel switches to the virtual list and drag-reorder still works.
- **Unit tests could not run:** `ng test` fails on the Tailwind PostCSS plugin configuration, which predates this pass (see §6).
