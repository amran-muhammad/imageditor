/**
 * Regression tests for the bugs in BUG_REPORT.md.
 * They drive the real AppComponent in the browser; AI calls go to a controllable fake.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';
import { AiService } from './ai/ai.service';
import { applyPro, DEFAULT_PRO } from './image-ops';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Internals = any;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const frames = (n = 2) => new Promise<void>(r => {
  const step = (i: number) => (i ? requestAnimationFrame(() => step(i - 1)) : r());
  step(n);
});

async function imageFile(w: number, h: number, color: string, name: string): Promise<File> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
  return new File([blob], name, { type: 'image/png' });
}

/** A fake AiService whose calls stay pending until the test resolves or cancels them. */
class FakeAi {
  private pending: { resolve: (c: HTMLCanvasElement) => void; reject: (e: unknown) => void }[] = [];
  segment = jasmine.createSpy('segment').and.callFake(() => this.defer());
  inpaint = jasmine.createSpy('inpaint').and.callFake(() => this.defer());
  cancel = jasmine.createSpy('cancel').and.callFake(() => {
    this.pending.forEach(p => p.reject(new DOMException('AI task cancelled', 'AbortError')));
    this.pending = [];
  });
  resolveAll(c: HTMLCanvasElement) {
    this.pending.forEach(p => p.resolve(c));
    this.pending = [];
  }
  private defer() {
    return new Promise<HTMLCanvasElement>((resolve, reject) => this.pending.push({ resolve, reject }));
  }
}

describe('AppComponent regressions', () => {
  let fx: ComponentFixture<AppComponent>;
  let app: AppComponent;
  let ai: FakeAi;

  async function waitReady() {
    for (let i = 0; i < 300 && !app.imageReady; i++) await sleep(10);
    fx.detectChanges();
    await frames(3);
  }

  async function open(w: number, h: number, color = '#888', name = 'p.png') {
    app.addFiles([await imageFile(w, h, color, name)]);
    await waitReady();
  }

  function canvas(): HTMLCanvasElement {
    const c = (app as Internals).canvas as HTMLCanvasElement;
    c.setPointerCapture = () => undefined; // synthetic pointers can't be captured
    return c;
  }

  function pointer(type: string, fx_: number, fy: number): PointerEvent {
    const r = canvas().getBoundingClientRect();
    return new PointerEvent(type, { clientX: r.left + r.width * fx_, clientY: r.top + r.height * fy, pointerId: 1, button: 0, bubbles: true });
  }

  function placeSticker() {
    app.setMode('sticker');
    app.onPointerDown(pointer('pointerdown', 0.5, 0.5));
    return app.selectedId;
  }

  beforeEach(async () => {
    localStorage.clear();
    ai = new FakeAi();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [{ provide: AiService, useValue: ai }],
    }).compileComponents();
    fx = TestBed.createComponent(AppComponent);
    app = fx.componentInstance;
    fx.detectChanges();
    document.body.appendChild(fx.nativeElement);
  });

  afterEach(() => fx.nativeElement.remove());

  it('BUG-01: a crop that is still saving keeps the user on its document and records it there', async () => {
    app.addFiles([await imageFile(200, 100, '#f00', 'a.png'), await imageFile(120, 80, '#00f', 'b.png')]);
    await waitReady();
    app.selectDoc(0);
    await waitReady();
    const [a, b] = app.docs;
    app.cropRect = { x: 10, y: 10, w: 50, h: 50 };
    const crop = app.applyCrop();
    app.selectDoc(1); // user clicks tab B while the PNG encodes
    await crop;
    expect(a.past.length).toBe(1);
    expect(a.state.label).toBe('Crop to 50×50');
    expect(b.past.length).toBe(0);
    expect(b.state.label).toBe('Open');
    expect(app.busy).toBeFalse();
  });

  it('BUG-02: rotating clears the crop selection, and crops are clamped to the image', async () => {
    await open(400, 200);
    app.setMode('crop');
    app.cropRect = { x: 250, y: 20, w: 100, h: 100 };
    app.rotate(1);
    expect(app.cropRect).toBeNull();

    app.undo();
    await waitReady();
    app.cropRect = { x: 350, y: 20, w: 200, h: 100 }; // extends 150 px past the right edge
    await app.applyCrop();
    await waitReady();
    expect(app.outputSize).toEqual({ w: 50, h: 100 });
  });

  it('BUG-03: pressing a tool shortcut mid-drag neither throws nor switches tool', async () => {
    await open(300, 200);
    app.setMode('shape');
    app.onPointerDown(pointer('pointerdown', 0.2, 0.2));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    expect(app.mode).toBe('shape');
    expect(() => app.onPointerMove(pointer('pointermove', 0.6, 0.6))).not.toThrow();
    app.onPointerUp();
    expect(app.doc!.state.layers.length).toBe(1);
    expect(app.doc!.state.layers[0].kind).toBe('rect');
  });

  it('BUG-03: a drag keeps its tool even if the mode changes mid-drag', async () => {
    await open(300, 200);
    app.setMode('brush');
    app.onPointerDown(pointer('pointerdown', 0.2, 0.2));
    app.setMode('shape'); // e.g. from the rail while the stylus is down
    expect(() => app.onPointerMove(pointer('pointermove', 0.5, 0.5))).not.toThrow();
    app.onPointerUp();
    const stroke = app.doc!.state.layers[0] as Internals;
    expect(stroke.kind).toBe('draw');
    expect(stroke.points.length).toBe(2);
  });

  it('BUG-04: a click with the Shape tool (no drag) keeps the redo history', async () => {
    await open(300, 200);
    app.rotate(1);
    await waitReady();
    app.undo();
    await waitReady();
    expect(app.canRedo).toBeTrue();
    app.setMode('shape');
    app.onPointerDown(pointer('pointerdown', 0.5, 0.5));
    app.onPointerUp();
    expect(app.doc!.state.layers.length).toBe(0);
    expect(app.canRedo).toBeTrue();
  });

  it('BUG-05: edits are blocked while AI is processing, so the AI result never discards them', async () => {
    await open(300, 100);
    const run = app.removeBackground('white');
    await sleep(0);
    expect(app.busy).toBeTrue();

    app.rotate(1);
    app.applyPreset(app.presets[1]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    expect(app.doc!.state.rotate).toBe(0);
    expect(app.doc!.past.length).toBe(0);
    fx.detectChanges();
    expect((fx.nativeElement as HTMLElement).querySelector('aside.dock')?.hasAttribute('inert') ?? true).toBeTrue();

    const mask = document.createElement('canvas');
    mask.width = 300;
    mask.height = 100;
    ai.resolveAll(mask);
    await run;
    await waitReady();
    expect(app.busy).toBeFalse();
    expect(app.doc!.state.label).toBe('Replace background');
    expect(app.doc!.past.length).toBe(1);
  });

  it('BUG-06: AI work can be cancelled and the editor unlocks', async () => {
    await open(100, 100);
    app.rotate(1);
    const run = app.removeBackground();
    await sleep(0);
    expect(app.aiBusy).toBeTrue();
    app.cancelAi();
    await run;
    expect(ai.cancel).toHaveBeenCalled();
    expect(app.aiBusy).toBeFalse();
    app.undo();
    expect(app.doc!.state.rotate).toBe(0);
    expect(app.toasts().some(t => t.text === 'AI task cancelled.')).toBeTrue();
  });

  it('BUG-07: arrow keys on a focused slider belong to the slider, not the selected layer', async () => {
    await open(300, 200);
    app.setMode('text');
    app.onPointerDown(pointer('pointerdown', 0.5, 0.5));
    const x0 = (app.layer as Internals).x;
    const slider = document.createElement('input');
    slider.type = 'range';
    document.body.appendChild(slider);
    slider.focus();
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    slider.dispatchEvent(ev);
    slider.remove();
    expect(ev.defaultPrevented).toBeFalse();
    expect((app.layer as Internals).x).toBe(x0);
  });

  it('BUG-07: arrow keys still nudge the layer when the canvas has focus', async () => {
    await open(300, 200);
    placeSticker();
    const x0 = (app.layer as Internals).x;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect((app.layer as Internals).x).toBeGreaterThan(x0);
  });

  it('BUG-08: closing an image right after opening it leaves no orphan thumbnail URL', async () => {
    app.addFiles([await imageFile(800, 600, '#123', 'p.png')]);
    app.closeDoc(0);
    await sleep(300);
    expect(Object.keys(app.thumbs).length).toBe(0);
  });

  it('BUG-09: leaving the page with unsaved edits asks for confirmation', async () => {
    await open(100, 100);
    const unload = () => {
      const karma = window.onbeforeunload; // Karma reports any beforeunload as a page reload
      window.onbeforeunload = null;
      const ev = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      try { window.dispatchEvent(ev); } finally { window.onbeforeunload = karma; }
      return ev.defaultPrevented;
    };
    expect(unload()).withContext('no edits yet').toBeFalse();
    app.rotate(1);
    expect(unload()).withContext('after an edit').toBeTrue();
  });

  it('BUG-09: a file dropped outside the canvas opens as an image instead of navigating away', async () => {
    const dt = new DataTransfer();
    dt.items.add(await imageFile(50, 50, '#0f0', 'dropped.png'));
    const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBeTrue();
    expect(app.docs.map(d => d.name)).toEqual(['dropped.png']);
  });

  it('BUG-13: Enter on a focused button in Crop mode does not apply the crop', async () => {
    await open(200, 100);
    app.setMode('crop');
    app.cropRect = { x: 10, y: 10, w: 50, h: 50 };
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    button.remove();
    await sleep(50);
    expect(app.doc!.past.length).toBe(0);
  });

  it('BUG-14: undo during a slider drag starts a new undo step for further slider input', async () => {
    await open(100, 100);
    const input = (v: number) => ({ target: { value: String(v) } }) as unknown as Event;
    app.setValue('adjust', 'brightness', 'Brightness', input(120));
    app.undo();
    expect(app.doc!.past.length).toBe(0);
    app.setValue('adjust', 'brightness', 'Brightness', input(130));
    expect(app.doc!.past.length).toBe(1);
    expect(app.canRedo).toBeFalse();
  });

  it('BUG-15: an image beyond the canvas limit is scaled down when opened', async () => {
    await open(17000, 20, '#345', 'panorama.png');
    const img = (app as Internals).img as HTMLImageElement;
    expect(img.naturalWidth).toBeLessThanOrEqual(16384);
    expect(app.doc!.past.length).toBe(0);
    expect(app.toasts().some(t => t.text.includes('scaled to'))).toBeTrue();
  });

  describe('touch', () => {
    const touch = (type: string, id: number, x: number, y: number) =>
      canvas().dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true,
      }));
    const fraction = (x: number, y: number) => {
      const r = canvas().getBoundingClientRect();
      return { fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
    };

    it('pinching apart zooms in around the point between the fingers', async () => {
      await open(600, 400);
      const r = canvas().getBoundingClientRect();
      const mx = r.left + r.width * 0.6, my = r.top + r.height * 0.6; // off-centre, within scroll range
      const before = fraction(mx, my);
      const z0 = app.zoom();
      touch('pointerdown', 1, mx - 20, my);
      touch('pointerdown', 2, mx + 20, my);
      touch('pointermove', 1, mx - 40, my);
      touch('pointermove', 2, mx + 40, my);
      expect(app.zoom()).toBeCloseTo(z0 * 2, 5);
      const after = fraction(mx, my);
      expect(after.fx).toBeCloseTo(before.fx, 2);
      expect(after.fy).toBeCloseTo(before.fy, 2);
      touch('pointerup', 1, mx - 40, my);
      touch('pointerup', 2, mx + 40, my);
      expect(app.doc!.past.length).toBe(0);
    });

    it('a pinch with the brush leaves no stroke and no undo step behind', async () => {
      await open(400, 300);
      app.setMode('brush');
      const r = canvas().getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      touch('pointerdown', 1, x - 30, y);
      expect(app.doc!.state.layers.length).withContext('first finger starts a stroke').toBe(1);
      touch('pointerdown', 2, x + 30, y);
      touch('pointermove', 1, x - 60, y);
      touch('pointermove', 2, x + 60, y);
      touch('pointerup', 1, x - 60, y);
      touch('pointerup', 2, x + 60, y);
      expect(app.doc!.state.layers.length).toBe(0);
      expect(app.doc!.past.length).toBe(0);
      expect(app.zoom()).toBeGreaterThan(1);
    });

    it('one finger still draws', async () => {
      await open(400, 300);
      app.setMode('brush');
      const r = canvas().getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      touch('pointerdown', 1, x, y);
      touch('pointermove', 1, x + 40, y + 20);
      touch('pointerup', 1, x + 40, y + 20);
      const stroke = app.doc!.state.layers[0] as Internals;
      expect(stroke.kind).toBe('draw');
      expect(stroke.points.length).toBe(2);
      expect(app.zoom()).toBe(1);
    });
  });

  it('BUG-10: a locked layer cannot be deleted, moved or restyled, but can still be hidden and unlocked', async () => {
    await open(300, 200);
    const id = placeSticker();
    app.toggleLock(id);
    const before = JSON.stringify(app.layer);
    const steps = app.doc!.past.length;

    app.deleteLayer();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    app.resizeSelected(2);
    app.setLayerBlend('multiply');
    app.setLayerProp('x', { target: { value: '5' } } as unknown as Event, 'Move');
    app.setLayerProp('opacity', { target: { value: '10' } } as unknown as Event, 'Opacity', true);
    expect(app.doc!.state.layers.length).toBe(1);
    expect(JSON.stringify(app.layer)).toBe(before);
    expect(app.doc!.past.length).toBe(steps);
    expect(app.toasts().some(t => t.text.includes('is locked'))).toBeTrue();

    app.toggleVisible(id);
    expect(app.layer!.visible).toBeFalse();
    app.toggleLock(id);
    app.deleteLayer(id);
    expect(app.doc!.state.layers.length).toBe(0);
  });

  it('BUG-10: the Inspector disables a locked layer\'s fields', async () => {
    await open(300, 200);
    const id = placeSticker();
    app.toggleLock(id);
    (app as Internals).ensurePanel('inspector');
    (app as Internals).cdr.markForCheck();
    fx.detectChanges();
    const fs = (fx.nativeElement as HTMLElement).querySelector('fieldset.plain') as HTMLFieldSetElement | null;
    expect(fs).not.toBeNull();
    expect(fs!.disabled).toBeTrue();
  });

  it('BUG-11: Escape discards a rename, Enter or blur keeps it', async () => {
    await open(300, 200);
    const id = placeSticker();
    const name = app.layer!.name;

    app.startRename(id);
    app.cancelRename();          // Escape
    app.renameLayer(id, 'Typo'); // the blur that follows when the field is removed
    expect(app.layer!.name).toBe(name);

    app.startRename(id);
    app.renameLayer(id, 'Logo'); // Enter / blur
    app.renameLayer(id, 'Logo'); // the blur after Enter must not add a second step
    expect(app.layer!.name).toBe('Logo');
    expect(app.doc!.state.label).toBe('Rename to Logo');
  });

  it('BUG-16: grain in the preview matches the exported image viewed at the same size', () => {
    const big = 400, small = 100, k = small / big;
    const gray = (n: number) => {
      const c = document.createElement('canvas');
      c.width = c.height = n;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.fillStyle = 'rgb(128,128,128)';
      ctx.fillRect(0, 0, n, n);
      return ctx;
    };
    const pro = { ...DEFAULT_PRO, grain: 60 };
    const std = (v: number[]) => {
      const m = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
    };

    // Export: full size, then box-averaged down to what the viewer sees.
    const ex = gray(big);
    applyPro(ex, big, big, pro, 1);
    const d = ex.getImageData(0, 0, big, big).data;
    const f = big / small, viewed: number[] = [];
    for (let y = 0; y < small; y++) {
      for (let x = 0; x < small; x++) {
        let sum = 0;
        for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) sum += d[((y * f + j) * big + x * f + i) * 4];
        viewed.push(sum / (f * f));
      }
    }

    const pv = gray(small);
    applyPro(pv, small, small, pro, k);
    const p = pv.getImageData(0, 0, small, small).data;
    const preview: number[] = [];
    for (let i = 0; i < p.length; i += 4) preview.push(p[i]);

    const ratio = std(preview) / std(viewed);
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(1.6);
  });

  it('BUG-17: a file that cannot be decoded is closed with a message naming it', async () => {
    await open(120, 80, '#0a0', 'good.png');
    const bad = new File([new Uint8Array([1, 2, 3, 4, 5])], 'broken.png', { type: 'image/png' });
    app.addFiles([bad]);
    for (let i = 0; i < 300 && app.docs.length > 1; i++) await sleep(10);
    await waitReady();
    expect(app.docs.map(d => d.name)).toEqual(['good.png']);
    expect(app.loading).toBeFalse();
    expect(app.imageReady).toBeTrue();
    expect(app.toasts().some(t => t.text.includes('"broken.png" couldn\'t be opened'))).toBeTrue();
  });

  it('BUG-17: an undecodable HEIC file gets a conversion hint and leaves no empty tab', async () => {
    app.addFiles([new File([new Uint8Array(16)], 'IMG_0001.HEIC', { type: 'image/heic' })]);
    for (let i = 0; i < 300 && app.docs.length; i++) await sleep(10);
    expect(app.docs.length).toBe(0);
    expect(app.loading).toBeFalse();
    expect(app.toasts().some(t => t.text.includes('HEIC'))).toBeTrue();
  });
});
