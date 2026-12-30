# ARCHITECTURE.md

## Overview

A browser-only image editor built on Angular 17.3 with a single HTML5 Canvas rendering pipeline and on-device AI via WebAssembly.

> **Important discrepancy:** The project brief describes Angular 20, Angular Material, Tailwind CSS, Signals, and Supabase integration. **None of these are present in the current codebase.** The actual stack is Angular 17.3, plain SCSS, zone.js change detection, and no backend integration.

---

## Actual Tech Stack

| Concern | Reality |
|---|---|
| Framework | Angular 17.3 (not 20) |
| Styling | Custom SCSS (no Tailwind, no Angular Material) |
| State | Zone.js + property bindings (no Signals) |
| Rendering | HTML5 Canvas 2D API |
| AI | @huggingface/transformers + onnxruntime-web in a Web Worker |
| Backend | None (no Supabase) |
| Routing | None (empty routes array) |
| Component count | 1 (AppComponent) |

---

## Folder Structure

```
src/
├── app/
│   ├── ai/
│   │   ├── ai.types.ts          # AiRequest / AiResponse message types
│   │   ├── ai.service.ts        # Web Worker bridge (segment, inpaint)
│   │   └── ai.worker.ts         # WASM inference runner (HuggingFace + ONNX)
│   ├── app.component.ts         # Entire application logic (1,034 lines)
│   ├── app.component.html       # Template (262 lines)
│   ├── app.component.scss       # All styles (638 lines)
│   ├── app.component.spec.ts    # Empty spec file
│   ├── app.routes.ts            # Empty routes array
│   ├── app.config.ts            # Router provider only
│   └── image-ops.ts             # Pure functions: filters, presets, frames, auto-enhance
├── assets/
│   └── img/                     # 4 SVG icons (flip/rotate)
├── index.html
├── main.ts
└── styles.scss                  # Empty global styles
```

---

## Component Architecture (Current)

The entire application lives in a single God Component:

```
AppComponent
  ├── State: docs[], current, tool, zoom, cropRect, selected, ...
  ├── Canvas: direct DOM reference via @ViewChild
  ├── Rendering: paint() → requestAnimationFrame loop
  ├── History: snapshot()/undo()/redo() on EditState
  ├── AI: delegates to AiService → Web Worker
  └── Export: toBlob() → <a download>
```

There are no child components, directives, pipes, or dedicated services beyond `AiService`.

---

## Data Model

```typescript
ImageDoc {
  id, name, size, originalSrc,
  state: EditState,
  past: EditState[],   // undo stack (max 50)
  future: EditState[]  // redo stack
}

EditState {
  src: string          // blob: URL of current base image
  adjust: Adjust       // CSS filter values
  pro: Pro             // pixel-level adjustments
  preset: string       // active preset id
  rotate: 0|90|180|270
  flipH: 1|-1
  flipV: 1|-1
  scale: number        // resize factor
  strokes: Stroke[]    // freehand + mosaic/blur strokes
  items: Item[]        // text, stickers, shapes
  frame: Frame
}
```

---

## Rendering Pipeline

```
render()
  └── requestAnimationFrame
        └── paint(canvas, overlay=true, k)
              ├── translate/rotate/scale (transform matrix)
              ├── ctx.filter = filterCss(adjust)   ← CSS filters
              ├── ctx.drawImage(img)
              ├── applyPro(ctx, w, h, pro)          ← getImageData pixel loop
              ├── maskedEffect(pixelate/blur strokes)
              ├── strokePaths(draw strokes)
              ├── drawLabel / drawShape (items)
              ├── drawFrame(ctx, w, h, frame)
              └── overlay: erase preview, selection box, crop overlay
```

Preview uses `k = min(1, 1600/max(w,h))` for performance; export uses `k=1`.

---

## AI Pipeline

```
AppComponent.removeBackground() / magicErase()
  → AiService.segment(canvas) / inpaint(canvas, mask)
    → Web Worker (ai.worker.ts)
      ├── segment: HuggingFace pipeline('background-removal', 'onnx-community/ormbg-ONNX')
      └── inpaint: ONNX InferenceSession (migan_pipeline_v2.onnx from HuggingFace CDN)
    ← Uint8ClampedArray (alpha mask or RGBA result)
  → bake(outputCanvas)   ← flattens result into new blob: URL
```

Models are cached in the Cache API (`image-editor-models`). First use downloads ~40–80 MB.

---

## History System

- Each undoable action calls `snapshot()` which `structuredClone`s `EditState` onto `past[]`
- Slider drags batch: `sliderActive` flag prevents a snapshot per pixel
- Undo: pops `past[]` onto `state`, pushes old `state` to `future[]`
- Max 50 states per document
- `bake()` (crop, AI ops) creates a new EditState with fresh `src` and clears strokes/items

---

## Export System

- `paint(canvas, false, 1)` renders at full resolution without overlay
- JPEG adds white background compositing pass
- `canvas.toBlob()` → `<a download>` trigger
- Formats: PNG, JPEG (quality 10–100), WebP

---

## Missing Architecture Pieces

| Missing | Impact |
|---|---|
| No feature modules or lazy routes | Entire app loads at once |
| No state management service | All state tightly coupled to view |
| No component decomposition | Zero reusability, hard to test |
| No Angular Signals | Re-renders entire zone on any mutation |
| No Angular Material | Custom UI reimplemented from scratch |
| No Tailwind | All utility CSS hand-written |
| No Supabase | No persistence, auth, or cloud storage |
| No unit tests | Only an empty `.spec.ts` |
