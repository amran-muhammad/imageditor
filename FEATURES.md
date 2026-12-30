# FEATURES.md — Full Feature Audit

## ✅ Already Implemented

### Image Loading
- File picker (single + multi-select)
- Drag & drop onto canvas
- Clipboard paste (Ctrl+V)
- Load from URL (with CORS error handling)
- Multi-document tabs with thumbnails
- Document close with blob URL cleanup

### Canvas Rendering
- Transform pipeline: rotate, flip H/V, scale
- Preview downscaling (max 1600px for performance)
- Full-resolution export (up to 10,000px per side)
- requestAnimationFrame batching

### Adjustments (CSS Filter-based)
- Brightness (0–200%)
- Contrast (0–200%)
- Saturation (0–200%)
- Hue Rotation (0–360°)
- Sepia (0–100%)
- Grayscale (0–100%)
- Inversion (0–100%)
- Blur (0–20px)
- Opacity (0–100%)

### Pro Adjustments (Pixel-level)
- Highlights (-100 to +100)
- Shadows (-100 to +100)
- Warmth (-100 to +100)
- Tint (-100 to +100)
- Sharpness (0–100) — Laplacian unsharp mask
- Vignette (0–100) — radial darkening
- Grain (0–100) — deterministic noise
- Fade (0–100) — matte lift

### Filter Presets (12)
- Original, Vivid, Warm, Cool, B&W, Noir, Vintage, Film, Drama, Sunset, Fade, Pop
- Live thumbnails generated from current image

### Auto Enhance
- Histogram-based contrast stretch
- Average color cast detection → warmth/tint correction
- Shadow/highlight recovery

### Crop
- Freehand drag on canvas
- Aspect ratio lock: Free, 1:1, 4:3, 3:4, 16:9, 9:16
- Apply with button or Enter key
- Clear crop with button or Esc

### Transform
- Rotate ±90°
- Flip horizontal / vertical
- Resize by width (height auto-computed, aspect locked)

### Draw Tools
- Freehand brush (color, size 1–60px)
- Shapes: rect, ellipse, arrow, line (color, width, fill toggle)
- Mosaic brush: pixelate or blur mode (size 8–120px)

### Text & Stickers
- Text overlay (font Poppins, color, size 10–200px, text shadow outline)
- 30 emoji stickers (size 20–300px)
- Click-to-place on canvas
- Drag to reposition
- Selected item: resize smaller/bigger, recolor, delete

### Frames
- None, White, Black, Color (custom), Rounded, Polaroid, Film

### AI Tools (On-device WASM)
- Background removal → transparent PNG
- Background replacement: white, solid color, portrait blur
- Magic eraser (inpainting) — paint-to-erase strokes
- Model download with progress, cached in Cache API

### History
- Undo (Ctrl+Z, up to 50 states)
- Redo (Ctrl+Y / Ctrl+Shift+Z)
- Per-document history

### Zoom
- Zoom in/out buttons (+/-/0 keys)
- Ctrl+scroll wheel zoom
- Fit-to-stage on window resize
- Range: 10%–800%

### Export
- PNG (lossless)
- JPEG (quality 10–100%)
- WebP (quality 10–100%)
- Custom filename
- JPEG auto-adds white background

### Keyboard Shortcuts
- Ctrl+O: open file
- Ctrl+S: save/export
- Ctrl+Z: undo
- Ctrl+Y / Ctrl+Shift+Z: redo
- Enter: apply crop
- Delete/Backspace: remove selected item
- Esc: cancel tool/deselect
- +/-/0: zoom

---

## 🟡 Partially Implemented

| Feature | What's There | What's Missing |
|---|---|---|
| Text tool | Place text, set color/size, drag to move | No in-canvas edit, no font picker, no bold/italic, no alignment, no multi-line |
| Sticker tool | Emoji stickers, size control, drag | No custom image stickers, no rotation |
| Shape tool | Rect, ellipse, arrow, line, fill toggle | No rotation, no rounded rect radius, no dashed border, no gradient fill |
| Mosaic tool | Pixelate + blur brush | Brush is a stroke path, not circular — jagged edges on single dots |
| Selection | Click to select single item, drag to move | No multi-select, no resize handles, no rotation handle |
| Multi-document | Thumbnail strip, switch docs | Thumbnails show original `src` (not live-updated preview), no batch export |
| Frames | 7 frame styles | No custom frame width control, no shadow, no inner glow |
| Auto Enhance | Histogram-based corrections | No before/after split preview |
| Zoom | In/out/fit | No pan (can only scroll via overflow), no fit-width / fit-height buttons |
| Mobile responsive | Panel stacks below canvas on <760px | No touch gestures (pinch-zoom, two-finger pan), canvas cursor is always crosshair |
| Error handling | Error string displayed | No retry, no specific CORS guidance, errors auto-clear only on next action |

---

## ❌ Missing Features

### Core Editor

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Layer system | Foundation of professional editing; every item on its own layer enables blend modes, per-layer opacity, reordering | High | Refactor data model; Layer type with visibility, opacity, blend mode, lock |
| Resize handles on selection | Drag-to-resize text/shapes is industry standard UX | Medium | Hit-test corner/edge handles; matrix math for handle positions |
| Rotation handle on selection | Rotate individual items; Canva/Figma staple | Medium | Per-item rotation in data model, handle at top of bounding box |
| Multi-select | Select many items to move/align/delete together | Medium | Add `selected[]` array; shift-click / rubber band drag |
| Z-order controls | Bring forward / Send back items | Low | Array splice on items[] |
| Arrow key nudge | Move selected item 1px or 10px with Shift | Low | keydown handler extension |
| In-canvas text editing | Double-click text to edit in place | High | Overlay `<textarea>` or contenteditable div over canvas |
| Font picker | Choose from Google Fonts or system fonts | Medium | FontFace API + font list; depends on text refactor |
| Text bold/italic/underline | Basic text formatting | Low | Extend LabelItem model; adjust labelFont() |
| Text alignment (L/C/R) | Professional text tool requirement | Low | Extend LabelItem; adjust drawLabel() |
| Multi-line text | Wrap text to width, line breaks | Medium | Manual word wrap in drawLabel(); needs text box width |

### AI & Filters

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Curves adjustment | Industry-standard tonal control (Lightroom, Photoshop) | High | Custom cubic spline UI + pixel LUT |
| Levels adjustment | Black/white/mid point sliders | Medium | Histogram display + pixel remap |
| Color channels (R/G/B) | Fine-tune individual color channels | Medium | Per-channel pixel manipulation |
| Selective color (HSL range mask) | Adjust specific hue ranges (Lightroom HSL) | High | Pixel-level HSL conversion + range mask |
| AI upscale | Super-resolution (useful for small images) | High | ONNX ESRGAN or similar |
| AI colorize | Colorize grayscale photos | High | Separate ONNX model |
| AI face retouch | Smooth skin, whiten teeth | High | Face detection + local inpainting |

### Canvas & Tools

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Pan tool (hand/space) | Navigate large images without scroll | Low | Translate canvas container on drag; Space+drag |
| Eyedropper | Sample color from image | Medium | ctx.getImageData at pointer position |
| Gradient fill | Shapes/backgrounds with gradient | High | CanvasGradient API; extend ShapeItem |
| Custom image overlay | Place a logo/watermark image on canvas | Medium | Add ImageItem type; file input |
| Grid & ruler | Align elements precisely | Medium | Overlay canvas or SVG grid |
| Snap to grid/item | Auto-align while dragging | Medium | Snap threshold in drag handler |
| Healing brush | Smart fill from surrounding pixels | High | Patch-based synthesis or CNN |
| Clone stamp | Copy pixels from one area to another | Medium | Two-pointer canvas operation |
| Selection tools (lasso, magic wand) | Select irregular regions | High | Region fill algorithm + mask compositing |

### Project & Cloud

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Supabase Auth (login/signup) | Required for cloud save, user projects | Medium | @supabase/supabase-js; auth guards |
| Cloud project save (Supabase Storage) | Persistent editing sessions | High | Serialize EditState → JSON; image blobs → Storage bucket |
| Project library | Browse saved projects | Medium | Supabase DB table; project list component |
| Template gallery | Pre-made designs for social media etc. | High | Template data model; Supabase DB + Storage |
| Share link | Public read-only view of exported image | Medium | Supabase Storage public URL; short link |
| Collaboration | Multi-user real-time editing | Very High | Supabase Realtime; CRDT or operational transform |

### Export & Integration

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Copy to clipboard | Paste into other apps instantly | Low | navigator.clipboard.write(ClipboardItem) |
| Export to PDF | Print/document workflows | Medium | jsPDF or canvas-to-PDF |
| Batch export (all docs) | Process multiple images at once | Medium | Loop over docs[]; zip via JSZip |
| Social media size presets | Instagram/Twitter/Facebook canvas sizes | Low | Extend crop aspects with named sizes |
| Print dialog | Direct print support | Low | window.print() with canvas as background |
| SVG export | Scalable vector export of overlays | Very High | Re-render items as SVG elements |

### UX & Accessibility

| Feature | Why Important | Complexity | Dependencies |
|---|---|---|---|
| Dark / light theme toggle | User preference; accessibility | Low | CSS custom properties; theme service |
| Before/after split view | Show effect of edits | Medium | Side-by-side or draggable divider canvas |
| Pinch-to-zoom (touch) | Mobile/tablet usability | Medium | PointerEvent / touch event math |
| ARIA labels & roles | Screen reader accessibility | Low | Add aria-* attributes; role="toolbar" |
| Undo/Redo history panel | See list of past actions | Medium | Label each snapshot in history |
| Keyboard-driven toolbar navigation | Tab through tools, Space to activate | Low | tabindex + keydown on tool buttons |
| Onboarding / empty state tips | New user retention | Low | First-visit overlay or tooltip tour |
| Notifications / toast | Feedback for save, copy, errors | Low | Toast component |
