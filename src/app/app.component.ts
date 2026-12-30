import { Component, ElementRef, HostListener, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  Adjust, DEFAULT_ADJUST, DEFAULT_PRO, Frame, FrameStyle, PRESETS, PRO_SLIDERS, Preset, Pro,
  applyPro, autoEnhance, drawFrame, filterCss,
} from './image-ops';
import { AiService } from './ai/ai.service';

type Tab = 'ai' | 'filters' | 'adjust' | 'crop' | 'draw' | 'text' | 'frames';
type Tool = 'none' | 'crop' | 'draw' | 'text' | 'sticker' | 'shape' | 'mosaic' | 'erase';
type ShapeKind = 'rect' | 'ellipse' | 'arrow' | 'line';
type BgMode = 'transparent' | 'white' | 'color' | 'blur';
type Format = 'image/png' | 'image/jpeg' | 'image/webp';
interface Pt { x: number; y: number; }
interface Rect { x: number; y: number; w: number; h: number; }
interface Stroke { kind: 'draw' | 'pixelate' | 'blur'; color: string; size: number; points: Pt[]; }
interface LabelItem { kind: 'text' | 'sticker'; text: string; x: number; y: number; color: string; size: number; }
interface ShapeItem { kind: ShapeKind; x1: number; y1: number; x2: number; y2: number; color: string; width: number; fill: boolean; }
type Item = LabelItem | ShapeItem;
interface EditState {
  src: string; adjust: Adjust; pro: Pro; preset: string; rotate: number; flipH: number; flipV: number;
  scale: number; strokes: Stroke[]; items: Item[]; frame: Frame;
}
interface ImageDoc {
  id: number; name: string; size: number; originalSrc: string;
  state: EditState; past: EditState[]; future: EditState[];
}

const isLabel = (it: Item): it is LabelItem => it.kind === 'text' || it.kind === 'sticker';

const MAX_HISTORY = 50;
const MAX_OUTPUT_PX = 10000;
const PREVIEW_MAX_PX = 1600;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent {
  title = 'imageditor';
  private ai = inject(AiService);

  readonly tabs: { id: Tab; name: string }[] = [
    { id: 'ai', name: 'AI' },
    { id: 'filters', name: 'Filters' },
    { id: 'adjust', name: 'Adjust' },
    { id: 'crop', name: 'Crop' },
    { id: 'draw', name: 'Draw' },
    { id: 'text', name: 'Text' },
    { id: 'frames', name: 'Frames' },
  ];
  tab: Tab = 'ai';

  readonly filters: { id: keyof Adjust; name: string; max: number; unit: string }[] = [
    { id: 'brightness', name: 'Brightness', max: 200, unit: '%' },
    { id: 'contrast', name: 'Contrast', max: 200, unit: '%' },
    { id: 'saturation', name: 'Saturation', max: 200, unit: '%' },
    { id: 'hue', name: 'Hue', max: 360, unit: '°' },
    { id: 'sepia', name: 'Sepia', max: 100, unit: '%' },
    { id: 'grayscale', name: 'Grayscale', max: 100, unit: '%' },
    { id: 'inversion', name: 'Inversion', max: 100, unit: '%' },
    { id: 'blur', name: 'Blur', max: 20, unit: 'px' },
    { id: 'opacity', name: 'Opacity', max: 100, unit: '%' },
  ];
  readonly proSliders = PRO_SLIDERS;
  readonly presets = PRESETS;
  readonly stickers = ['😀', '😂', '😍', '😎', '🥳', '😢', '😡', '👍', '👏', '🙏', '❤️', '🔥', '⭐', '✨', '🎉', '🎂', '🌸', '🌈', '☀️', '🌙', '⚡', '💯', '✅', '❌', '➡️', '📍', '💬', '👑', '🐱', '🐶'];
  readonly shapes: { id: ShapeKind; name: string }[] = [
    { id: 'rect', name: 'Box' }, { id: 'ellipse', name: 'Circle' }, { id: 'arrow', name: 'Arrow' }, { id: 'line', name: 'Line' },
  ];
  readonly aspects: { name: string; value: number }[] = [
    { name: 'Free', value: 0 }, { name: '1:1', value: 1 }, { name: '4:3', value: 4 / 3 },
    { name: '3:4', value: 3 / 4 }, { name: '16:9', value: 16 / 9 }, { name: '9:16', value: 9 / 16 },
  ];
  readonly frameStyles: { id: FrameStyle; name: string }[] = [
    { id: 'none', name: 'None' }, { id: 'white', name: 'White' }, { id: 'black', name: 'Black' }, { id: 'color', name: 'Color' },
    { id: 'rounded', name: 'Rounded' }, { id: 'polaroid', name: 'Polaroid' }, { id: 'film', name: 'Film' },
  ];

  docs: ImageDoc[] = [];
  current = -1;
  loading = false;
  error = '';
  dragOver = false;
  urlInput = '';

  tool: Tool = 'none';
  brushColor = '#ff3b30';
  brushSize = 8;
  mosaicMode: 'pixelate' | 'blur' = 'pixelate';
  mosaicSize = 30;
  shapeKind: ShapeKind = 'rect';
  shapeFill = false;
  textValue = 'Hello';
  textColor = '#ffffff';
  textSize = 48;
  sticker = '😀';
  stickerSize = 80;
  cropRect: Rect | null = null;
  cropAspect = 0;
  selected = -1;
  resizeWidth = 0;
  zoom = 1;
  format: Format = 'image/png';
  quality = 92;
  fileName = 'edited-image';
  presetThumbs: Record<string, string> = {};

  aiBusy = false;
  aiStatus = '';
  bgMode: BgMode = 'transparent';
  bgColor = '#4a90e2';
  bgBlur = 12;
  eraseStrokes: Stroke[] = [];
  eraseSize = 40;

  private img?: HTMLImageElement;
  private imgSrc = '';
  private thumbsFor = '';
  private canvas?: HTMLCanvasElement;
  private matrix = new DOMMatrix();
  private k = 1;
  private raf = 0;
  private pointerDown = false;
  private cropStart: Pt | null = null;
  private dragFrom: Pt | null = null;
  private dragMoved = false;
  private sliderActive = false;
  private nextId = 1;
  private measureCtx = document.createElement('canvas').getContext('2d')!;

  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;
  @ViewChild('stage') stage?: ElementRef<HTMLDivElement>;
  @ViewChild('canvas') set canvasEl(el: ElementRef<HTMLCanvasElement> | undefined) {
    this.canvas = el?.nativeElement;
    this.render();
  }

  get doc(): ImageDoc | undefined { return this.docs[this.current]; }
  get canUndo(): boolean { return !!this.doc?.past.length; }
  get canRedo(): boolean { return !!this.doc?.future.length; }
  get imageReady(): boolean { return !!this.doc && !!this.img && this.imgSrc === this.doc.state.src; }
  get selectedItem(): Item | undefined { return this.doc?.state.items[this.selected]; }
  get selectedIsLabel(): boolean { const it = this.selectedItem; return !!it && (it.kind === 'text' || it.kind === 'sticker'); }

  get originalSize(): { w: number; h: number } {
    return this.img ? { w: this.img.naturalWidth, h: this.img.naturalHeight } : { w: 0, h: 0 };
  }

  get outputSize(): { w: number; h: number } {
    const b = this.baseSize();
    const s = this.doc?.state.scale ?? 1;
    return { w: Math.max(1, Math.round(b.w * s)), h: Math.max(1, Math.round(b.h * s)) };
  }

  get resizeHeight(): number {
    const b = this.baseSize();
    return b.w ? Math.round((this.resizeWidth * b.h) / b.w) : 0;
  }

  // ---------- Input ----------

  openPicker() { this.fileInput?.nativeElement.click(); }

  onFileInput(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files) this.addFiles(Array.from(input.files));
    input.value = '';
  }

  onDragOver(e: DragEvent) { e.preventDefault(); this.dragOver = true; }

  onDrop(e: DragEvent) {
    e.preventDefault();
    this.dragOver = false;
    if (e.dataTransfer?.files.length) this.addFiles(Array.from(e.dataTransfer.files));
  }

  @HostListener('window:paste', ['$event'])
  onPaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.some(f => f.type.startsWith('image/'))) {
      e.preventDefault();
      this.addFiles(files);
    }
  }

  async loadFromUrl() {
    const url = this.urlInput.trim();
    if (!url) return;
    this.loading = true;
    this.error = '';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) throw new Error();
      const name = url.split('/').pop()?.split('?')[0] || 'image';
      this.urlInput = '';
      this.addFiles([new File([blob], name, { type: blob.type })]);
    } catch {
      this.loading = false;
      this.error = 'Could not load that URL. The site may block cross-origin access, or it is not an image.';
    }
  }

  addFiles(files: File[]) {
    const images = files.filter(f => f.type.startsWith('image/'));
    if (!images.length) {
      this.error = 'Please choose an image file.';
      return;
    }
    this.error = '';
    for (const f of images) {
      const src = URL.createObjectURL(f);
      this.docs.push({
        id: this.nextId++, name: f.name, size: f.size, originalSrc: src,
        state: this.freshState(src), past: [], future: [],
      });
    }
    this.selectDoc(this.docs.length - 1);
  }

  selectDoc(i: number) {
    this.current = i;
    this.tool = 'none';
    this.cropRect = null;
    this.selected = -1;
    this.eraseStrokes = [];
    this.zoom = 1;
    this.fileName = (this.doc?.name.replace(/\.[^.]+$/, '') || 'image') + '-edited';
    this.loadCurrentImage();
  }

  removeDoc(i: number, e: Event) {
    e.stopPropagation();
    const [removed] = this.docs.splice(i, 1);
    const srcs = new Set([removed.originalSrc, removed.state.src, ...removed.past.map(s => s.src), ...removed.future.map(s => s.src)]);
    srcs.forEach(s => s.startsWith('blob:') && URL.revokeObjectURL(s));
    if (!this.docs.length) {
      this.current = -1;
      this.img = undefined;
      this.imgSrc = '';
      return;
    }
    const next = i < this.current ? this.current - 1 : Math.min(this.current, this.docs.length - 1);
    this.selectDoc(next);
  }

  private loadCurrentImage(): Promise<void> {
    const doc = this.doc;
    if (!doc) return Promise.resolve();
    if (this.imgSrc === doc.state.src) {
      this.resizeWidth = this.outputSize.w;
      this.render();
      return Promise.resolve();
    }
    this.loading = true;
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        if (this.doc === doc) {
          this.img = img;
          this.imgSrc = doc.state.src;
          this.resizeWidth = this.outputSize.w;
          this.makePresetThumbs();
          this.render();
        }
        this.loading = false;
        resolve();
      };
      img.onerror = () => {
        this.error = 'Failed to load image.';
        this.loading = false;
        resolve();
      };
      img.src = doc.state.src;
    });
  }

  // ---------- Tabs, presets & adjustments ----------

  setTab(t: Tab) {
    this.tab = t;
    this.tool = t === 'crop' ? 'crop' : 'none';
    this.cropRect = null;
    this.render();
  }

  applyPreset(p: Preset) {
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST, ...p.adjust };
      s.pro = { ...DEFAULT_PRO, ...p.pro };
      s.preset = p.id;
    });
  }

  setValue(group: 'adjust' | 'pro', key: string, e: Event) {
    const d = this.doc;
    if (!d) return;
    if (!this.sliderActive) {
      this.snapshot();
      this.sliderActive = true;
    }
    (d.state[group] as unknown as Record<string, number>)[key] = +(e.target as HTMLInputElement).value;
    this.render();
  }

  endSlide() { this.sliderActive = false; }

  resetAdjust() {
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST };
      s.pro = { ...DEFAULT_PRO };
      s.preset = 'original';
    });
  }

  autoEnhance() {
    if (!this.img) return;
    const r = autoEnhance(this.img, this.img.naturalWidth, this.img.naturalHeight);
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST, ...r.adjust };
      s.pro = { ...DEFAULT_PRO, ...r.pro };
    });
  }

  setFrame(style: FrameStyle) { this.edit(s => (s.frame = { ...s.frame, style })); }

  setFrameColor(color: string) { this.edit(s => (s.frame = { style: 'color', color })); }

  rotate(dir: 1 | -1) { this.edit(s => (s.rotate = (s.rotate + 90 * dir + 360) % 360)); }

  flip(axis: 'h' | 'v') {
    this.edit(s => {
      if (axis === 'h') s.flipH *= -1;
      else s.flipV *= -1;
    });
  }

  applyResize() {
    const b = this.baseSize();
    const w = Math.round(this.resizeWidth);
    if (!b.w || w < 1) return;
    if (w > MAX_OUTPUT_PX || this.resizeHeight > MAX_OUTPUT_PX) {
      this.error = `Maximum size is ${MAX_OUTPUT_PX}px per side.`;
      return;
    }
    this.error = '';
    this.edit(s => (s.scale = w / b.w));
  }

  async resetAll() {
    const d = this.doc;
    if (!d) return;
    this.snapshot();
    d.state = this.freshState(d.originalSrc);
    this.tool = this.tab === 'crop' ? 'crop' : 'none';
    this.cropRect = null;
    this.selected = -1;
    this.eraseStrokes = [];
    await this.loadCurrentImage();
  }

  private edit(fn: (s: EditState) => void) {
    if (!this.doc) return;
    this.snapshot();
    fn(this.doc.state);
    this.resizeWidth = this.outputSize.w;
    this.render();
  }

  // ---------- History ----------

  private snapshot() {
    const d = this.doc;
    if (!d) return;
    d.past.push(structuredClone(d.state));
    if (d.past.length > MAX_HISTORY) d.past.shift();
    d.future = [];
  }

  private dropSnapshot() {
    const d = this.doc;
    if (d?.past.length) d.state = d.past.pop()!;
  }

  undo() {
    const d = this.doc;
    if (!d?.past.length) return;
    d.future.push(d.state);
    d.state = d.past.pop()!;
    this.afterHistory();
  }

  redo() {
    const d = this.doc;
    if (!d?.future.length) return;
    d.past.push(d.state);
    d.state = d.future.pop()!;
    this.afterHistory();
  }

  private afterHistory() {
    this.cropRect = null;
    this.selected = -1;
    this.loadCurrentImage();
  }

  // ---------- Tools ----------

  setTool(t: Tool) {
    this.tool = this.tool === t ? 'none' : t;
    this.cropRect = null;
    this.selected = -1;
    this.render();
  }

  onPointerDown(e: PointerEvent) {
    const d = this.doc;
    if (!this.canvas || !d || this.aiBusy) return;
    const p = this.toCanvas(e);
    const sp = this.toSource(p);
    const sizeK = this.srcPerCss();

    if (this.tool === 'none') {
      this.selected = this.hitItem(p);
      if (this.selected >= 0) this.startPointer(e, sp);
      this.render();
      return;
    }
    if (this.tool === 'text' || this.tool === 'sticker') {
      const text = this.tool === 'text' ? this.textValue.trim() : this.sticker;
      if (!text) return;
      this.snapshot();
      d.state.items.push({
        kind: this.tool, text, x: sp.x, y: sp.y,
        color: this.textColor, size: (this.tool === 'text' ? this.textSize : this.stickerSize) * sizeK,
      });
      this.selected = d.state.items.length - 1;
      this.render();
      return;
    }
    this.startPointer(e, sp);
    if (this.tool === 'crop') {
      this.cropStart = p;
      this.cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
    } else if (this.tool === 'shape') {
      this.snapshot();
      d.state.items.push({
        kind: this.shapeKind, x1: sp.x, y1: sp.y, x2: sp.x, y2: sp.y,
        color: this.brushColor, width: this.brushSize * sizeK, fill: this.shapeFill,
      });
      this.selected = d.state.items.length - 1;
    } else if (this.tool === 'erase') {
      this.eraseStrokes.push({ kind: 'draw', color: '', size: this.eraseSize * sizeK, points: [sp] });
    } else {
      this.snapshot();
      const kind = this.tool === 'mosaic' ? this.mosaicMode : 'draw';
      const size = (this.tool === 'mosaic' ? this.mosaicSize : this.brushSize) * sizeK;
      d.state.strokes.push({ kind, color: this.brushColor, size, points: [sp] });
    }
    this.render();
  }

  onPointerMove(e: PointerEvent) {
    const d = this.doc;
    if (!this.pointerDown || !d || !this.canvas) return;
    const p = this.toCanvas(e);
    const sp = this.toSource(p);
    if (this.tool === 'crop' && this.cropStart) {
      this.cropRect = this.aspectRect(this.cropStart, p);
    } else if (this.tool === 'none' && this.dragFrom) {
      const it = d.state.items[this.selected];
      if (!it) return;
      if (!this.dragMoved) {
        this.snapshot();
        this.dragMoved = true;
      }
      const item = d.state.items[this.selected];
      const dx = sp.x - this.dragFrom.x, dy = sp.y - this.dragFrom.y;
      if (isLabel(item)) {
        item.x += dx; item.y += dy;
      } else {
        item.x1 += dx; item.y1 += dy; item.x2 += dx; item.y2 += dy;
      }
      this.dragFrom = sp;
    } else if (this.tool === 'shape') {
      const it = d.state.items[d.state.items.length - 1] as ShapeItem;
      it.x2 = sp.x; it.y2 = sp.y;
    } else if (this.tool === 'erase') {
      this.eraseStrokes[this.eraseStrokes.length - 1]?.points.push(sp);
    } else if (this.tool === 'draw' || this.tool === 'mosaic') {
      d.state.strokes[d.state.strokes.length - 1].points.push(sp);
    }
    this.render();
  }

  onPointerUp() {
    const d = this.doc;
    if (this.pointerDown && d && this.tool === 'shape') {
      const it = d.state.items[d.state.items.length - 1] as ShapeItem;
      if (Math.hypot(it.x2 - it.x1, it.y2 - it.y1) < 3 * this.srcPerCss()) {
        this.dropSnapshot();
        this.selected = -1;
        this.render();
      }
    }
    this.pointerDown = false;
    this.cropStart = null;
    this.dragFrom = null;
  }

  private startPointer(e: PointerEvent, sp: Pt) {
    this.canvas!.setPointerCapture(e.pointerId);
    this.pointerDown = true;
    this.dragFrom = sp;
    this.dragMoved = false;
  }

  deleteSelected() {
    if (this.selected < 0) return;
    const i = this.selected;
    this.selected = -1;
    this.edit(s => s.items.splice(i, 1));
  }

  resizeSelected(f: number) {
    const i = this.selected;
    this.edit(s => {
      const it = s.items[i];
      if (it && isLabel(it)) it.size *= f;
      else if (it) it.width *= f;
    });
  }

  recolorSelected(color: string) {
    const i = this.selected;
    this.edit(s => s.items[i] && (s.items[i].color = color));
  }

  async applyCrop() {
    const d = this.doc;
    if (!d || !this.cropRect || !this.img) return;
    const r = this.normRect(this.cropRect, 1 / this.k);
    if (r.w < 2 || r.h < 2) return;
    const full = document.createElement('canvas');
    this.paint(full, false, 1);
    const out = document.createElement('canvas');
    out.width = r.w;
    out.height = r.h;
    out.getContext('2d')!.drawImage(full, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    await this.bake(out);
  }

  private aspectRect(s: Pt, p: Pt): Rect {
    let w = p.x - s.x, h = p.y - s.y;
    const a = this.cropAspect;
    if (!a || !this.canvas) return { x: s.x, y: s.y, w, h };
    const sw = Math.sign(w) || 1, sh = Math.sign(h) || 1;
    let aw = Math.abs(w), ah = Math.abs(h);
    if (aw / Math.max(ah, 1e-6) > a) aw = ah * a; else ah = aw / a;
    const maxW = sw > 0 ? this.canvas.width - s.x : s.x;
    const maxH = sh > 0 ? this.canvas.height - s.y : s.y;
    if (aw > maxW) { aw = maxW; ah = aw / a; }
    if (ah > maxH) { ah = maxH; aw = ah * a; }
    w = aw * sw; h = ah * sh;
    return { x: s.x, y: s.y, w, h };
  }

  /** Replace the image with a flattened result; filters and drawings reset, history keeps the previous state. */
  private async bake(c: HTMLCanvasElement) {
    const d = this.doc;
    if (!d) return;
    const blob = await this.toBlob(c, 'image/png');
    this.snapshot();
    d.state = this.freshState(URL.createObjectURL(blob));
    this.tool = 'none';
    this.cropRect = null;
    this.selected = -1;
    this.eraseStrokes = [];
    await this.loadCurrentImage();
  }

  // ---------- AI ----------

  async removeBackground(mode: BgMode = this.bgMode) {
    if (!this.imageReady || this.aiBusy) return;
    await this.runAi(async () => {
      const full = document.createElement('canvas');
      this.paint(full, false, 1);
      const mask = await this.ai.segment(full, s => (this.aiStatus = s));
      const w = full.width, h = full.height;

      const subject = document.createElement('canvas');
      subject.width = w; subject.height = h;
      const sctx = subject.getContext('2d')!;
      sctx.drawImage(full, 0, 0);
      sctx.globalCompositeOperation = 'destination-in';
      sctx.drawImage(mask, 0, 0, w, h);

      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      const ctx = out.getContext('2d')!;
      if (mode === 'white' || mode === 'color') {
        ctx.fillStyle = mode === 'white' ? '#fff' : this.bgColor;
        ctx.fillRect(0, 0, w, h);
      } else if (mode === 'blur') {
        const r = (Math.max(w, h) / 1000) * this.bgBlur;
        ctx.filter = `blur(${r}px)`;
        ctx.drawImage(full, -r * 2, -r * 2, w + r * 4, h + r * 4);
        ctx.filter = 'none';
      }
      ctx.drawImage(subject, 0, 0);
      await this.bake(out);
    });
  }

  async magicErase() {
    if (!this.imageReady || this.aiBusy || !this.eraseStrokes.length) return;
    await this.runAi(async () => {
      const full = document.createElement('canvas');
      const m = this.paint(full, false, 1);
      const mask = document.createElement('canvas');
      mask.width = full.width; mask.height = full.height;
      const mctx = mask.getContext('2d')!;
      mctx.fillStyle = '#000';
      mctx.fillRect(0, 0, mask.width, mask.height);
      mctx.setTransform(m);
      this.strokePaths(mctx, this.eraseStrokes, '#fff');
      const out = await this.ai.inpaint(full, mask, s => (this.aiStatus = s));
      await this.bake(out);
    });
  }

  clearErase() {
    this.eraseStrokes = [];
    this.render();
  }

  private async runAi(fn: () => Promise<void>) {
    this.aiBusy = true;
    this.error = '';
    this.aiStatus = 'Starting…';
    try {
      await fn();
    } catch (e) {
      console.error(e);
      this.error = 'AI processing failed: ' + (e instanceof Error ? e.message : String(e));
    } finally {
      this.aiBusy = false;
      this.aiStatus = '';
    }
  }

  // ---------- Zoom ----------

  setZoom(z: number) {
    this.zoom = Math.min(8, Math.max(0.1, z));
    this.fitToStage();
  }

  onWheel(e: WheelEvent) {
    if (!e.ctrlKey || !this.doc) return;
    e.preventDefault();
    this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }

  @HostListener('window:resize')
  fitToStage() {
    const st = this.stage?.nativeElement;
    const c = this.canvas;
    if (!st || !c || !c.width) return;
    const out = this.outputSize;
    const fit = Math.min((st.clientWidth - 24) / out.w, (st.clientHeight - 24) / out.h, 1);
    c.style.width = `${out.w * fit * this.zoom}px`;
    c.style.height = `${out.h * fit * this.zoom}px`;
  }

  // ---------- Export ----------

  async saveImage() {
    if (!this.imageReady) return;
    const c = document.createElement('canvas');
    this.paint(c, false, 1);
    let target = c;
    if (this.format === 'image/jpeg') {
      target = document.createElement('canvas');
      target.width = c.width;
      target.height = c.height;
      const ctx = target.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(c, 0, 0);
    }
    try {
      const blob = await this.toBlob(target, this.format, this.quality / 100);
      const ext = blob.type.split('/')[1].replace('jpeg', 'jpg');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.fileName.trim() || 'image'}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      this.error = 'Export failed.';
    }
  }

  // ---------- Keyboard ----------

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'o') { e.preventDefault(); this.openPicker(); return; }
    if (!this.doc) return;
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
    else if (mod && k === 'y') { e.preventDefault(); this.redo(); }
    else if (mod && k === 's') { e.preventDefault(); this.saveImage(); }
    else if (mod) return;
    else if (k === '+' || k === '=') this.setZoom(this.zoom * 1.25);
    else if (k === '-') this.setZoom(this.zoom / 1.25);
    else if (k === '0') this.setZoom(1);
    else if ((k === 'delete' || k === 'backspace') && this.selected >= 0) { e.preventDefault(); this.deleteSelected(); }
    else if (k === 'enter' && this.tool === 'crop') this.applyCrop();
    else if (k === 'escape') { this.selected = -1; this.cropRect = null; this.tool = this.tab === 'crop' ? 'crop' : 'none'; this.render(); }
  }

  // ---------- Rendering ----------

  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.canvas || !this.imageReady) return;
      const out = this.outputSize;
      this.k = Math.min(1, PREVIEW_MAX_PX / Math.max(out.w, out.h));
      this.matrix = this.paint(this.canvas, true, this.k);
      this.fitToStage();
    });
  }

  /** Draws the edited image into `c` at `k` canvas pixels per output pixel; returns the source→canvas matrix. */
  private paint(c: HTMLCanvasElement, overlay: boolean, k: number): DOMMatrix {
    const s = this.doc!.state;
    const img = this.img!;
    const out = this.outputSize;
    const w = Math.max(1, Math.round(out.w * k)), h = Math.max(1, Math.round(out.h * k));
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.translate(w / 2, h / 2);
    ctx.rotate((s.rotate * Math.PI) / 180);
    ctx.scale(s.flipH * s.scale * (w / out.w), s.flipV * s.scale * (h / out.h));
    ctx.translate(-img.naturalWidth / 2, -img.naturalHeight / 2);
    const m = ctx.getTransform();

    ctx.filter = filterCss(s.adjust, k);
    ctx.drawImage(img, 0, 0);
    ctx.filter = 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    applyPro(ctx, w, h, s.pro);

    for (const kind of ['pixelate', 'blur'] as const) {
      const strokes = s.strokes.filter(st => st.kind === kind);
      if (strokes.length) this.maskedEffect(ctx, c, m, strokes, kind);
    }

    ctx.setTransform(m);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of s.strokes) {
      if (st.kind !== 'draw') continue;
      this.strokePaths(ctx, [st], st.color);
    }

    const unit = s.scale * k;
    for (const it of s.items) {
      if (isLabel(it)) {
        const a = m.transformPoint(new DOMPoint(it.x, it.y));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.drawLabel(ctx, it, a.x, a.y, it.size * unit);
        ctx.setTransform(m);
      } else {
        this.drawShape(ctx, it);
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawFrame(ctx, w, h, s.frame);

    if (overlay) {
      const px = this.pxRatio(c);
      if (this.eraseStrokes.length) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.setTransform(m);
        this.strokePaths(ctx, this.eraseStrokes, '#ff2d55');
        ctx.restore();
      }
      const sel = this.selected >= 0 ? s.items[this.selected] : undefined;
      if (sel && this.tool !== 'crop') {
        const b = this.itemBox(sel, m, unit);
        ctx.strokeStyle = '#5372f0';
        ctx.lineWidth = 2 * px;
        ctx.setLineDash([6 * px, 4 * px]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([]);
      }
      if (this.cropRect) {
        const r = this.normRect(this.cropRect, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.fill('evenodd');
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2 * px;
        ctx.setLineDash([6 * px, 4 * px]);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([]);
        ctx.lineWidth = px;
        ctx.globalAlpha = 0.5;
        for (const f of [1 / 3, 2 / 3]) {
          ctx.beginPath();
          ctx.moveTo(r.x + r.w * f, r.y); ctx.lineTo(r.x + r.w * f, r.y + r.h);
          ctx.moveTo(r.x, r.y + r.h * f); ctx.lineTo(r.x + r.w, r.y + r.h * f);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }
    return m;
  }

  private maskedEffect(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, m: DOMMatrix, strokes: Stroke[], kind: 'pixelate' | 'blur') {
    const w = c.width, h = c.height;
    const fx = document.createElement('canvas');
    fx.width = w; fx.height = h;
    const fctx = fx.getContext('2d')!;
    if (kind === 'pixelate') {
      const block = Math.max(4, Math.round(Math.min(w, h) / 45));
      const sw = Math.max(1, Math.round(w / block)), sh = Math.max(1, Math.round(h / block));
      const small = document.createElement('canvas');
      small.width = sw; small.height = sh;
      small.getContext('2d')!.drawImage(c, 0, 0, sw, sh);
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(small, 0, 0, w, h);
    } else {
      fctx.filter = `blur(${Math.max(3, Math.min(w, h) / 60)}px)`;
      fctx.drawImage(c, 0, 0);
      fctx.filter = 'none';
    }
    const mask = document.createElement('canvas');
    mask.width = w; mask.height = h;
    const mctx = mask.getContext('2d')!;
    mctx.setTransform(m);
    this.strokePaths(mctx, strokes, '#000');
    fctx.globalCompositeOperation = 'destination-in';
    fctx.drawImage(mask, 0, 0);
    ctx.drawImage(fx, 0, 0);
  }

  private strokePaths(ctx: CanvasRenderingContext2D, strokes: Stroke[], color: string) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    for (const st of strokes) {
      ctx.lineWidth = st.size;
      ctx.beginPath();
      st.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (st.points.length === 1) ctx.lineTo(st.points[0].x + 0.01, st.points[0].y);
      ctx.stroke();
    }
  }

  private drawLabel(ctx: CanvasRenderingContext2D, it: LabelItem, x: number, y: number, size: number) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = this.labelFont(it, size);
    if (it.kind === 'text') {
      ctx.lineWidth = size / 12;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.strokeText(it.text, x, y);
      ctx.fillStyle = it.color;
    }
    ctx.fillText(it.text, x, y);
  }

  private drawShape(ctx: CanvasRenderingContext2D, it: ShapeItem) {
    ctx.strokeStyle = it.color;
    ctx.fillStyle = it.color;
    ctx.lineWidth = it.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const { x1, y1, x2, y2 } = it;
    ctx.beginPath();
    if (it.kind === 'rect') {
      ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (it.kind === 'ellipse') {
      ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      if (it.kind === 'arrow') {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(it.width * 3, Math.hypot(x2 - x1, y2 - y1) * 0.15);
        for (const sgn of [-1, 1]) {
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(ang + sgn * 0.45), y2 - head * Math.sin(ang + sgn * 0.45));
        }
      }
    }
    if (it.fill && (it.kind === 'rect' || it.kind === 'ellipse')) ctx.fill();
    else ctx.stroke();
  }

  private labelFont(it: LabelItem, size: number): string {
    return it.kind === 'text'
      ? `600 ${size}px Poppins, sans-serif`
      : `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  }

  /** Bounding box of an item in canvas pixels. */
  private itemBox(it: Item, m: DOMMatrix, unit: number): Rect {
    if (isLabel(it)) {
      const a = m.transformPoint(new DOMPoint(it.x, it.y));
      const size = it.size * unit;
      this.measureCtx.font = this.labelFont(it, size);
      const tw = this.measureCtx.measureText(it.text).width;
      return { x: a.x - tw / 2 - 4, y: a.y - size * 0.6, w: tw + 8, h: size * 1.2 };
    }
    const p = m.transformPoint(new DOMPoint(it.x1, it.y1));
    const q = m.transformPoint(new DOMPoint(it.x2, it.y2));
    const pad = (it.width * unit) / 2 + 4;
    return {
      x: Math.min(p.x, q.x) - pad, y: Math.min(p.y, q.y) - pad,
      w: Math.abs(q.x - p.x) + pad * 2, h: Math.abs(q.y - p.y) + pad * 2,
    };
  }

  private hitItem(p: Pt): number {
    const s = this.doc!.state;
    const unit = s.scale * this.k;
    for (let i = s.items.length - 1; i >= 0; i--) {
      const b = this.itemBox(s.items[i], this.matrix, unit);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return i;
    }
    return -1;
  }

  private makePresetThumbs() {
    const img = this.img;
    if (!img || this.thumbsFor === this.imgSrc) return;
    this.thumbsFor = this.imgSrc;
    const size = 72;
    const sc = size / Math.min(img.naturalWidth, img.naturalHeight);
    const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
    const thumbs: Record<string, string> = {};
    for (const p of PRESETS) {
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.filter = filterCss({ ...DEFAULT_ADJUST, ...p.adjust }, size / 1000);
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      ctx.filter = 'none';
      applyPro(ctx, size, size, { ...DEFAULT_PRO, ...p.pro });
      thumbs[p.id] = c.toDataURL('image/jpeg', 0.8);
    }
    this.presetThumbs = thumbs;
  }

  // ---------- Helpers ----------

  formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(2)} MB`;
  }

  private baseSize(): { w: number; h: number } {
    if (!this.img || !this.doc) return { w: 0, h: 0 };
    const swap = this.doc.state.rotate % 180 !== 0;
    const { naturalWidth: w, naturalHeight: h } = this.img;
    return swap ? { w: h, h: w } : { w, h };
  }

  private pxRatio(c = this.canvas): number {
    const w = c?.getBoundingClientRect().width;
    return c && w ? c.width / w : 1;
  }

  /** Source-image pixels per on-screen CSS pixel. */
  private srcPerCss(): number { return this.pxRatio() / ((this.doc?.state.scale ?? 1) * this.k); }

  private toCanvas(e: PointerEvent): Pt {
    const c = this.canvas!;
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) * c.width) / r.width;
    const y = ((e.clientY - r.top) * c.height) / r.height;
    return { x: Math.min(c.width, Math.max(0, x)), y: Math.min(c.height, Math.max(0, y)) };
  }

  private toSource(p: Pt): Pt {
    const q = this.matrix.inverse().transformPoint(new DOMPoint(p.x, p.y));
    return { x: q.x, y: q.y };
  }

  private normRect(r: Rect, f: number): Rect {
    return {
      x: Math.round(Math.min(r.x, r.x + r.w) * f), y: Math.round(Math.min(r.y, r.y + r.h) * f),
      w: Math.round(Math.abs(r.w) * f), h: Math.round(Math.abs(r.h) * f),
    };
  }

  private toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
    return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('toBlob failed'))), type, quality));
  }

  private freshState(src: string): EditState {
    return {
      src, adjust: { ...DEFAULT_ADJUST }, pro: { ...DEFAULT_PRO }, preset: 'original',
      rotate: 0, flipH: 1, flipV: 1, scale: 1, strokes: [], items: [], frame: { style: 'none', color: '#ffffff' },
    };
  }
}
