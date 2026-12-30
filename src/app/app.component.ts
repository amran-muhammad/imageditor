import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, inject, signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CdkFixedSizeVirtualScroll, CdkVirtualForOf, CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { FormsModule } from '@angular/forms';
import {
  Adjust, DEFAULT_ADJUST, DEFAULT_PRO, Frame, FrameStyle, PRESETS, PRO_SLIDERS, Preset, Pro,
  applyPro, autoEnhance, drawFrame, filterCss,
} from './image-ops';
import { AiService } from './ai/ai.service';
import { IconComponent } from './ui/icon.component';
import { CloudMenuComponent } from './cloud/cloud-menu.component';
import { CursorReadoutComponent } from './ui/cursor-readout.component';
import { DOCK_MAX, DOCK_MIN, DockSide, Layout, PANEL_META, PanelId, PanelState, loadLayout, saveLayout } from './ui/layout';
import {
  AssetTab, Blend, BgMode, EditState, Format, ImageDoc, KIND_NAME, INTERACTIVE_MAX_PX,
  LAYER_ROW_PX, Layer, LayerBase, LabelLayer, MAX_HISTORY, MAX_OUTPUT_PX, MenuItem, Mode,
  MODE_TOOL, Pt, Rect, ShapeKind, ShapeLayer, Stroke, StrokeLayer, PREVIEW_MAX_PX, THUMB_PX,
  Toast, Tool, VIRTUAL_LAYERS_AT, isLabel, isStroke,
} from './models/editor.models';

// Re-export public surface kept for backward compatibility
export type { Mode, MenuItem };
export { LAYER_ROW_PX };

/** 1×1 transparent GIF shown while a thumbnail is being generated. */
const BLANK_PX = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

/**
 * Conservative cross-browser canvas limits (Chromium/Firefox allow 32767 px per side and about
 * 268 MP; Safari is stricter). Export, crop and AI render at full size, so images must fit.
 */
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 100_000_000;
export const exceedsCanvasLimit = (w: number, h: number) => Math.max(w, h) > MAX_CANVAS_SIDE || w * h > MAX_CANVAS_AREA;

/** A canvas drag. Fixed at pointer-down so later tool changes can't redirect it to another layer. */
interface Gesture {
  tool: Tool;
  /** Layer being drawn or moved; 0 until a shape has actually been started. */
  layerId: number;
  start: Pt;
  shape?: { kind: ShapeKind; color: string; width: number; fill: boolean };
}

/**
 * Zoneless + OnPush. Template events refresh the view automatically; state changed after an
 * `await`, a timer or a browser callback must call `markDirty()` (or live in a signal).
 */
@Component({
  selector: 'app-root',
  imports: [FormsModule, NgTemplateOutlet, IconComponent, CloudMenuComponent, CursorReadoutComponent, CdkVirtualScrollViewport, CdkFixedSizeVirtualScroll, CdkVirtualForOf],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent implements OnDestroy {
  title = 'imageditor';
  private ai = inject(AiService);
  private cdr = inject(ChangeDetectorRef);
  readonly layerRowPx = LAYER_ROW_PX;
  readonly virtualLayersAt = VIRTUAL_LAYERS_AT;

  // ---------- Static UI data ----------

  /** `short` is the label under the icon in the phone tool bar. */
  readonly rail: ({ mode: Mode; icon: string; name: string; short: string; key: string } | null)[] = [
    { mode: 'select', icon: 'cursor', name: 'Select & move', short: 'Select', key: 'V' },
    { mode: 'hand', icon: 'hand', name: 'Hand (pan)', short: 'Pan', key: 'H' },
    { mode: 'crop', icon: 'crop', name: 'Crop, rotate & resize', short: 'Crop', key: 'C' },
    null,
    { mode: 'brush', icon: 'brush', name: 'Brush', short: 'Brush', key: 'B' },
    { mode: 'shape', icon: 'shapes', name: 'Shapes', short: 'Shapes', key: 'U' },
    { mode: 'mosaic', icon: 'grid', name: 'Mosaic / blur brush', short: 'Mosaic', key: 'M' },
    { mode: 'text', icon: 'type', name: 'Text', short: 'Text', key: 'T' },
    { mode: 'sticker', icon: 'smile', name: 'Stickers', short: 'Stickers', key: 'S' },
    null,
    { mode: 'adjust', icon: 'sliders', name: 'Adjust', short: 'Adjust', key: 'A' },
    { mode: 'filters', icon: 'filters', name: 'Filters', short: 'Filters', key: 'F' },
    { mode: 'frames', icon: 'frame', name: 'Frames', short: 'Frames', key: 'G' },
    null,
    { mode: 'ai', icon: 'sparkles', name: 'AI tools', short: 'AI', key: 'I' },
    { mode: 'erase', icon: 'eraser', name: 'AI magic eraser', short: 'Eraser', key: 'E' },
  ];
  readonly modeHints: Record<Mode, string> = {
    select: 'Click a layer to select it, drag to move. Right-click for more options.',
    hand: 'Drag to pan the canvas. Hold Space with any tool to pan.',
    crop: 'Drag on the image to select an area, then press Enter to crop.',
    brush: 'Draw freehand. Use [ and ] to change the brush size.',
    shape: 'Drag on the image to draw a shape.',
    mosaic: 'Paint over faces, number plates or private information.',
    text: 'Click on the image to place text.',
    sticker: 'Click on the image to place a sticker, or drag one from Assets.',
    erase: 'Paint over what you want removed, then click Erase.',
    adjust: 'Fine-tune light and colour.',
    filters: 'Pick a one-tap look.',
    ai: 'AI runs on your device. Photos are never uploaded.',
    frames: 'Add a border or frame.',
  };
  readonly filters: { id: keyof Adjust; name: string; max: number; unit: string }[] = [
    { id: 'brightness', name: 'Brightness', max: 200, unit: '%' },
    { id: 'contrast', name: 'Contrast', max: 200, unit: '%' },
    { id: 'saturation', name: 'Saturation', max: 200, unit: '%' },
    { id: 'hue', name: 'Hue', max: 360, unit: '°' },
    { id: 'sepia', name: 'Sepia', max: 100, unit: '%' },
    { id: 'grayscale', name: 'Grayscale', max: 100, unit: '%' },
    { id: 'inversion', name: 'Invert', max: 100, unit: '%' },
    { id: 'blur', name: 'Blur', max: 20, unit: 'px' },
    { id: 'opacity', name: 'Opacity', max: 100, unit: '%' },
  ];
  readonly proSliders = PRO_SLIDERS;
  readonly presets = PRESETS;
  readonly stickers = ['😀', '😂', '😍', '😎', '🥳', '😢', '😡', '👍', '👏', '🙏', '❤️', '🔥', '⭐', '✨', '🎉', '🎂', '🌸', '🌈', '☀️', '🌙', '⚡', '💯', '✅', '❌', '➡️', '📍', '💬', '👑', '🐱', '🐶'];
  readonly shapes: { id: ShapeKind; name: string }[] = [
    { id: 'rect', name: 'Rectangle' }, { id: 'ellipse', name: 'Ellipse' }, { id: 'arrow', name: 'Arrow' }, { id: 'line', name: 'Line' },
  ];
  readonly aspects: { name: string; value: number }[] = [
    { name: 'Free', value: 0 }, { name: '1:1', value: 1 }, { name: '4:3', value: 4 / 3 },
    { name: '3:4', value: 3 / 4 }, { name: '16:9', value: 16 / 9 }, { name: '9:16', value: 9 / 16 },
  ];
  readonly frameStyles: { id: FrameStyle; name: string }[] = [
    { id: 'none', name: 'None' }, { id: 'white', name: 'White' }, { id: 'black', name: 'Black' }, { id: 'color', name: 'Colour' },
    { id: 'rounded', name: 'Rounded' }, { id: 'polaroid', name: 'Polaroid' }, { id: 'film', name: 'Film' },
  ];
  readonly blends: { id: Blend; name: string }[] = [
    { id: 'source-over', name: 'Normal' }, { id: 'multiply', name: 'Multiply' }, { id: 'screen', name: 'Screen' },
    { id: 'overlay', name: 'Overlay' }, { id: 'soft-light', name: 'Soft light' }, { id: 'darken', name: 'Darken' },
    { id: 'lighten', name: 'Lighten' }, { id: 'difference', name: 'Difference' },
  ];
  readonly assetTabs: { id: AssetTab; name: string }[] = [
    { id: 'images', name: 'Images' }, { id: 'stickers', name: 'Stickers' }, { id: 'shapes', name: 'Shapes' },
    { id: 'frames', name: 'Frames' }, { id: 'filters', name: 'Filters' },
  ];
  readonly menubar = [
    { id: 'file', label: 'File' }, { id: 'edit', label: 'Edit' }, { id: 'image', label: 'Image' },
    { id: 'layer', label: 'Layer' }, { id: 'view', label: 'View' }, { id: 'window', label: 'Window' }, { id: 'help', label: 'Help' },
  ];
  readonly shortcutGroups: { title: string; keys: [string, string][] }[] = [
    { title: 'File', keys: [['Ctrl O', 'Open image'], ['Ctrl S', 'Quick save'], ['Ctrl E', 'Export…'], ['Ctrl Shift C', 'Copy image'], ['Ctrl V', 'Paste image']] },
    { title: 'Edit', keys: [['Ctrl Z', 'Undo'], ['Ctrl Shift Z / Ctrl Y', 'Redo'], ['Ctrl D', 'Duplicate layer'], ['Delete', 'Delete layer'], ['Arrows', 'Nudge (Shift ×10)'], ['Esc', 'Deselect / cancel']] },
    { title: 'Layers', keys: [['Ctrl ]', 'Bring forward'], ['Ctrl [', 'Send backward'], ['Ctrl Shift ]', 'Bring to front'], ['Ctrl Shift [', 'Send to back']] },
    { title: 'Tools', keys: [['V', 'Select'], ['H / Space', 'Hand'], ['C', 'Crop'], ['B', 'Brush'], ['U', 'Shapes'], ['M', 'Mosaic'], ['T', 'Text'], ['S', 'Stickers'], ['A', 'Adjust'], ['F', 'Filters'], ['G', 'Frames'], ['I', 'AI tools'], ['E', 'AI eraser'], ['[ / ]', 'Brush size'], ['Enter', 'Apply crop']] },
    { title: 'View', keys: [['+ / −', 'Zoom'], ['0', 'Fit to screen'], ['Ctrl 1', 'Actual size'], ['Ctrl scroll', 'Zoom'], ['Tab', 'Hide / show panels'], ['?', 'This list']] },
  ];
  readonly panelMeta = PANEL_META;
  readonly panelIds = Object.keys(PANEL_META) as PanelId[];

  // ---------- Document state ----------

  docs: ImageDoc[] = [];
  current = -1;
  loading = false;
  /** Increments per image load; only the latest load may clear `loading`. */
  private loadSeq = 0;
  dragOver = false;
  urlInput = '';

  mode: Mode = 'select';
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
  selectedId = 0;
  resizeWidth = 0;
  readonly zoom = signal(1);
  readonly fit = signal(1);
  readonly zoomPct = computed(() => Math.round(this.fit() * this.zoom() * 100));
  format: Format = 'image/png';
  quality = 92;
  fileName = 'edited-image';
  presetThumbs: Record<string, string> = {};
  /** Small preview images keyed by full-size blob URL, so tabs and lists never decode full-size photos. */
  thumbs: Record<string, string> = {};
  /** Updated on every pointer move; only the status-bar view reads it, so nothing else re-renders. */
  readonly cursor = signal<Pt | null>(null);

  aiBusy = false;
  /** A flattening step (crop, AI result) is encoding/loading; edits must wait for it. */
  baking = false;
  readonly aiStatus = signal('');
  bgMode: BgMode = 'transparent';
  bgColor = '#4a90e2';
  bgBlur = 12;
  eraseStrokes: Stroke[] = [];
  eraseSize = 40;

  // ---------- Shell state ----------

  layout: Layout = loadLayout();
  panelsHidden = false;
  compact = false;
  phone = false;
  sheet: PanelId | null = null;
  assetTab: AssetTab = 'stickers';
  menuOpen: string | null = null;
  menuItems: MenuItem[] = [];
  ctxMenu: { x: number; y: number; items: MenuItem[] } | null = null;
  dialog: 'export' | 'url' | 'shortcuts' | null = null;
  readonly toasts = signal<Toast[]>([]);
  panelDrag: PanelId | null = null;
  dropHint: { side: DockSide; before: PanelId | null } | null = null;
  layerDrag = 0;
  layerDropBefore = -1;
  editingLayer = 0;
  spaceHeld = false;

  private img?: HTMLImageElement;
  /** Source downscaled to preview resolution; drawing it is far cheaper than the full-size photo. */
  private previewSrc?: ImageBitmap;
  private imgSrc = '';
  private thumbsFor = '';
  private canvas?: HTMLCanvasElement;
  private stageEl?: HTMLDivElement;
  private stageObserver?: ResizeObserver;
  private fitRaf = 0;
  private hoverRaf = 0;
  private hoverEvent?: PointerEvent;
  private matrix = new DOMMatrix();
  private k = 1;
  private raf = 0;
  /** Image + filters + pro adjustments, re-used while only layers or overlays change. */
  private baseCache = { key: '', canvas: document.createElement('canvas') };
  private scratch = [document.createElement('canvas'), document.createElement('canvas'), document.createElement('canvas')];
  private boxCache = new WeakMap<Layer, { key: string; box: Rect }>();
  private pointerDown = false;
  private gesture: Gesture | null = null;
  private panning: { x: number; y: number; sl: number; st: number } | null = null;
  private cropStart: Pt | null = null;
  private dragFrom: Pt | null = null;
  private dragMoved = false;
  private sliderActive = false;
  private lastNudge = 0;
  private nextId = 1;
  private toastId = 1;
  private resizing: { kind: 'dock'; side: DockSide; x: number; w: number } | { kind: 'split'; a: PanelState; b: PanelState; y: number; ha: number; hb: number } | null = null;
  private measureCtx = document.createElement('canvas').getContext('2d')!;
  private mqCompact = matchMedia('(max-width: 900px)');
  private mqPhone = matchMedia('(max-width: 600px)');
  private onMedia = () => {
    this.compact = this.mqCompact.matches;
    this.phone = this.mqPhone.matches;
    if (!this.compact) this.sheet = null;
    this.markDirty();
  };
  private onCanvasMove = (e: PointerEvent) => this.onPointerMove(e);
  /** Touch pointers currently on the stage, by pointer id (client coordinates). */
  private touches = new Map<number, Pt>();
  /** Two-finger pinch in progress: start distance and zoom, and the image point (0–1) under the fingers. */
  private pinch: { dist: number; zoom: number; fx: number; fy: number } | null = null;
  /** One-finger drag on the empty stage around the photo: pans the view. */
  private touchPan: { x: number; y: number; sl: number; st: number } | null = null;
  /** What the first finger changed, so it can be taken back if it turns out to start a pinch. */
  private touchStart: { doc: ImageDoc; past: number; at: number; selected: number; erase: number; crop: Rect | null } | null = null;
  private stageListeners: [string, (e: PointerEvent) => void][] = [
    ['pointerdown', e => this.onStageTouchDown(e)],
    ['pointermove', e => this.onStageTouchMove(e)],
    ['pointerup', e => this.onStageTouchEnd(e)],
    ['pointercancel', e => this.onStageTouchEnd(e)],
  ];

  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;
  @ViewChild('stage') set stageRef(el: ElementRef<HTMLDivElement> | undefined) {
    this.stageObserver?.disconnect();
    // Attached directly, like the canvas pointermove, so finger movement doesn't run change detection.
    this.stageListeners.forEach(([t, fn]) => this.stageEl?.removeEventListener(t, fn as EventListener));
    this.stageEl = el?.nativeElement;
    this.stageListeners.forEach(([t, fn]) => this.stageEl?.addEventListener(t, fn as EventListener));
    if (this.stageEl) {
      this.stageObserver = new ResizeObserver(() => {
        if (this.fitRaf) return;
        this.fitRaf = requestAnimationFrame(() => { this.fitRaf = 0; this.fitToStage(); });
      });
      this.stageObserver.observe(this.stageEl);
    }
  }
  @ViewChild('canvas') set canvasEl(el: ElementRef<HTMLCanvasElement> | undefined) {
    // pointermove is attached directly (not via a template binding) so moving the mouse never
    // triggers change detection; only the `cursor` signal's view updates.
    this.canvas?.removeEventListener('pointermove', this.onCanvasMove);
    this.canvas = el?.nativeElement;
    this.canvas?.addEventListener('pointermove', this.onCanvasMove);
    this.render();
  }

  constructor() {
    this.onMedia();
    this.mqCompact.addEventListener('change', this.onMedia);
    this.mqPhone.addEventListener('change', this.onMedia);
  }

  ngOnDestroy() {
    this.stageObserver?.disconnect();
    this.stageListeners.forEach(([t, fn]) => this.stageEl?.removeEventListener(t, fn as EventListener));
    this.canvas?.removeEventListener('pointermove', this.onCanvasMove);
    this.mqCompact.removeEventListener('change', this.onMedia);
    this.mqPhone.removeEventListener('change', this.onMedia);
    cancelAnimationFrame(this.raf);
    this.previewSrc?.close();
  }

  private markDirty() { this.cdr.markForCheck(); }

  /**
   * True while an AI task or a bake is in flight. Every state-changing entry point checks it, so the
   * async result is never applied on top of (and silently discarding) edits made in the meantime, and
   * never lands in a different document than the one it started on.
   */
  get busy(): boolean { return this.aiBusy || this.baking; }

  get tool(): Tool { return this.spaceHeld ? 'hand' : MODE_TOOL[this.mode]; }
  get doc(): ImageDoc | undefined { return this.docs[this.current]; }
  get canUndo(): boolean { return !!this.doc?.past.length; }
  get canRedo(): boolean { return !!this.doc?.future.length; }
  get imageReady(): boolean { return !!this.doc && !!this.img && this.imgSrc === this.doc.state.src; }
  get layer(): Layer | undefined { return this.doc?.state.layers.find(l => l.id === this.selectedId); }
  get layersTopDown(): Layer[] {
    const layers = this.doc?.state.layers;
    if (!layers) return [];
    // Every layer edit goes through snapshot(), which bumps `rev`; memoising on it keeps the
    // reversed list (and the virtual-scroll diff) stable between change-detection passes.
    if (this.topDownCache.src !== layers || this.topDownCache.rev !== this.rev) {
      this.topDownCache = { src: layers, rev: this.rev, list: [...layers].reverse() };
    }
    return this.topDownCache.list;
  }
  private rev = 0;
  private topDownCache: { src: Layer[] | null; rev: number; list: Layer[] } = { src: null, rev: -1, list: [] };
  get modeName(): string { return this.rail.find(r => r?.mode === this.mode)?.name ?? ''; }
  get modeIcon(): string { return this.rail.find(r => r?.mode === this.mode)?.icon ?? 'cursor'; }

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

  get history(): { label: string; state: 'past' | 'current' | 'future' }[] {
    const d = this.doc;
    if (!d) return [];
    return [
      ...d.past.map(s => ({ label: s.label, state: 'past' as const })),
      { label: d.state.label, state: 'current' as const },
      ...[...d.future].reverse().map(s => ({ label: s.label, state: 'future' as const })),
    ];
  }

  // ---------- Input ----------

  openPicker() { this.fileInput?.nativeElement.click(); }

  onFileInput(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files) this.addFiles(Array.from(input.files));
    input.value = '';
  }

  onStageDragOver(e: DragEvent) {
    const types = e.dataTransfer?.types ?? [];
    if (types.includes('Files') || types.includes('application/x-ie-asset')) {
      e.preventDefault();
      this.dragOver = types.includes('Files');
    }
  }

  onStageDrop(e: DragEvent) {
    e.preventDefault();
    this.dragOver = false;
    const asset = e.dataTransfer?.getData('application/x-ie-asset');
    if (asset) {
      this.dropAsset(JSON.parse(asset), e);
      return;
    }
    if (e.dataTransfer?.files.length) this.addFiles(Array.from(e.dataTransfer.files));
  }

  /** True when any open image has edits. Edits only live in memory, so leaving the page loses them. */
  get hasUnsavedEdits(): boolean { return this.docs.some(d => d.past.length > 0); }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(e: BeforeUnloadEvent) {
    if (!this.hasUnsavedEdits) return;
    e.preventDefault();
    e.returnValue = ''; // still required by some browsers to show the prompt
  }

  /**
   * A file dropped outside the canvas would otherwise make the browser open it and navigate away,
   * losing every edit. Accept it as a new image instead.
   */
  @HostListener('window:dragover', ['$event'])
  onWindowDragOver(e: DragEvent) {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  }

  @HostListener('window:drop', ['$event'])
  onWindowDrop(e: DragEvent) {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return; // the stage handled it
    e.preventDefault();
    this.dragOver = false;
    if (e.dataTransfer.files.length) this.addFiles(Array.from(e.dataTransfer.files));
  }

  @HostListener('window:paste', ['$event'])
  onPaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.some(f => f.type.startsWith('image/'))) {
      e.preventDefault();
      this.addFiles(files);
    }
  }

  async pasteFromClipboard() {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find(t => t.startsWith('image/'));
        if (type) {
          const blob = await it.getType(type);
          this.addFiles([new File([blob], 'pasted-image.' + type.split('/')[1], { type })]);
          return;
        }
      }
      this.toast('No image on the clipboard.', 'error');
    } catch {
      this.toast('Clipboard access was blocked. Press Ctrl+V instead.', 'error');
    }
  }

  async loadFromUrl() {
    const url = this.urlInput.trim();
    if (!url) return;
    this.loading = true;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) throw new Error();
      const name = url.split('/').pop()?.split('?')[0] || 'image';
      this.urlInput = '';
      this.dialog = null;
      this.addFiles([new File([blob], name, { type: blob.type })]);
    } catch {
      this.loading = false;
      this.markDirty();
      this.toast('Could not load that URL. The site may block cross-origin access, or it is not an image.', 'error');
    }
  }

  addFiles(files: File[]) {
    const images = files.filter(f => f.type.startsWith('image/'));
    if (!images.length) {
      this.toast('Please choose an image file.', 'error');
      return;
    }
    for (const f of images) {
      const src = URL.createObjectURL(f);
      this.docs.push({
        id: this.nextId++, name: f.name, size: f.size, originalSrc: src,
        state: this.freshState(src, 'Open'), past: [], future: [],
      });
      this.makeThumb(src, f);
    }
    this.selectDoc(this.docs.length - 1);
    this.markDirty();
  }

  /** Builds a small JPEG preview off the main thread; tabs, assets and layer rows use it instead of the full photo. */
  private async makeThumb(src: string, source: Blob | HTMLImageElement) {
    if (this.thumbs[src]) return;
    try {
      const bmp = await createImageBitmap(source, { resizeWidth: THUMB_PX, resizeQuality: 'medium' });
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const blob = await this.toBlob(c, 'image/jpeg', 0.8);
      // The source may have been closed (and released) while this ran: don't store an orphan URL.
      if (!this.isSrcLive(src) || this.thumbs[src]) return;
      this.thumbs = { ...this.thumbs, [src]: URL.createObjectURL(blob) };
      this.markDirty();
    } catch {
      /* the thumbnail falls back to an empty tile */
    }
  }

  /** The small preview for `src`, or a transparent pixel until it is ready (never the full photo). */
  thumb(src: string): string { return this.thumbs[src] ?? BLANK_PX; }

  /** trackBy for the virtual layer list. */
  trackLayer = (_: number, l: Layer) => l.id;

  /** Every image source still referenced by an open document or one of its history steps. */
  private liveSrcs(): Set<string> {
    const live = new Set<string>();
    for (const d of this.docs) {
      live.add(d.originalSrc);
      live.add(d.state.src);
      d.past.forEach(s => live.add(s.src));
      d.future.forEach(s => live.add(s.src));
    }
    return live;
  }

  private isSrcLive(src: string): boolean { return this.liveSrcs().has(src); }

  /** Revokes blob URLs (and their thumbnails) that no remaining document or history step refers to. */
  private releaseSrcs(candidates: Iterable<string>) {
    const live = this.liveSrcs();
    let thumbs = this.thumbs;
    for (const src of new Set(candidates)) {
      if (live.has(src) || !src.startsWith('blob:')) continue;
      URL.revokeObjectURL(src);
      if (thumbs[src]) {
        URL.revokeObjectURL(thumbs[src]);
        thumbs = { ...thumbs };
        delete thumbs[src];
      }
    }
    this.thumbs = thumbs;
  }

  selectDoc(i: number) {
    if (this.busy) return;
    this.current = i;
    this.cropRect = null;
    this.selectedId = 0;
    this.eraseStrokes = [];
    this.zoom.set(1);
    this.fileName = (this.doc?.name.replace(/\.[^.]+$/, '') || 'image') + '-edited';
    this.loadCurrentImage();
  }

  closeDoc(i: number, e?: Event) {
    e?.stopPropagation();
    if (this.busy) return;
    const [removed] = this.docs.splice(i, 1);
    this.releaseSrcs([removed.originalSrc, removed.state.src, ...removed.past.map(s => s.src), ...removed.future.map(s => s.src)]);
    if (!this.docs.length) {
      this.current = -1;
      this.img = undefined;
      this.previewSrc?.close();
      this.previewSrc = undefined;
      this.imgSrc = '';
      this.baseCache.key = '';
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
    this.markDirty();
    const seq = ++this.loadSeq;
    const src = doc.state.src;
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    let unreadable = false;
    // decode() decodes off the main thread, so the first paint doesn't stall on a large JPEG.
    return img.decode().then(async (): Promise<void> => {
      if (!this.canReadPixels(img)) { unreadable = true; return; }
      if (this.doc !== doc || doc.state.src !== src) return;
      // Export, crop and AI render at full size; beyond the browser's canvas limits they fail.
      // Scale a freshly opened oversized photo down once, before any editing happens.
      if (exceedsCanvasLimit(img.naturalWidth, img.naturalHeight) && !doc.past.length && src === doc.originalSrc) {
        if (await this.downscaleOriginal(doc, img)) return this.loadCurrentImage();
      }
      const preview = await this.makePreviewSource(img);
      if (this.doc !== doc || doc.state.src !== src) { preview?.close(); return; }
      this.previewSrc?.close();
      this.previewSrc = preview;
      this.img = img;
      this.imgSrc = src;
      this.baseCache.key = '';
      this.resizeWidth = this.outputSize.w;
      this.makeThumb(src, img);
      this.render();
      this.schedulePresetThumbs();
    }, () => {
      unreadable = true;
    }).finally(() => {
      if (seq === this.loadSeq) this.loading = false;
      this.markDirty();
      if (unreadable) this.onUnreadableImage(doc, src);
    });
  }

  /**
   * True when `img` decoded to real pixels that a canvas can read back. A 0×0 result (some SVGs) or
   * a canvas the browser marks as tainted would make every render, export and AI call fail later.
   */
  private canReadPixels(img: HTMLImageElement): boolean {
    if (!img.naturalWidth || !img.naturalHeight) return false;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, 1, 1);
      ctx.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * A file that was just opened but can't be shown is closed again instead of leaving a tab that
   * renders nothing. A document with history keeps its tab, since its earlier steps are still usable.
   */
  private onUnreadableImage(doc: ImageDoc, src: string) {
    const i = this.docs.indexOf(doc);
    const fresh = i >= 0 && !doc.past.length && src === doc.originalSrc;
    if (!fresh) {
      this.toast('Failed to load image.', 'error');
      return;
    }
    const heic = /\.(heic|heif)$/i.test(doc.name);
    this.toast(
      heic
        ? `"${doc.name}" is a HEIC photo, which this browser can't open. Convert it to JPEG or PNG first.`
        : `"${doc.name}" couldn't be opened. The file may be damaged or in a format this browser doesn't support.`,
      'error',
    );
    // Only re-select (and so reload) when the broken document was the one on screen.
    if (this.doc === doc) this.closeDoc(i);
    else this.removeDocQuietly(i);
  }

  /** Drops a background document without changing the current selection. */
  private removeDocQuietly(i: number) {
    const [removed] = this.docs.splice(i, 1);
    if (i < this.current) this.current--;
    this.releaseSrcs([removed.originalSrc, removed.state.src]);
    this.markDirty();
  }

  /** Replaces `doc`'s original with a copy that fits the canvas limits. Returns false if that failed. */
  private async downscaleOriginal(doc: ImageDoc, img: HTMLImageElement): Promise<boolean> {
    const { naturalWidth: w, naturalHeight: h } = img;
    const f = Math.min(MAX_CANVAS_SIDE / Math.max(w, h), Math.sqrt(MAX_CANVAS_AREA / (w * h)));
    const nw = Math.max(1, Math.floor(w * f)), nh = Math.max(1, Math.floor(h * f));
    try {
      const bmp = await createImageBitmap(img, { resizeWidth: nw, resizeHeight: nh, resizeQuality: 'high' });
      const c = document.createElement('canvas');
      c.width = nw;
      c.height = nh;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const blob = await this.toBlob(c, /\.jpe?g$/i.test(doc.name) ? 'image/jpeg' : 'image/png', 0.95);
      this.freeCanvas(c);
      const old = doc.originalSrc;
      const src = URL.createObjectURL(blob);
      doc.originalSrc = src;
      doc.state.src = src;
      doc.size = blob.size;
      this.releaseSrcs([old]);
      this.toast(`This ${w}×${h} image is larger than the browser can edit, so it was scaled to ${nw}×${nh}.`, 'info');
      return true;
    } catch {
      this.toast('This image is too large for the browser to edit. Exporting it may fail.', 'error');
      return false;
    }
  }

  /** A copy of the photo no larger than the preview needs; undefined when the photo is already small. */
  private async makePreviewSource(img: HTMLImageElement): Promise<ImageBitmap | undefined> {
    const { naturalWidth: w, naturalHeight: h } = img;
    const f = PREVIEW_MAX_PX / Math.max(w, h);
    if (f >= 0.9) return undefined;
    try {
      return await createImageBitmap(img, { resizeWidth: Math.round(w * f), resizeHeight: Math.round(h * f), resizeQuality: 'high' });
    } catch {
      return undefined;
    }
  }

  // ---------- Modes ----------

  setMode(m: Mode) {
    this.mode = m;
    this.cropRect = null;
    if (m !== 'select' && m !== 'hand' && !this.isEditMode(m)) this.selectedId = 0;
    if (this.compact && m !== 'select' && m !== 'hand') this.sheet = 'properties';
    this.render();
  }

  private isEditMode(m: Mode): boolean { return m === 'adjust' || m === 'filters' || m === 'frames' || m === 'ai'; }

  // ---------- Adjustments ----------

  applyPreset(p: Preset) {
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST, ...p.adjust };
      s.pro = { ...DEFAULT_PRO, ...p.pro };
      s.preset = p.id;
    }, `Filter: ${p.name}`);
  }

  setValue(group: 'adjust' | 'pro', key: string, label: string, e: Event) {
    const d = this.doc;
    if (!d || !this.beginSlide(label)) return;
    (d.state[group] as unknown as Record<string, number>)[key] = +(e.target as HTMLInputElement).value;
    this.render();
  }

  /** Starts (or continues) a slider gesture. Returns false when edits are locked. */
  private beginSlide(label: string): boolean {
    if (this.busy) return false;
    if (this.sliderActive) return true;
    this.snapshot(label);
    this.sliderActive = true;
    return true;
  }

  /** Slider released: re-render once at full preview resolution. */
  endSlide() {
    if (!this.sliderActive) return;
    this.sliderActive = false;
    this.render();
  }

  resetAdjust() {
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST };
      s.pro = { ...DEFAULT_PRO };
      s.preset = 'original';
    }, 'Reset adjustments');
  }

  autoEnhance() {
    if (!this.img) return;
    const r = autoEnhance(this.img, this.img.naturalWidth, this.img.naturalHeight);
    this.edit(s => {
      s.adjust = { ...DEFAULT_ADJUST, ...r.adjust };
      s.pro = { ...DEFAULT_PRO, ...r.pro };
    }, 'Auto enhance');
  }

  setFrame(style: FrameStyle) { this.edit(s => (s.frame = { ...s.frame, style }), `Frame: ${style}`); }

  setFrameColor(color: string) { this.edit(s => (s.frame = { style: 'color', color }), 'Frame colour'); }

  rotate(dir: 1 | -1) { this.edit(s => (s.rotate = (s.rotate + 90 * dir + 360) % 360), dir > 0 ? 'Rotate right' : 'Rotate left'); }

  flip(axis: 'h' | 'v') {
    this.edit(s => {
      if (axis === 'h') s.flipH *= -1;
      else s.flipV *= -1;
    }, axis === 'h' ? 'Flip horizontal' : 'Flip vertical');
  }

  applyResize() {
    const b = this.baseSize();
    const w = Math.round(this.resizeWidth);
    if (!b.w || w < 1) return;
    if (w > MAX_OUTPUT_PX || this.resizeHeight > MAX_OUTPUT_PX) {
      this.toast(`Maximum size is ${MAX_OUTPUT_PX}px per side.`, 'error');
      return;
    }
    this.edit(s => (s.scale = w / b.w), `Resize to ${w}×${this.resizeHeight}`);
  }

  async resetAll() {
    const d = this.doc;
    if (!d || this.busy) return;
    this.snapshot('Reset all');
    d.state = this.freshState(d.originalSrc, 'Reset all');
    this.cropRect = null;
    this.selectedId = 0;
    this.eraseStrokes = [];
    await this.loadCurrentImage();
  }

  private edit(fn: (s: EditState) => void, label: string) {
    const d = this.doc;
    if (!d || this.busy) return;
    const geometry = (s: EditState) => `${s.rotate}|${s.flipH}|${s.flipV}|${s.scale}`;
    const before = geometry(d.state);
    this.snapshot(label);
    fn(d.state);
    // A crop selection is stored in canvas pixels; after rotate/flip/resize it would frame
    // different content (or fall outside the image), so drop it.
    if (geometry(d.state) !== before) this.cropRect = null;
    this.resizeWidth = this.outputSize.w;
    this.render();
  }

  // ---------- History ----------

  /** Pushes `d`'s current state onto its undo stack. `d` defaults to the current document. */
  private snapshot(label: string, d = this.doc) {
    if (!d) return;
    this.rev++;
    d.past.push(structuredClone(d.state));
    const dropped = d.past.length > MAX_HISTORY ? [d.past.shift()!] : [];
    dropped.push(...d.future);
    d.future = [];
    d.state.label = label;
    // Baked images (crop, AI) that fell out of history can be freed.
    if (dropped.length) this.releaseSrcs(dropped.map(s => s.src));
  }

  undo() {
    const d = this.doc;
    if (!d?.past.length || this.busy) return;
    d.future.push(d.state);
    d.state = d.past.pop()!;
    this.afterHistory();
  }

  redo() {
    const d = this.doc;
    if (!d?.future.length || this.busy) return;
    d.past.push(d.state);
    d.state = d.future.pop()!;
    this.afterHistory();
  }

  jumpTo(i: number) {
    const d = this.doc;
    if (!d || this.busy) return;
    const all = [...d.past, d.state, ...[...d.future].reverse()];
    if (i < 0 || i >= all.length || all[i] === d.state) return;
    d.past = all.slice(0, i);
    d.state = all[i];
    d.future = all.slice(i + 1).reverse();
    this.afterHistory();
  }

  private afterHistory() {
    // Any gesture in progress belonged to the state we just left: end it, so further slider
    // input starts a new undo step instead of silently editing the restored state.
    this.sliderActive = false;
    this.cancelGesture();
    this.cropRect = null;
    if (!this.layer) this.selectedId = 0;
    this.loadCurrentImage();
  }

  // ---------- Layers ----------

  private newLayer(s: EditState, kind: Layer['kind'], name?: string): LayerBase {
    const n = s.layers.filter(l => l.kind === kind).length + 1;
    return { id: s.nextLayerId++, name: name ?? `${KIND_NAME[kind]} ${n}`, visible: true, locked: false, opacity: 100, blend: 'source-over' };
  }

  selectLayer(id: number) {
    this.selectedId = id;
    if (this.mode !== 'select' && !this.isEditMode(this.mode)) this.mode = 'select';
    this.render();
  }

  private updateLayer(id: number, fn: (l: Layer) => void, label: string) {
    this.edit(s => {
      const l = s.layers.find(x => x.id === id);
      if (l) fn(l);
    }, label);
  }

  toggleVisible(id: number, e?: Event) {
    e?.stopPropagation();
    const l = this.doc?.state.layers.find(x => x.id === id);
    if (l) this.updateLayer(id, x => (x.visible = !x.visible), `${l.visible ? 'Hide' : 'Show'} ${l.name}`);
  }

  toggleLock(id: number, e?: Event) {
    e?.stopPropagation();
    const l = this.doc?.state.layers.find(x => x.id === id);
    if (l) this.updateLayer(id, x => (x.locked = !x.locked), `${l.locked ? 'Unlock' : 'Lock'} ${l.name}`);
  }

  /**
   * Lock protects a layer's content: it can still be shown/hidden, renamed, re-stacked and
   * duplicated, but not moved, restyled or deleted until it is unlocked.
   * Returns true (and explains why) when `l` is locked.
   */
  private isLockedForEdit(l: Layer): boolean {
    if (!l.locked) return false;
    this.toast(`"${l.name}" is locked. Unlock it to change or delete it.`, 'info');
    return true;
  }

  deleteLayer(id = this.selectedId) {
    const l = this.doc?.state.layers.find(x => x.id === id);
    if (!l || this.isLockedForEdit(l)) return;
    if (this.selectedId === id) this.selectedId = 0;
    this.edit(s => (s.layers = s.layers.filter(x => x.id !== id)), `Delete ${l.name}`);
  }

  duplicateLayer(id = this.selectedId) {
    const d = this.doc;
    const l = d?.state.layers.find(x => x.id === id);
    if (!d || !l) return;
    const off = 20 * this.srcPerCss();
    this.edit(s => {
      const copy = structuredClone(l);
      copy.id = s.nextLayerId++;
      copy.name = `${l.name} copy`;
      this.moveBy(copy, off, off);
      s.layers.splice(s.layers.findIndex(x => x.id === id) + 1, 0, copy);
      this.selectedId = copy.id;
    }, `Duplicate ${l.name}`);
  }

  /** delta: +1 forward, -1 backward, Infinity front, -Infinity back. */
  arrangeLayer(delta: number, id = this.selectedId) {
    const d = this.doc;
    if (!d) return;
    const from = d.state.layers.findIndex(x => x.id === id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(d.state.layers.length - 1, from + delta));
    if (to === from) return;
    const name = d.state.layers[from].name;
    this.edit(s => {
      const [l] = s.layers.splice(from, 1);
      s.layers.splice(to, 0, l);
    }, `Arrange ${name}`);
  }

  renameLayer(id: number, name: string) {
    // Removing the input (Enter/Escape) fires blur, which calls this again; Escape must win.
    if (this.editingLayer !== id) return;
    this.editingLayer = 0;
    const l = this.doc?.state.layers.find(x => x.id === id);
    const n = name.trim();
    if (!l || !n || n === l.name) return;
    this.updateLayer(id, x => (x.name = n), `Rename to ${n}`);
  }

  /** Escape in the rename field: discard the typed name. */
  cancelRename() {
    this.editingLayer = 0;
  }

  startRename(id: number) {
    this.editingLayer = id;
    setTimeout(() => (document.querySelector('.layer-rename') as HTMLInputElement | null)?.select());
  }

  onLayerDragStart(e: DragEvent, id: number) {
    this.layerDrag = id;
    e.dataTransfer?.setData('application/x-ie-layer', String(id));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  /** `topIndex` is the row index in the top-down list. */
  onLayerDragOver(e: DragEvent, topIndex: number) {
    if (!this.layerDrag) return;
    e.preventDefault();
    const row = e.currentTarget as HTMLElement;
    const r = row.getBoundingClientRect();
    this.layerDropBefore = e.clientY < r.top + r.height / 2 ? topIndex : topIndex + 1;
  }

  onLayerDrop(e: DragEvent) {
    e.preventDefault();
    const d = this.doc;
    const id = this.layerDrag;
    const before = this.layerDropBefore;
    this.layerDrag = 0;
    this.layerDropBefore = -1;
    if (!d || !id || before < 0) return;
    const n = d.state.layers.length;
    const from = d.state.layers.findIndex(l => l.id === id);
    // Top-down row `before` sits above bottom-up index n - before; inserting there means index n - before after removal adjustment.
    let to = n - before;
    if (from < to) to -= 1;
    to = Math.max(0, Math.min(n - 1, to));
    if (to !== from) this.arrangeLayer(to - from, id);
  }

  setLayerProp(prop: 'opacity' | 'size' | 'width' | 'x' | 'y', e: Event, label: string, live = false) {
    const l = this.layer;
    if (!l || this.isLockedForEdit(l)) return;
    const v = +(e.target as HTMLInputElement).value;
    if (!Number.isFinite(v)) return;
    const apply = (x: Layer) => {
      if (prop === 'opacity') x.opacity = v;
      else if (prop === 'size' && (isLabel(x) || isStroke(x))) x.size = Math.max(1, v);
      else if (prop === 'width' && !isLabel(x) && !isStroke(x)) x.width = Math.max(1, v);
      else if ((prop === 'x' || prop === 'y') && isLabel(x)) x[prop] = v;
      else if (prop === 'x' && !isLabel(x) && !isStroke(x)) { const dx = v - Math.min(x.x1, x.x2); x.x1 += dx; x.x2 += dx; }
      else if (prop === 'y' && !isLabel(x) && !isStroke(x)) { const dy = v - Math.min(x.y1, x.y2); x.y1 += dy; x.y2 += dy; }
    };
    if (live) {
      if (!this.beginSlide(label)) return;
      apply(l);
      this.render();
    } else {
      this.updateLayer(l.id, apply, label);
    }
  }

  setLayerColor(color: string) {
    const l = this.layer;
    if (l && !this.isLockedForEdit(l)) this.updateLayer(l.id, x => (x.color = color), `Colour of ${l.name}`);
  }

  setLayerText(text: string) {
    const l = this.layer;
    if (l && isLabel(l) && text.trim() && text !== l.text && !this.isLockedForEdit(l)) this.updateLayer(l.id, x => isLabel(x) && (x.text = text), 'Edit text');
  }

  setLayerBlend(blend: Blend) {
    const l = this.layer;
    if (l && !this.isLockedForEdit(l)) this.updateLayer(l.id, x => (x.blend = blend), `Blend: ${blend}`);
  }

  setLayerFill(fill: boolean) {
    const l = this.layer;
    if (l && !isLabel(l) && !isStroke(l) && !this.isLockedForEdit(l)) this.updateLayer(l.id, x => !isLabel(x) && !isStroke(x) && (x.fill = fill), fill ? 'Fill shape' : 'Outline shape');
  }

  resizeSelected(f: number) {
    const l = this.layer;
    if (!l || this.isLockedForEdit(l)) return;
    this.updateLayer(l.id, x => {
      if (isLabel(x) || isStroke(x)) x.size *= f;
      else x.width *= f;
    }, f > 1 ? 'Enlarge' : 'Shrink');
  }

  layerIcon(l: Layer): string {
    switch (l.kind) {
      case 'draw': return 'brush';
      case 'pixelate': case 'blur': return 'grid';
      case 'text': return 'type';
      case 'sticker': return 'smile';
      default: return l.kind;
    }
  }

  layerPos(l: Layer): Pt | null {
    if (isLabel(l)) return { x: l.x, y: l.y };
    if (isStroke(l)) return null;
    return { x: Math.min(l.x1, l.x2), y: Math.min(l.y1, l.y2) };
  }

  layerSize(l: Layer): { prop: 'size' | 'width'; value: number } {
    return isLabel(l) || isStroke(l) ? { prop: 'size', value: l.size } : { prop: 'width', value: l.width };
  }

  isLabelLayer(l: Layer): l is LabelLayer { return isLabel(l); }
  isShapeLayer(l: Layer): l is ShapeLayer { return !isLabel(l) && !isStroke(l); }
  hasColor(l: Layer): boolean { return l.kind !== 'sticker' && l.kind !== 'pixelate' && l.kind !== 'blur'; }

  private moveBy(l: Layer, dx: number, dy: number) {
    if (isLabel(l)) { l.x += dx; l.y += dy; }
    else if (isStroke(l)) l.points.forEach(p => { p.x += dx; p.y += dy; });
    else { l.x1 += dx; l.y1 += dy; l.x2 += dx; l.y2 += dy; }
  }

  private nudge(dx: number, dy: number) {
    const d = this.doc;
    const l = this.layer;
    if (!d || !l || l.locked || this.busy) return;
    const now = performance.now();
    if (now - this.lastNudge > 600) this.snapshot(`Move ${l.name}`);
    this.lastNudge = now;
    const k = this.srcPerCss();
    this.moveBy(d.state.layers.find(x => x.id === l.id)!, dx * k, dy * k);
    this.render();
  }

  // ---------- Canvas pointer ----------

  onPointerDown(e: PointerEvent) {
    const d = this.doc;
    if (!this.canvas || !d || e.button === 2) return;
    if (e.pointerType === 'touch') {
      // Another finger is already down: this one starts a pinch (handled on the stage), not a tool.
      if (this.touches.size) return;
      this.touchStart = {
        doc: d, past: d.past.length, at: performance.now(), selected: this.selectedId,
        erase: this.eraseStrokes.length, crop: this.cropRect,
      };
    }
    if (this.pointerDown) return;
    this.closeMenus();
    if (this.tool === 'hand' || e.button === 1) {
      // Panning only moves the view, so it stays available while edits are locked.
      e.preventDefault();
      const st = this.stageEl!;
      this.panning = { x: e.clientX, y: e.clientY, sl: st.scrollLeft, st: st.scrollTop };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (this.busy) return;
    const p = this.toCanvas(e);
    const sp = this.toSource(p);
    const sizeK = this.srcPerCss();
    const tool = this.tool;

    if (tool === 'none') {
      this.selectedId = this.hitLayer(p);
      const l = this.layer;
      if (l && !l.locked) this.startPointer(e, sp, { tool, layerId: l.id, start: sp });
      this.render();
      return;
    }
    if (tool === 'text' || tool === 'sticker') {
      const text = tool === 'text' ? this.textValue.trim() : this.sticker;
      if (!text) return;
      this.placeLabel(tool, text, sp, (tool === 'text' ? this.textSize : this.stickerSize) * sizeK);
      return;
    }
    if (tool === 'crop') {
      this.startPointer(e, sp, { tool, layerId: 0, start: sp });
      this.cropStart = p;
      this.cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
    } else if (tool === 'shape') {
      // The layer (and its undo step) is created on the first real movement, so a plain click
      // changes nothing; in particular it doesn't clear the redo history.
      this.startPointer(e, sp, {
        tool, layerId: 0, start: sp,
        shape: { kind: this.shapeKind, color: this.brushColor, width: this.brushSize * sizeK, fill: this.shapeFill },
      });
    } else if (tool === 'erase') {
      this.startPointer(e, sp, { tool, layerId: 0, start: sp });
      this.eraseStrokes.push({ size: this.eraseSize * sizeK, points: [sp] });
    } else {
      const kind = tool === 'mosaic' ? this.mosaicMode : 'draw';
      this.snapshot(kind === 'draw' ? 'Brush stroke' : kind === 'pixelate' ? 'Pixelate' : 'Blur brush');
      const s = d.state;
      const size = (tool === 'mosaic' ? this.mosaicSize : this.brushSize) * sizeK;
      const l: StrokeLayer = { ...this.newLayer(s, kind), kind, color: this.brushColor, size, points: [sp] };
      s.layers.push(l);
      this.startPointer(e, sp, { tool, layerId: l.id, start: sp });
    }
    this.render();
  }

  private placeLabel(kind: 'text' | 'sticker', text: string, sp: Pt, size: number) {
    const d = this.doc;
    if (!d || this.busy) return;
    const s = d.state;
    this.snapshot(kind === 'text' ? 'Add text' : 'Add sticker');
    const l: LabelLayer = {
      ...this.newLayer(s, kind, kind === 'text' ? text.slice(0, 24) : undefined),
      kind, text, x: sp.x, y: sp.y, color: this.textColor, size,
    };
    s.layers.push(l);
    this.selectedId = l.id;
    this.render();
  }

  private dropAsset(a: { type: 'sticker' | 'shape'; value: string }, e: DragEvent) {
    if (!this.imageReady || !this.canvas || this.busy) return;
    const p = this.toCanvas(e);
    const sp = this.toSource(p);
    const k = this.srcPerCss();
    if (a.type === 'sticker') {
      this.sticker = a.value;
      this.placeLabel('sticker', a.value, sp, this.stickerSize * k);
      return;
    }
    const kind = a.value as ShapeKind;
    const s = this.doc!.state;
    this.snapshot(`Add ${KIND_NAME[kind].toLowerCase()}`);
    const half = 60 * k;
    const l: ShapeLayer = {
      ...this.newLayer(s, kind), kind, x1: sp.x - half, y1: sp.y - half * (kind === 'line' || kind === 'arrow' ? -1 : 1),
      x2: sp.x + half, y2: sp.y + half * (kind === 'line' || kind === 'arrow' ? -1 : 1),
      color: this.brushColor, width: this.brushSize * k, fill: this.shapeFill,
    };
    s.layers.push(l);
    this.selectedId = l.id;
    this.mode = 'select';
    this.render();
  }

  onAssetDragStart(e: DragEvent, type: 'sticker' | 'shape', value: string) {
    e.dataTransfer?.setData('application/x-ie-asset', JSON.stringify({ type, value }));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  }

  onPointerMove(e: PointerEvent) {
    const d = this.doc;
    if (!d || !this.canvas) return;
    if (this.panning && this.stageEl) {
      this.stageEl.scrollLeft = this.panning.sl - (e.clientX - this.panning.x);
      this.stageEl.scrollTop = this.panning.st - (e.clientY - this.panning.y);
      return;
    }
    const p = this.toCanvas(e);
    const sp = this.toSource(p);
    const cx = Math.round(sp.x), cy = Math.round(sp.y);
    const cur = this.cursor();
    if (!cur || cur.x !== cx || cur.y !== cy) this.cursor.set({ x: cx, y: cy });
    const g = this.gesture;
    if (!this.pointerDown || !g) {
      if (this.tool === 'none') this.scheduleHover(e);
      return;
    }
    // Branch on the gesture recorded at pointer-down, never on the live tool: a shortcut or Space
    // pressed mid-drag must not make this handler treat another layer as the one being drawn.
    const find = (id: number) => d.state.layers.find(x => x.id === id);
    if (g.tool === 'crop') {
      if (this.cropStart) this.cropRect = this.aspectRect(this.cropStart, p);
    } else if (g.tool === 'none') {
      if (!find(g.layerId) || !this.dragFrom) return;
      if (!this.dragMoved) {
        this.snapshot(`Move ${find(g.layerId)!.name}`);
        this.dragMoved = true;
      }
      this.moveBy(find(g.layerId)!, sp.x - this.dragFrom.x, sp.y - this.dragFrom.y);
      this.dragFrom = sp;
    } else if (g.tool === 'shape' && g.shape) {
      let l = find(g.layerId);
      if (!l) {
        if (Math.hypot(sp.x - g.start.x, sp.y - g.start.y) < 3 * this.srcPerCss()) return;
        const { kind, color, width, fill } = g.shape;
        this.snapshot(`Draw ${KIND_NAME[kind].toLowerCase()}`);
        const shape: ShapeLayer = {
          ...this.newLayer(d.state, kind), kind, x1: g.start.x, y1: g.start.y, x2: sp.x, y2: sp.y, color, width, fill,
        };
        d.state.layers.push(shape);
        g.layerId = shape.id;
        this.selectedId = shape.id;
        l = shape;
      }
      if (!isLabel(l) && !isStroke(l)) { l.x2 = sp.x; l.y2 = sp.y; }
    } else if (g.tool === 'erase') {
      this.eraseStrokes[this.eraseStrokes.length - 1]?.points.push(sp);
    } else if (g.tool === 'draw' || g.tool === 'mosaic') {
      const l = find(g.layerId);
      if (l && isStroke(l)) l.points.push(sp);
    }
    this.render();
  }

  onPointerUp() {
    this.cancelGesture();
  }

  /** Ends any drag or pan in progress without applying anything further. */
  private cancelGesture() {
    this.pointerDown = false;
    this.gesture = null;
    this.panning = null;
    this.cropStart = null;
    this.dragFrom = null;
  }

  onPointerLeave() { this.cursor.set(null); }

  /** Hover hit-testing runs at most once per frame, however fast the pointer events arrive. */
  private scheduleHover(e: PointerEvent) {
    this.hoverEvent = e;
    if (this.hoverRaf) return;
    this.hoverRaf = requestAnimationFrame(() => {
      this.hoverRaf = 0;
      const ev = this.hoverEvent;
      const d = this.doc;
      if (!ev || !d || !this.canvas || this.pointerDown || this.tool !== 'none') return;
      const id = this.hitLayer(this.toCanvas(ev));
      const l = id ? d.state.layers.find(x => x.id === id) : undefined;
      const cursor = l ? (l.locked ? 'not-allowed' : 'move') : '';
      if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    });
  }

  private startPointer(e: PointerEvent, sp: Pt, gesture: Gesture) {
    this.canvas!.setPointerCapture(e.pointerId);
    this.pointerDown = true;
    this.gesture = gesture;
    this.dragFrom = sp;
    this.dragMoved = false;
  }

  // ---------- Crop ----------

  async applyCrop() {
    const d = this.doc;
    if (!d || !this.cropRect || !this.img || this.busy) return;
    const full = document.createElement('canvas');
    this.paint(full, false, 1);
    // Clamp to the image: a selection can never produce transparent padding outside the photo.
    const s = this.normRect(this.cropRect, 1 / this.k);
    const x = Math.max(0, s.x), y = Math.max(0, s.y);
    const r = { x, y, w: Math.min(full.width, s.x + s.w) - x, h: Math.min(full.height, s.y + s.h) - y };
    if (r.w < 2 || r.h < 2) {
      this.freeCanvas(full);
      return;
    }
    const out = document.createElement('canvas');
    out.width = r.w;
    out.height = r.h;
    out.getContext('2d')!.drawImage(full, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    this.freeCanvas(full);
    await this.bake(out, `Crop to ${r.w}×${r.h}`);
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

  /** Replace the image with a flattened result; filters and layers reset, history keeps the previous state. */
  private async bake(c: HTMLCanvasElement, label: string) {
    const d = this.doc;
    if (!d) return;
    // Lock edits and tab switching until the result is in place, and write it to the document the
    // operation started on (`d`), never to whichever document is current when the encode finishes.
    this.baking = true;
    this.markDirty();
    try {
      const blob = await this.toBlob(c, 'image/png');
      this.snapshot(label, d);
      d.state = this.freshState(URL.createObjectURL(blob), label);
      if (this.mode === 'crop' || this.mode === 'erase') this.mode = 'select';
      this.cropRect = null;
      this.selectedId = 0;
      this.eraseStrokes = [];
      if (this.doc === d) await this.loadCurrentImage();
    } finally {
      this.freeCanvas(c);
      this.baking = false;
      this.markDirty();
    }
  }

  // ---------- AI ----------

  async removeBackground(mode: BgMode = this.bgMode) {
    if (!this.imageReady || this.busy) return;
    await this.runAi(async () => {
      const full = document.createElement('canvas');
      this.paint(full, false, 1);
      const mask = await this.ai.segment(full, s => this.aiStatus.set(s));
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
      await this.bake(out, mode === 'blur' ? 'Portrait blur' : mode === 'transparent' ? 'Remove background' : 'Replace background');
      this.toast('Background updated.', 'success');
    });
  }

  async magicErase() {
    if (!this.imageReady || this.busy || !this.eraseStrokes.length) return;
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
      const out = await this.ai.inpaint(full, mask, s => this.aiStatus.set(s));
      await this.bake(out, 'Magic erase');
    });
  }

  clearErase() {
    this.eraseStrokes = [];
    this.render();
  }

  private async runAi(fn: () => Promise<void>) {
    this.aiBusy = true;
    this.aiStatus.set('Starting…');
    try {
      await fn();
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        this.toast('AI task cancelled.', 'info');
      } else {
        console.error(e);
        this.toast('AI processing failed: ' + (e instanceof Error ? e.message : String(e)), 'error');
      }
    } finally {
      this.aiBusy = false;
      this.aiStatus.set('');
      this.markDirty();
    }
  }

  /** Cancel button on the busy card. Not offered once the result is being applied (`baking`). */
  cancelAi() {
    if (this.aiBusy && !this.baking) this.ai.cancel();
  }

  // ---------- Zoom ----------

  setZoom(z: number) {
    const fit = this.fit();
    this.zoom.set(Math.min(16 / fit, Math.max(0.05 / fit, z)));
    this.fitToStage();
  }

  zoomBy(f: number) { this.setZoom(this.zoom() * f); }
  zoomFit() { this.setZoom(1); }
  zoomActual() { this.setZoom(1 / this.fit()); }

  onWheel(e: WheelEvent) {
    if (!e.ctrlKey || !this.doc) return;
    e.preventDefault();
    // Ctrl+wheel and trackpad pinch zoom around the pointer, not the middle of the view.
    if (this.canvas) this.zoomAround(this.zoom() * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY);
  }

  /** Where client point (x, y) falls on the canvas, as fractions of its width and height. */
  private canvasFraction(x: number, y: number): { fx: number; fy: number } {
    const r = this.canvas!.getBoundingClientRect();
    return { fx: r.width ? (x - r.left) / r.width : 0.5, fy: r.height ? (y - r.top) / r.height : 0.5 };
  }

  /**
   * Sets the zoom, then scrolls so the image point at fraction (fx, fy) sits under client point
   * (x, y). Without `at`, the point currently under (x, y) stays where it is.
   */
  private zoomAround(z: number, x: number, y: number, at = this.canvasFraction(x, y)) {
    const st = this.stageEl, c = this.canvas;
    if (!st || !c) return;
    this.setZoom(z);
    const r = c.getBoundingClientRect();
    st.scrollLeft += r.left + at.fx * r.width - x;
    st.scrollTop += r.top + at.fy * r.height - y;
  }

  // ---------- Touch: pinch zoom and pan ----------

  private onStageTouchDown(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !this.imageReady || !this.stageEl || !this.canvas) return;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // A finger the canvas didn't capture (it landed beside the photo) still sends its moves here.
    if (!this.canvas.hasPointerCapture(e.pointerId)) {
      try { this.stageEl.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }

    if (this.touches.size === 2) {
      this.undoFirstTouch();
      this.touchPan = null;
      const [a, b] = [...this.touches.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.pinch = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: this.zoom(), ...this.canvasFraction(mid.x, mid.y) };
    } else if (this.touches.size === 1 && e.target !== this.canvas) {
      const st = this.stageEl;
      this.touchPan = { x: e.clientX, y: e.clientY, sl: st.scrollLeft, st: st.scrollTop };
    }
  }

  private onStageTouchMove(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = this.stageEl;
    if (!st) return;
    if (this.pinch && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      // The image point that started under the fingers follows their midpoint, so moving both
      // fingers together pans while pinching.
      this.zoomAround(this.pinch.zoom * (dist / this.pinch.dist), (a.x + b.x) / 2, (a.y + b.y) / 2, this.pinch);
    } else if (this.touchPan) {
      st.scrollLeft = this.touchPan.sl - (e.clientX - this.touchPan.x);
      st.scrollTop = this.touchPan.st - (e.clientY - this.touchPan.y);
    }
  }

  private onStageTouchEnd(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !this.touches.delete(e.pointerId)) return;
    if (this.touches.size < 2) this.pinch = null;
    if (!this.touches.size) {
      this.touchPan = null;
      this.touchStart = null;
    }
  }

  /**
   * A second finger arrived, so the first one began a pinch rather than a tool action. Its gesture
   * always ends here. If it landed moments ago, what it changed (a stroke begun, a sticker placed,
   * a selection made) is taken back too; a longer stroke that was clearly intended is kept.
   */
  private undoFirstTouch() {
    const t = this.touchStart;
    this.touchStart = null;
    this.cancelGesture();
    const d = this.doc;
    if (!t || !d || t.doc !== d || performance.now() - t.at > 400) return;
    if (d.past.length > t.past) {
      d.state = d.past[t.past];
      d.past.length = t.past;
    }
    this.selectedId = t.selected;
    this.eraseStrokes.length = Math.min(this.eraseStrokes.length, t.erase);
    this.cropRect = t.crop;
    this.render();
    this.markDirty();
  }

  fitToStage() {
    const st = this.stageEl;
    const c = this.canvas;
    if (!st || !c || !c.width || !this.imageReady) return;
    const out = this.outputSize;
    const fit = Math.min((st.clientWidth - 64) / out.w, (st.clientHeight - 64) / out.h, 1);
    if (fit > 0) this.fit.set(fit);
    const scale = this.fit() * this.zoom();
    const w = `${out.w * scale}px`, h = `${out.h * scale}px`;
    // Writing identical sizes still costs a style recalculation; skip it.
    if (c.style.width !== w) c.style.width = w;
    if (c.style.height !== h) c.style.height = h;
  }

  // ---------- Export ----------

  private async exportBlob(): Promise<Blob> {
    const c = document.createElement('canvas');
    this.paint(c, false, 1);
    if (this.format === 'image/jpeg') {
      // Fill behind the existing pixels on the same canvas instead of allocating a second full-size one.
      const ctx = c.getContext('2d')!;
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    try {
      return await this.toBlob(c, this.format, this.quality / 100);
    } finally {
      this.freeCanvas(c);
    }
  }

  /** Shrinking a canvas releases its backing store immediately instead of waiting for GC. */
  private freeCanvas(c: HTMLCanvasElement) {
    c.width = 0;
    c.height = 0;
  }

  async saveImage() {
    if (!this.imageReady) return;
    try {
      const blob = await this.exportBlob();
      const ext = blob.type.split('/')[1].replace('jpeg', 'jpg');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.fileName.trim() || 'image'}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      this.dialog = null;
      this.markDirty();
      this.toast(`Saved ${a.download} (${this.formatBytes(blob.size)})`, 'success');
    } catch {
      this.toast('Export failed.', 'error');
    }
  }

  async copyImage() {
    if (!this.imageReady) return;
    try {
      const c = document.createElement('canvas');
      this.paint(c, false, 1);
      const blob = await this.toBlob(c, 'image/png');
      this.freeCanvas(c);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.toast('Image copied to clipboard.', 'success');
    } catch {
      this.toast('Copying images is not supported in this browser.', 'error');
    }
  }

  // ---------- Panels ----------

  /** Called ~10× per change-detection pass from the template, so the filtered lists are memoised. */
  dockPanels(side: DockSide): PanelState[] {
    this.dockCache ??= {
      left: this.layout.panels.filter(p => p.open && p.dock === 'left'),
      right: this.layout.panels.filter(p => p.open && p.dock === 'right'),
    };
    return this.dockCache[side];
  }
  private dockCache: Record<DockSide, PanelState[]> | null = null;

  dockWidth(side: DockSide): number {
    return this.dockPanels(side).length ? this.layout.width[side] : 64;
  }

  dockVisible(side: DockSide): boolean {
    return !this.compact && !this.panelsHidden && this.dockPanels(side).length > 0;
  }

  panel(id: PanelId): PanelState { return this.layout.panels.find(p => p.id === id)!; }

  togglePanel(id: PanelId) {
    if (this.compact) {
      this.sheet = this.sheet === id ? null : id;
      return;
    }
    const p = this.panel(id);
    p.open = !p.open;
    if (p.open) { p.collapsed = false; this.panelsHidden = false; }
    this.persist();
  }

  collapsePanel(p: PanelState) {
    p.collapsed = !p.collapsed;
    this.persist();
  }

  closePanel(p: PanelState) {
    p.open = false;
    this.persist();
  }

  movePanel(id: PanelId, side: DockSide, before: PanelId | null = null) {
    const list = this.layout.panels;
    const i = list.findIndex(p => p.id === id);
    const [p] = list.splice(i, 1);
    p.dock = side;
    p.open = true;
    const j = before ? list.findIndex(x => x.id === before) : -1;
    if (j >= 0) list.splice(j, 0, p);
    else list.push(p);
    this.persist();
  }

  resetLayout() {
    const theme = this.layout.theme;
    localStorage.removeItem('image-editor.layout.v1');
    this.layout = loadLayout();
    this.layout.theme = theme;
    this.panelsHidden = false;
    this.persist();
  }

  onPanelDragStart(e: DragEvent, id: PanelId) {
    this.panelDrag = id;
    e.dataTransfer?.setData('application/x-ie-panel', id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  onDockDragOver(e: DragEvent, side: DockSide) {
    if (!this.panelDrag) return;
    e.preventDefault();
    const el = (e.target as HTMLElement).closest('[data-panel]') as HTMLElement | null;
    let before: PanelId | null = null;
    if (el) {
      const r = el.getBoundingClientRect();
      const id = el.dataset['panel'] as PanelId;
      if (e.clientY < r.top + Math.min(r.height / 2, 40)) before = id;
      else {
        const list = this.dockPanels(side);
        before = list[list.findIndex(p => p.id === id) + 1]?.id ?? null;
      }
    }
    this.dropHint = { side, before };
  }

  onDockDrop(e: DragEvent, side: DockSide) {
    e.preventDefault();
    if (this.panelDrag) {
      const before = this.dropHint?.side === side ? this.dropHint.before : null;
      if (before !== this.panelDrag) this.movePanel(this.panelDrag, side, before);
    }
    this.endPanelDrag();
  }

  endPanelDrag() {
    this.panelDrag = null;
    this.dropHint = null;
  }

  startDockResize(e: PointerEvent, side: DockSide) {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    this.resizing = { kind: 'dock', side, x: e.clientX, w: this.layout.width[side] };
  }

  startSplit(e: PointerEvent, a: PanelState, b: PanelState) {
    const el = e.target as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const ha = (el.previousElementSibling as HTMLElement).offsetHeight;
    const hb = (el.nextElementSibling as HTMLElement).offsetHeight;
    this.resizing = { kind: 'split', a, b, y: e.clientY, ha, hb };
  }

  onResizeMove(e: PointerEvent) {
    const r = this.resizing;
    if (!r) return;
    if (r.kind === 'dock') {
      const dx = (e.clientX - r.x) * (r.side === 'left' ? 1 : -1);
      this.layout.width[r.side] = Math.round(Math.min(DOCK_MAX, Math.max(DOCK_MIN, r.w + dx)));
    } else {
      const total = r.ha + r.hb;
      const ha = Math.min(total - 80, Math.max(80, r.ha + e.clientY - r.y));
      const sum = r.a.weight + r.b.weight;
      r.a.weight = (sum * ha) / total;
      r.b.weight = sum - r.a.weight;
    }
  }

  endResize() {
    if (!this.resizing) return;
    this.resizing = null;
    this.persist();
  }

  panelMenu(p: PanelState, e: MouseEvent) {
    e.stopPropagation();
    const other: DockSide = p.dock === 'left' ? 'right' : 'left';
    this.openCtx(e.clientX, e.clientY, [
      { label: p.collapsed ? 'Expand' : 'Collapse', icon: p.collapsed ? 'chevron-down' : 'chevron-up', action: () => this.collapsePanel(p) },
      { label: `Dock ${other}`, icon: other === 'left' ? 'panel-left' : 'panel-right', action: () => this.movePanel(p.id, other) },
      { sep: true },
      { label: 'Close panel', icon: 'close', action: () => this.closePanel(p) },
    ]);
  }

  setTheme(t: 'dark' | 'light') {
    this.layout.theme = t;
    this.persist();
  }

  private persist() {
    this.dockCache = null;
    saveLayout(this.layout);
  }

  // ---------- Menus ----------

  toggleMenu(id: string, e: MouseEvent) {
    e.stopPropagation();
    this.ctxMenu = null;
    if (this.menuOpen === id) { this.menuOpen = null; return; }
    this.menuOpen = id;
    this.menuItems = this.buildMenu(id);
  }

  hoverMenu(id: string) {
    if (this.menuOpen && this.menuOpen !== id) {
      this.menuOpen = id;
      this.menuItems = this.buildMenu(id);
    }
  }

  runItem(it: MenuItem) {
    if (it.disabled || !it.action) return;
    this.closeMenus();
    it.action();
  }

  closeMenus() {
    this.menuOpen = null;
    this.ctxMenu = null;
  }

  @HostListener('window:pointerdown', ['$event'])
  onWindowPointerDown(e: PointerEvent) {
    const t = e.target as HTMLElement;
    if (!t.closest('.menu, .menubar-btn')) this.closeMenus();
  }

  private openCtx(x: number, y: number, items: MenuItem[]) {
    this.menuOpen = null;
    const h = items.reduce((a, i) => a + (i.sep ? 9 : 30), 12);
    this.ctxMenu = {
      x: Math.max(8, Math.min(x, innerWidth - 248)),
      y: Math.max(8, Math.min(y, innerHeight - h - 8)),
      items,
    };
  }

  onCanvasContextMenu(e: MouseEvent) {
    e.preventDefault();
    if (!this.imageReady || this.busy) return;
    const id = this.hitLayer(this.toCanvas(e));
    if (id) {
      this.selectedId = id;
      this.render();
      this.openCtx(e.clientX, e.clientY, this.layerMenu(id));
    } else {
      this.openCtx(e.clientX, e.clientY, this.canvasMenu());
    }
  }

  onLayerContextMenu(e: MouseEvent, id: number) {
    e.preventDefault();
    this.selectedId = id;
    this.render();
    this.openCtx(e.clientX, e.clientY, this.layerMenu(id));
  }

  private layerMenu(id: number): MenuItem[] {
    const l = this.doc?.state.layers.find(x => x.id === id);
    if (!l) return [];
    const n = this.doc!.state.layers.length;
    const i = this.doc!.state.layers.indexOf(l);
    return [
      { label: 'Duplicate', icon: 'copy', shortcut: 'Ctrl D', action: () => this.duplicateLayer(id) },
      { label: 'Rename…', action: () => { this.ensurePanel('layers'); this.startRename(id); } },
      { sep: true },
      { label: 'Bring to front', shortcut: 'Ctrl Shift ]', disabled: i === n - 1, action: () => this.arrangeLayer(Infinity, id) },
      { label: 'Bring forward', icon: 'arrow-up', shortcut: 'Ctrl ]', disabled: i === n - 1, action: () => this.arrangeLayer(1, id) },
      { label: 'Send backward', icon: 'arrow-down', shortcut: 'Ctrl [', disabled: i === 0, action: () => this.arrangeLayer(-1, id) },
      { label: 'Send to back', shortcut: 'Ctrl Shift [', disabled: i === 0, action: () => this.arrangeLayer(-Infinity, id) },
      { sep: true },
      { label: l.visible ? 'Hide' : 'Show', icon: l.visible ? 'eye-off' : 'eye', action: () => this.toggleVisible(id) },
      { label: l.locked ? 'Unlock' : 'Lock', icon: l.locked ? 'unlock' : 'lock', action: () => this.toggleLock(id) },
      { sep: true },
      { label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true, disabled: l.locked, action: () => this.deleteLayer(id) },
    ];
  }

  private canvasMenu(): MenuItem[] {
    return [
      { label: 'Undo', icon: 'undo', shortcut: 'Ctrl Z', disabled: !this.canUndo, action: () => this.undo() },
      { label: 'Redo', icon: 'redo', shortcut: 'Ctrl Y', disabled: !this.canRedo, action: () => this.redo() },
      { sep: true },
      { label: 'Copy image', icon: 'copy', shortcut: 'Ctrl Shift C', action: () => this.copyImage() },
      { label: 'Paste image', action: () => this.pasteFromClipboard() },
      { sep: true },
      { label: 'Zoom in', icon: 'zoom-in', shortcut: '+', action: () => this.zoomBy(1.25) },
      { label: 'Zoom out', icon: 'zoom-out', shortcut: '−', action: () => this.zoomBy(0.8) },
      { label: 'Fit to screen', icon: 'fit', shortcut: '0', action: () => this.zoomFit() },
      { sep: true },
      { label: 'Auto enhance', icon: 'wand', action: () => this.autoEnhance() },
      { label: 'Remove background', icon: 'sparkles', action: () => this.removeBackground('transparent') },
      { sep: true },
      { label: 'Export…', icon: 'download', shortcut: 'Ctrl E', action: () => this.openDialog('export') },
    ];
  }

  private buildMenu(id: string): MenuItem[] {
    const has = this.imageReady;
    const sel = !!this.layer;
    const t = this.layout.theme;
    const menus: Record<string, MenuItem[]> = {
      file: [
        { label: 'Open image…', icon: 'folder', shortcut: 'Ctrl O', action: () => this.openPicker() },
        { label: 'Open from URL…', icon: 'link', action: () => this.openDialog('url') },
        { label: 'Paste image', action: () => this.pasteFromClipboard() },
        { sep: true },
        { label: 'Quick save', icon: 'download', shortcut: 'Ctrl S', disabled: !has, action: () => this.saveImage() },
        { label: 'Export…', shortcut: 'Ctrl E', disabled: !has, action: () => this.openDialog('export') },
        { label: 'Copy image', icon: 'copy', shortcut: 'Ctrl Shift C', disabled: !has, action: () => this.copyImage() },
        { sep: true },
        { label: 'Close image', icon: 'close', disabled: !this.doc, action: () => this.closeDoc(this.current) },
      ],
      edit: [
        { label: 'Undo', icon: 'undo', shortcut: 'Ctrl Z', disabled: !this.canUndo, action: () => this.undo() },
        { label: 'Redo', icon: 'redo', shortcut: 'Ctrl Y', disabled: !this.canRedo, action: () => this.redo() },
        { sep: true },
        { label: 'Deselect', shortcut: 'Esc', disabled: !sel, action: () => this.deselect() },
        { label: 'Reset adjustments', disabled: !has, action: () => this.resetAdjust() },
        { label: 'Reset all edits', danger: true, disabled: !has, action: () => this.resetAll() },
      ],
      image: [
        { label: 'Auto enhance', icon: 'wand', disabled: !has, action: () => this.autoEnhance() },
        { label: 'Remove background', icon: 'sparkles', disabled: !has, action: () => this.removeBackground('transparent') },
        { label: 'Portrait blur', disabled: !has, action: () => this.removeBackground('blur') },
        { sep: true },
        { label: 'Crop & resize…', icon: 'crop', shortcut: 'C', disabled: !has, action: () => this.setMode('crop') },
        { label: 'Rotate left', icon: 'rotate-ccw', disabled: !has, action: () => this.rotate(-1) },
        { label: 'Rotate right', icon: 'rotate-cw', disabled: !has, action: () => this.rotate(1) },
        { label: 'Flip horizontal', icon: 'flip-h', disabled: !has, action: () => this.flip('h') },
        { label: 'Flip vertical', icon: 'flip-v', disabled: !has, action: () => this.flip('v') },
      ],
      layer: sel ? this.layerMenu(this.selectedId) : [{ label: 'No layer selected', disabled: true }],
      view: [
        { label: 'Zoom in', icon: 'zoom-in', shortcut: '+', disabled: !has, action: () => this.zoomBy(1.25) },
        { label: 'Zoom out', icon: 'zoom-out', shortcut: '−', disabled: !has, action: () => this.zoomBy(0.8) },
        { label: 'Fit to screen', icon: 'fit', shortcut: '0', disabled: !has, action: () => this.zoomFit() },
        { label: 'Actual size', shortcut: 'Ctrl 1', disabled: !has, action: () => this.zoomActual() },
        { sep: true },
        { label: 'Dark theme', icon: 'moon', checked: t === 'dark', action: () => this.setTheme('dark') },
        { label: 'Light theme', icon: 'sun', checked: t === 'light', action: () => this.setTheme('light') },
        { sep: true },
        { label: this.panelsHidden ? 'Show panels' : 'Hide panels', shortcut: 'Tab', action: () => (this.panelsHidden = !this.panelsHidden) },
      ],
      window: [
        ...this.panelIds.map(pid => ({
          label: PANEL_META[pid].title, icon: PANEL_META[pid].icon,
          checked: this.compact ? this.sheet === pid : this.panel(pid).open, action: () => this.togglePanel(pid),
        })),
        { sep: true },
        { label: 'Reset layout', action: () => this.resetLayout() },
      ],
      help: [
        { label: 'Keyboard shortcuts', icon: 'keyboard', shortcut: '?', action: () => this.openDialog('shortcuts') },
      ],
    };
    if (id === 'all') {
      return this.menubar.flatMap(m => [{ label: m.label, header: true }, ...menus[m.id]]);
    }
    return menus[id] ?? [];
  }

  private ensurePanel(id: PanelId) {
    if (this.compact) { this.sheet = id; return; }
    const p = this.panel(id);
    p.open = true;
    p.collapsed = false;
    this.dockCache = null;
    this.panelsHidden = false;
  }

  openDialog(d: 'export' | 'url' | 'shortcuts') {
    this.closeMenus();
    this.dialog = d;
    if (d === 'export' || d === 'url') setTimeout(() => (document.querySelector('.dialog input') as HTMLInputElement | null)?.focus());
  }

  deselect() {
    this.selectedId = 0;
    this.cropRect = null;
    this.render();
  }

  // ---------- Toasts ----------

  toast(text: string, kind: Toast['kind'] = 'info') {
    const id = this.toastId++;
    this.toasts.update(list => [...list.slice(-3), { id, text, kind }]);
    setTimeout(() => this.dismissToast(id), kind === 'error' ? 6000 : 3500);
  }

  dismissToast(id: number) { this.toasts.update(list => list.filter(t => t.id !== id)); }

  // ---------- Keyboard ----------

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    // Normally an element (at least <body>); events dispatched on window/document have no tag.
    const el = (e.target instanceof HTMLElement ? e.target : document.body);
    const typing = el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
      (el.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes((el as HTMLInputElement).type));
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    if (k === 'escape') {
      if (this.menuOpen || this.ctxMenu) this.closeMenus();
      else if (this.dialog) this.dialog = null;
      else if (this.sheet && this.compact) this.sheet = null;
      else if (!typing) { this.deselect(); if (this.mode === 'erase') this.clearErase(); }
      return;
    }
    if (typing) return;
    if (this.dialog) return;

    // Space and Tab keep their usual meaning while a control has focus.
    const onCanvas = el === document.body || el.tagName === 'CANVAS';
    if (k === ' ' && onCanvas && !this.spaceHeld) { e.preventDefault(); this.spaceHeld = true; return; }
    if (mod && k === 'o') { e.preventDefault(); this.openPicker(); return; }
    if (k === '?' || (e.shiftKey && k === '/')) { this.openDialog('shortcuts'); return; }
    if (k === 'tab' && !mod && onCanvas) { e.preventDefault(); this.panelsHidden = !this.panelsHidden; return; }
    if (!this.doc) return;

    if (mod) {
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (k === 'y') { e.preventDefault(); this.redo(); }
      else if (k === 's' && e.shiftKey) { e.preventDefault(); this.openDialog('export'); }
      else if (k === 's') { e.preventDefault(); this.saveImage(); }
      else if (k === 'e') { e.preventDefault(); this.openDialog('export'); }
      else if (k === 'c' && e.shiftKey) { e.preventDefault(); this.copyImage(); }
      else if (k === 'd') { e.preventDefault(); this.duplicateLayer(); }
      else if (k === '1') { e.preventDefault(); this.zoomActual(); }
      else if (k === ']' || e.code === 'BracketRight') { e.preventDefault(); this.arrangeLayer(e.shiftKey ? Infinity : 1); }
      else if (k === '[' || e.code === 'BracketLeft') { e.preventDefault(); this.arrangeLayer(e.shiftKey ? -Infinity : -1); }
      return;
    }
    if (e.altKey) return;

    // Keys a focused control handles itself (arrows/Home/End/Page keys on sliders, Enter on buttons
    // and links) belong to that control. Without this, arrows on a slider nudged the selected layer,
    // and Enter on the crop bar's "Cancel" button applied the crop.
    const control = el.closest('input, select, textarea, button, a[href], [role="slider"], [role="button"], [role="tab"]');
    const controlKeys = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'home', 'end', 'pageup', 'pagedown', 'enter'];
    if (control && controlKeys.includes(k)) return;
    // No tool switches or edits mid-drag; the drag would carry on with the tool it started with.
    if (this.pointerDown) return;

    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (arrows[k] && this.layer) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      this.nudge(arrows[k][0] * step, arrows[k][1] * step);
      return;
    }
    if (k === '[' || k === ']') { this.changeBrushSize(k === ']' ? 1.2 : 1 / 1.2); return; }
    if (k === '+' || k === '=') this.zoomBy(1.25);
    else if (k === '-') this.zoomBy(0.8);
    else if (k === '0') this.zoomFit();
    else if ((k === 'delete' || k === 'backspace') && this.layer) { e.preventDefault(); this.deleteLayer(); }
    else if (k === 'enter' && this.tool === 'crop') this.applyCrop();
    else if (k === 'enter' && this.tool === 'erase') this.magicErase();
    else {
      const item = this.rail.find(r => r && r.key.toLowerCase() === k);
      if (item) this.setMode(item.mode);
    }
  }

  @HostListener('window:keyup', ['$event'])
  onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') this.spaceHeld = false;
  }

  @HostListener('window:blur')
  onBlur() { this.spaceHeld = false; }

  private changeBrushSize(f: number) {
    const r = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v * f)));
    if (this.mode === 'brush' || this.mode === 'shape') this.brushSize = r(this.brushSize + (f > 1 ? 0.5 : -0.5), 1, 60);
    else if (this.mode === 'mosaic') this.mosaicSize = r(this.mosaicSize, 8, 120);
    else if (this.mode === 'erase') this.eraseSize = r(this.eraseSize, 8, 150);
    else if (this.mode === 'text') this.textSize = r(this.textSize, 10, 200);
    else if (this.mode === 'sticker') this.stickerSize = r(this.stickerSize, 20, 300);
  }

  // ---------- Rendering ----------

  /** Coalesces any number of render requests into one paint per animation frame. */
  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.canvas || !this.imageReady) return;
      const out = this.outputSize;
      // While a slider is dragged, preview at lower resolution so pixel adjustments stay at frame rate.
      const max = this.sliderActive ? INTERACTIVE_MAX_PX : PREVIEW_MAX_PX;
      this.k = Math.min(1, max / Math.max(out.w, out.h));
      this.matrix = this.paint(this.canvas, true, this.k);
      this.fitToStage();
    });
  }

  /**
   * Draws the edited image into `c` at `k` canvas pixels per output pixel; returns the source→canvas matrix.
   * `overlay` = the on-screen preview: it uses the downscaled source, the cached base layer and the
   * scratch-canvas pool. Exports (`overlay` false) always render from the full-size photo.
   */
  private paint(c: HTMLCanvasElement, overlay: boolean, k: number): DOMMatrix {
    const s = this.doc!.state;
    const img = this.img!;
    const out = this.outputSize;
    const w = Math.max(1, Math.round(out.w * k)), h = Math.max(1, Math.round(out.h * k));
    // Re-assigning width/height reallocates the backing store, so only do it when the size changes.
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    const m = new DOMMatrix()
      .translate(w / 2, h / 2)
      .rotate(s.rotate)
      .scale(s.flipH * s.scale * (w / out.w), s.flipV * s.scale * (h / out.h))
      .translate(-img.naturalWidth / 2, -img.naturalHeight / 2);

    if (overlay) {
      ctx.drawImage(this.cachedBase(s, w, h, m, k), 0, 0);
    } else {
      this.drawBase(ctx, s, w, h, m, k, img);
    }

    const unit = s.scale * k;
    for (const l of s.layers) {
      if (!l.visible) continue;
      ctx.save();
      ctx.globalAlpha = l.opacity / 100;
      ctx.globalCompositeOperation = l.blend;
      if (isStroke(l)) {
        if (l.kind === 'draw') {
          ctx.setTransform(m);
          this.strokePaths(ctx, [l], l.color);
        } else {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          this.maskedEffect(ctx, c, m, l);
        }
      } else if (isLabel(l)) {
        const a = m.transformPoint(new DOMPoint(l.x, l.y));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.drawLabel(ctx, l, a.x, a.y, l.size * unit);
      } else {
        ctx.setTransform(m);
        this.drawShape(ctx, l);
      }
      ctx.restore();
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
      const sel = this.layer;
      if (sel && sel.visible && this.tool !== 'crop') {
        const b = this.layerBox(sel, m, unit);
        ctx.strokeStyle = '#4f7cff';
        ctx.lineWidth = 1.5 * px;
        ctx.setLineDash([5 * px, 4 * px]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([]);
        const hs = 7 * px;
        ctx.fillStyle = '#fff';
        for (const [hx, hy] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
          ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
          ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
        }
      }
      if (this.cropRect) {
        const r = this.normRect(this.cropRect, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.fill('evenodd');
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 * px;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.lineWidth = px;
        ctx.globalAlpha = 0.45;
        for (const f of [1 / 3, 2 / 3]) {
          ctx.beginPath();
          ctx.moveTo(r.x + r.w * f, r.y); ctx.lineTo(r.x + r.w * f, r.y + r.h);
          ctx.moveTo(r.x, r.y + r.h * f); ctx.lineTo(r.x + r.w, r.y + r.h * f);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        const hl = 14 * px;
        ctx.lineWidth = 3 * px;
        ctx.beginPath();
        for (const [cx, cy, sx, sy] of [[r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1], [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1]]) {
          ctx.moveTo(cx + sx * hl, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + sy * hl);
        }
        ctx.stroke();
      }
    }
    return m;
  }

  /**
   * Image + CSS filter + per-pixel "pro" adjustments, at preview size. This is the expensive part of a
   * frame (applyPro touches every pixel), and it only depends on the key below, so drawing, moving
   * layers, selecting and cropping reuse the cached result instead of recomputing it.
   */
  private cachedBase(s: EditState, w: number, h: number, m: DOMMatrix, k: number): HTMLCanvasElement {
    const cache = this.baseCache;
    const key = JSON.stringify([this.imgSrc, s.adjust, s.pro, s.rotate, s.flipH, s.flipV, s.scale, w, h]);
    if (cache.key !== key) {
      const c = cache.canvas;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      // Only this canvas is read back (getImageData in applyPro), so only it asks for a CPU-backed store.
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      this.drawBase(ctx, s, w, h, m, k, this.previewSrc ?? this.img!);
      cache.key = key;
    }
    return cache.canvas;
  }

  private drawBase(
    ctx: CanvasRenderingContext2D, s: EditState, w: number, h: number, m: DOMMatrix, k: number,
    src: HTMLImageElement | ImageBitmap,
  ) {
    const img = this.img!;
    ctx.setTransform(m);
    ctx.filter = filterCss(s.adjust, k);
    // The downscaled bitmap is drawn into the full-size source rectangle so `m` stays valid.
    ctx.drawImage(src, 0, 0, img.naturalWidth, img.naturalHeight);
    ctx.filter = 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    applyPro(ctx, w, h, s.pro, k);
  }

  /** Returns pooled scratch canvas `i`, resized (and cleared) to w×h. */
  private scratchCanvas(i: number, w: number, h: number): HTMLCanvasElement {
    const c = this.scratch[i];
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    } else {
      const ctx = c.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, w, h);
    }
    return c;
  }

  private maskedEffect(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, m: DOMMatrix, l: StrokeLayer) {
    const w = c.width, h = c.height;
    // Exports draw at full resolution: use throwaway canvases there so the pool doesn't keep huge buffers.
    const pooled = c === this.canvas;
    const get = (i: number, cw: number, ch: number) => {
      if (pooled) return this.scratchCanvas(i, cw, ch);
      const t = document.createElement('canvas');
      t.width = cw; t.height = ch;
      return t;
    };
    const fx = get(0, w, h);
    const fctx = fx.getContext('2d')!;
    let small: HTMLCanvasElement | undefined;
    if (l.kind === 'pixelate') {
      const block = Math.max(4, Math.round(Math.min(w, h) / 45));
      const sw = Math.max(1, Math.round(w / block)), sh = Math.max(1, Math.round(h / block));
      small = get(1, sw, sh);
      small.getContext('2d')!.drawImage(c, 0, 0, sw, sh);
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(small, 0, 0, w, h);
      fctx.imageSmoothingEnabled = true;
    } else {
      fctx.filter = `blur(${Math.max(3, Math.min(w, h) / 60)}px)`;
      fctx.drawImage(c, 0, 0);
      fctx.filter = 'none';
    }
    const mask = get(2, w, h);
    const mctx = mask.getContext('2d')!;
    mctx.setTransform(m);
    this.strokePaths(mctx, [l], '#000');
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.globalCompositeOperation = 'destination-in';
    fctx.drawImage(mask, 0, 0);
    fctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(fx, 0, 0);
    if (!pooled) {
      this.freeCanvas(fx);
      this.freeCanvas(mask);
      if (small) this.freeCanvas(small);
    }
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

  private drawLabel(ctx: CanvasRenderingContext2D, l: LabelLayer, x: number, y: number, size: number) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = this.labelFont(l, size);
    if (l.kind === 'text') {
      ctx.lineWidth = size / 12;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.strokeText(l.text, x, y);
      ctx.fillStyle = l.color;
    }
    ctx.fillText(l.text, x, y);
  }

  private drawShape(ctx: CanvasRenderingContext2D, l: ShapeLayer) {
    ctx.strokeStyle = l.color;
    ctx.fillStyle = l.color;
    ctx.lineWidth = l.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const { x1, y1, x2, y2 } = l;
    ctx.beginPath();
    if (l.kind === 'rect') {
      ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (l.kind === 'ellipse') {
      ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      if (l.kind === 'arrow') {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(l.width * 3, Math.hypot(x2 - x1, y2 - y1) * 0.15);
        for (const sgn of [-1, 1]) {
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(ang + sgn * 0.45), y2 - head * Math.sin(ang + sgn * 0.45));
        }
      }
    }
    if (l.fill && (l.kind === 'rect' || l.kind === 'ellipse')) ctx.fill();
    else ctx.stroke();
  }

  private labelFont(l: LabelLayer, size: number): string {
    return l.kind === 'text'
      ? `600 ${size}px Inter, "Segoe UI", system-ui, sans-serif`
      : `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  }

  /** Bounding box of a layer in canvas pixels. */
  private layerBox(l: Layer, m: DOMMatrix, unit: number): Rect {
    if (isLabel(l)) {
      const a = m.transformPoint(new DOMPoint(l.x, l.y));
      const size = l.size * unit;
      this.measureCtx.font = this.labelFont(l, size);
      const tw = this.measureCtx.measureText(l.text).width;
      return { x: a.x - tw / 2 - 4, y: a.y - size * 0.6, w: tw + 8, h: size * 1.2 };
    }
    const pts = isStroke(l) ? l.points : [{ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }];
    const half = ((isStroke(l) ? l.size : l.width) * unit) / 2 + 4;
    // Strokes can hold thousands of points and hover hit-tests every layer, so cache their box.
    // Point arrays only grow while drawing and moving shifts every point, so length + first + last
    // point plus the matrix identify the geometry.
    let key = '';
    if (isStroke(l)) {
      const a = pts[0], z = pts[pts.length - 1];
      key = `${pts.length}|${a?.x},${a?.y}|${z?.x},${z?.y}|${half}|${m.a},${m.b},${m.c},${m.d},${m.e},${m.f}`;
      const hit = this.boxCache.get(l);
      if (hit && hit.key === key) return hit.box;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      const qx = m.a * p.x + m.c * p.y + m.e, qy = m.b * p.x + m.d * p.y + m.f;
      if (qx < x0) x0 = qx;
      if (qx > x1) x1 = qx;
      if (qy < y0) y0 = qy;
      if (qy > y1) y1 = qy;
    }
    const box = { x: x0 - half, y: y0 - half, w: x1 - x0 + half * 2, h: y1 - y0 + half * 2 };
    if (key) this.boxCache.set(l, { key, box });
    return box;
  }

  private hitLayer(p: Pt): number {
    const s = this.doc?.state;
    if (!s) return 0;
    const unit = s.scale * this.k;
    for (let i = s.layers.length - 1; i >= 0; i--) {
      const l = s.layers[i];
      if (!l.visible) continue;
      const b = this.layerBox(l, this.matrix, unit);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return l.id;
    }
    return 0;
  }

  /** Preset previews are not needed for first paint: build them when the browser is idle. */
  private schedulePresetThumbs() {
    if (!this.img || this.thumbsFor === this.imgSrc) return;
    const run = () => this.makePresetThumbs();
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(run, { timeout: 1500 });
    else setTimeout(run, 200);
  }

  private makePresetThumbs() {
    const img = this.img;
    if (!img || this.thumbsFor === this.imgSrc) return;
    this.thumbsFor = this.imgSrc;
    const size = 96;
    const sc = size / Math.min(img.naturalWidth, img.naturalHeight);
    const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
    // Downscale the photo once, then run the 12 presets on the 96px copy instead of the full image.
    const src = document.createElement('canvas');
    src.width = size; src.height = size;
    src.getContext('2d')!.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const thumbs: Record<string, string> = {};
    for (const p of PRESETS) {
      ctx.clearRect(0, 0, size, size);
      ctx.filter = filterCss({ ...DEFAULT_ADJUST, ...p.adjust }, size / 1000);
      ctx.drawImage(src, 0, 0);
      ctx.filter = 'none';
      applyPro(ctx, size, size, { ...DEFAULT_PRO, ...p.pro }, sc);
      thumbs[p.id] = c.toDataURL('image/jpeg', 0.8);
    }
    this.presetThumbs = thumbs;
    this.markDirty();
  }

  // ---------- Helpers ----------

  round(n: number): number { return Math.round(n); }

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

  private toCanvas(e: { clientX: number; clientY: number }): Pt {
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

  private freshState(src: string, label: string): EditState {
    return {
      src, label, adjust: { ...DEFAULT_ADJUST }, pro: { ...DEFAULT_PRO }, preset: 'original',
      rotate: 0, flipH: 1, flipV: 1, scale: 1, layers: [], nextLayerId: 1, frame: { style: 'none', color: '#ffffff' },
    };
  }
}
