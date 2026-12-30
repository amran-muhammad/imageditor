# TODO.md

## Immediate (Before Any Feature Work)

- [ ] **1. Upgrade Angular 17.3 → 20** (`ng update @angular/core @angular/cli`)
- [ ] **2. Install Angular Material** (`ng add @angular/material`)
- [ ] **3. Install Tailwind CSS** (`ng add @tailwindcss/schematics` or manual)
- [ ] **4. Install Supabase client** (`npm install @supabase/supabase-js`)
- [ ] **5. Add Supabase environment config** (`environment.ts` with `supabaseUrl`, `supabaseKey`)

---

## Architecture Refactor (P0)

- [ ] **6. Create `EditorStateService`** — move all `docs[]`, `current`, `tool`, `zoom`, `cropRect`, `selected` out of `AppComponent` into an injectable Signal-based service
- [ ] **7. Split `AppComponent` into feature components**:
  - [ ] `ToolbarComponent` — tab bar + undo/redo
  - [ ] `SidebarComponent` — tab panes (AI, Filters, Adjust, Crop, Draw, Text, Frames)
  - [ ] `CanvasComponent` — stage, canvas element, pointer events
  - [ ] `ExportBarComponent` — format/quality/filename/save controls
  - [ ] `DocumentTabsComponent` — multi-image thumbnail strip
- [ ] **8. Migrate to Angular Signals** — `signal()` for reactive state, `computed()` for derived values (`canUndo`, `outputSize`, etc.)
- [ ] **9. Add lazy routing** — `/editor`, `/login`, `/projects` with `loadComponent` / `loadChildren`
- [ ] **10. Move interfaces to `src/app/models/`** — `ImageDoc`, `EditState`, `Stroke`, `Item`, `LabelItem`, `ShapeItem`

---

## Critical UX Fixes (P0)

- [ ] **11. Selection resize handles** — 8-point handles around selected bounding box; drag corner/edge to resize
- [ ] **12. Selection rotation handle** — handle above bounding box; drag to rotate item
- [ ] **13. Per-item rotation in data model** — add `rotation: number` to `LabelItem` and `ShapeItem`; apply in `drawLabel` / `drawShape`
- [ ] **14. In-canvas text editing** — double-click existing text item to open overlay `<textarea>` for editing
- [ ] **15. Copy to clipboard** — `navigator.clipboard.write(new ClipboardItem({'image/png': blob}))` on Ctrl+C

---

## Important Features (P1)

### Text
- [ ] **16. Font picker** — load Google Fonts list; `FontFace` API to load selected font; update `labelFont()`
- [ ] **17. Text bold / italic** — extend `LabelItem` with `bold`, `italic`; update `labelFont()`
- [ ] **18. Text alignment** (left / center / right) — extend model; update `drawLabel()` and bounding box
- [ ] **19. Multi-line text** — word-wrap by fixed width in `drawLabel()`; store `maxWidth` in `LabelItem`

### Selection
- [ ] **20. Multi-select** — Shift+click to toggle; rubber-band drag to select multiple; move all selected together
- [ ] **21. Z-order** — Bring Forward / Send Back / Bring to Front / Send to Back buttons in selected item card

### Tools
- [ ] **22. Pan tool** — Space + drag (or hand tool icon); translate canvas viewport
- [ ] **23. Eyedropper** — click canvas to sample color into `brushColor` / `textColor`
- [ ] **24. Arrow key nudge** — 1px per press; 10px with Shift; for selected item

### Crop
- [ ] **25. Social media size presets** — Instagram Post (1:1), Story (9:16), Twitter header (3:1), LinkedIn banner (4:1), YouTube thumbnail (16:9)

### Layers
- [ ] **26. Layer data model** — `Layer { id, name, visible, locked, opacity, blendMode, items[] }`
- [ ] **27. Layer panel component** — list, drag-to-reorder, visibility toggle, lock toggle
- [ ] **28. Per-layer opacity slider**
- [ ] **29. Blend modes** (Multiply, Screen, Overlay, Soft Light) — apply via `globalCompositeOperation` per layer

### Adjustments
- [ ] **30. Histogram display** — live luma histogram in Adjust panel; computed from `getImageData`
- [ ] **31. Levels** — min/mid/max point sliders mapped to pixel LUT
- [ ] **32. Curves** — cubic spline control points; per-channel (RGB + master); real-time pixel LUT

### Cloud (Supabase)
- [ ] **33. Auth — Sign Up / Sign In** — email/password + Google OAuth via Supabase Auth
- [ ] **34. Auth guard** — protect `/projects` and `/editor` with `CanActivateFn`
- [ ] **35. User session** — `AuthService` wrapping `supabase.auth.getUser()` and `onAuthStateChange`
- [ ] **36. Project save** — serialize `EditState` to JSON + upload image blob to Supabase Storage bucket
- [ ] **37. Project list page** — `/projects` route; list from Supabase DB `projects` table
- [ ] **38. Auto-save** — debounced 3s after last edit; save to Supabase

---

## Nice to Have (P2)

- [ ] **39. Before/after split view** — draggable vertical divider showing original vs edited
- [ ] **40. Dark / light / system theme** — CSS custom properties; `ThemeService`
- [ ] **41. Pinch-to-zoom** — `PointerEvent` two-finger distance tracking
- [ ] **42. Batch export** — export all open docs as ZIP via `JSZip`
- [ ] **43. Undo/Redo history panel** — show list of snapshot labels; click to jump to state
- [ ] **44. Toast notifications** — `ToastService`; replace `error` string with styled toasts
- [ ] **45. ARIA labels** — `aria-label` on all buttons, `role="toolbar"` on tab bar, focus management
- [ ] **46. Template gallery** — `/templates`; pre-made designs from Supabase Storage
- [ ] **47. Share link** — Supabase Storage public URL after export; copy-to-clipboard
- [ ] **48. AI upscale** — ONNX ESRGAN model in ai.worker.ts; 2× / 4× options
- [ ] **49. AI colorize** — ONNX model for grayscale-to-color conversion
- [ ] **50. Export to PDF** — `jsPDF` + canvas `toDataURL`
- [ ] **51. Grid & snap** — toggle grid overlay; snap threshold in drag handler
- [ ] **52. Ruler** — SVG ruler overlay on stage edges
- [ ] **53. Healing brush** — patch-based fill from surrounding area
- [ ] **54. Custom image overlay** — drag a logo/watermark file onto canvas; `ImageItem` type
- [ ] **55. Gradient fill** — `CanvasGradient` for shapes and text
- [ ] **56. Onboarding tour** — first-visit walkthrough overlay
- [ ] **57. SVG export** — re-render items array as `<svg>` for vector-quality text/shapes
- [ ] **58. Print** — `window.print()` with canvas as `background-image`

---

## Bugs / Known Issues

- [ ] **B1.** Thumbnail strip shows `state.src` (the edited blob URL) not a composite preview — after cropping, the thumb shows the cropped base image but no strokes/text drawn on top
- [ ] **B2.** Mosaic/blur stroke is a stroked path, not a circular brush — single dot leaves a tiny mark instead of the expected circle size
- [ ] **B3.** `srcPerCss()` can return Infinity when canvas has zero CSS width (before first layout paint) — causes NaN in item placement
- [ ] **B4.** `loadFromUrl()` has no timeout — a hanging server stalls the spinner indefinitely
- [ ] **B5.** Closing a doc while AI is busy does not cancel the in-flight Worker message — `bake()` will fire on the wrong doc
- [ ] **B6.** `makePresetThumbs()` is called on every image load even when presets haven't changed — blocking main thread for ~12 canvas renders
- [ ] **B7.** `measureCtx` is created at class-field initialization time (`document.createElement`) which throws if Angular SSR is ever added
- [ ] **B8.** `eraseStrokes` are component state, not inside `EditState` — they are lost on undo/redo and not part of history
