export interface Adjust {
  brightness: number; saturation: number; contrast: number; inversion: number; grayscale: number;
  sepia: number; blur: number; hue: number; opacity: number;
}

export interface Pro {
  highlights: number; shadows: number; warmth: number; tint: number;
  sharpness: number; vignette: number; grain: number; fade: number;
}

export type FrameStyle = 'none' | 'white' | 'black' | 'color' | 'rounded' | 'polaroid' | 'film';
export interface Frame { style: FrameStyle; color: string; }

export const DEFAULT_ADJUST: Adjust = {
  brightness: 100, saturation: 100, contrast: 100, inversion: 0, grayscale: 0,
  sepia: 0, blur: 0, hue: 0, opacity: 100,
};

export const DEFAULT_PRO: Pro = {
  highlights: 0, shadows: 0, warmth: 0, tint: 0, sharpness: 0, vignette: 0, grain: 0, fade: 0,
};

export interface Preset { id: string; name: string; adjust: Partial<Adjust>; pro: Partial<Pro>; }

export const PRESETS: Preset[] = [
  { id: 'original', name: 'Original', adjust: {}, pro: {} },
  { id: 'vivid', name: 'Vivid', adjust: { saturation: 145, contrast: 115 }, pro: { sharpness: 15 } },
  { id: 'warm', name: 'Warm', adjust: { saturation: 110 }, pro: { warmth: 45 } },
  { id: 'cool', name: 'Cool', adjust: { saturation: 105 }, pro: { warmth: -45, tint: -5 } },
  { id: 'bw', name: 'B&W', adjust: { grayscale: 100, contrast: 120 }, pro: {} },
  { id: 'noir', name: 'Noir', adjust: { grayscale: 100, contrast: 160, brightness: 95 }, pro: { vignette: 60 } },
  { id: 'vintage', name: 'Vintage', adjust: { sepia: 40, saturation: 85 }, pro: { fade: 35, vignette: 40 } },
  { id: 'film', name: 'Film', adjust: { contrast: 110 }, pro: { fade: 20, grain: 35, warmth: 10 } },
  { id: 'drama', name: 'Drama', adjust: { contrast: 140, saturation: 90 }, pro: { highlights: -35, shadows: -15, vignette: 50 } },
  { id: 'sunset', name: 'Sunset', adjust: { saturation: 125 }, pro: { warmth: 60, tint: 15 } },
  { id: 'fade', name: 'Fade', adjust: { saturation: 80 }, pro: { fade: 55 } },
  { id: 'pop', name: 'Pop', adjust: { saturation: 160, contrast: 125, brightness: 105 }, pro: { shadows: 20 } },
];

export const PRO_SLIDERS: { id: keyof Pro; name: string; min: number; max: number }[] = [
  { id: 'highlights', name: 'Highlights', min: -100, max: 100 },
  { id: 'shadows', name: 'Shadows', min: -100, max: 100 },
  { id: 'warmth', name: 'Warmth', min: -100, max: 100 },
  { id: 'tint', name: 'Tint', min: -100, max: 100 },
  { id: 'sharpness', name: 'Sharpness', min: 0, max: 100 },
  { id: 'vignette', name: 'Vignette', min: 0, max: 100 },
  { id: 'grain', name: 'Grain', min: 0, max: 100 },
  { id: 'fade', name: 'Fade', min: 0, max: 100 },
];

/** `k` = canvas pixels per output pixel, so blur looks the same in preview and export. */
export function filterCss(a: Adjust, k = 1): string {
  return `brightness(${a.brightness}%) saturate(${a.saturation}%) contrast(${a.contrast}%) invert(${a.inversion}%) ` +
    `grayscale(${a.grayscale}%) sepia(${a.sepia}%) blur(${a.blur * k}px) hue-rotate(${a.hue}deg) opacity(${a.opacity}%)`;
}

export function hasPro(p: Pro): boolean {
  return (Object.keys(p) as (keyof Pro)[]).some(k => p[k] !== 0);
}

/**
 * `k` is canvas px per output px (1 for export, < 1 for a downscaled preview). Grain and sharpening
 * act per pixel, so at full size they are averaged away when the result is viewed smaller: about
 * 1/k² pixels blend into one, and the visible noise and edge contrast shrink by a factor of k. The
 * preview scales both by k so it shows what the export looks like at the same viewing size.
 */
export function applyPro(ctx: CanvasRenderingContext2D, w: number, h: number, p: Pro, k = 1) {
  if (!hasPro(p) || !w || !h) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const warm = (p.warmth / 100) * 30;
  const tint = (p.tint / 100) * 25;
  const hi = (p.highlights / 100) * 90;
  const sh = (p.shadows / 100) * 90;
  const fade = p.fade / 100;
  const scale = Math.min(1, Math.max(0, k));
  const grain = (p.grain / 100) * 60 * scale;
  const vig = (p.vignette / 100) * 0.85;
  const cx = w / 2, cy = h / 2, maxD = Math.hypot(cx, cy);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = d[i], g = d[i + 1], b = d[i + 2];
      r += warm + tint * 0.3; g -= tint; b -= warm - tint * 0.3;
      if (hi || sh) {
        const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const lc = Math.min(1, Math.max(0, l));
        const delta = hi * lc * lc + sh * (1 - lc) * (1 - lc);
        r += delta; g += delta; b += delta;
      }
      if (fade) {
        const lift = 255 * 0.22 * fade, keep = 1 - 0.3 * fade;
        r = lift + r * keep; g = lift + g * keep; b = lift + b * keep;
      }
      if (vig) {
        const t = Math.hypot(x - cx, y - cy) / maxD;
        const s = t < 0.35 ? 0 : Math.pow((t - 0.35) / 0.65, 1.6);
        const f = 1 - vig * s;
        r *= f; g *= f; b *= f;
      }
      if (grain) {
        const n = (hash(x, y) - 0.5) * grain;
        r += n; g += n; b += n;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  if (p.sharpness) sharpen(d, w, h, (p.sharpness / 100) * 1.4 * scale);
  ctx.putImageData(img, 0, 0);
}

function sharpen(d: Uint8ClampedArray, w: number, h: number, amount: number) {
  const src = new Uint8ClampedArray(d);
  const row = w * 4;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * row + x * 4;
      for (let c = 0; c < 3; c++) {
        const p = src[i + c];
        const avg = (src[i + c - 4] + src[i + c + 4] + src[i + c - row] + src[i + c + row]) / 4;
        d[i + c] = p + amount * (p - avg);
      }
    }
  }
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Simple automatic tone/color correction from the image histogram. */
export function autoEnhance(source: CanvasImageSource, w: number, h: number): { adjust: Partial<Adjust>; pro: Partial<Pro> } {
  const scale = Math.min(1, 256 / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, cw, ch);
  const d = ctx.getImageData(0, 0, cw, ch).data;

  const hist = new Array(256).fill(0);
  let rs = 0, gs = 0, bs = 0, sat = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    hist[Math.round(0.299 * r + 0.587 * g + 0.114 * b)]++;
    rs += r; gs += g; bs += b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sat += mx ? (mx - mn) / mx : 0;
    n++;
  }
  if (!n) return { adjust: {}, pro: {} };
  const pct = (q: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * q) return i; }
    return 255;
  };
  const lo = pct(0.01), hi = pct(0.99), mid = pct(0.5);
  const range = Math.max(40, hi - lo);
  const contrast = clamp(Math.round((255 / range) * 100 * 0.85 + 15), 100, 150);
  const brightness = clamp(Math.round(100 + (128 - mid) * 0.25), 85, 130);
  const avgSat = sat / n;
  const saturation = clamp(Math.round(100 + (0.35 - avgSat) * 120), 100, 145);
  const ra = rs / n, ga = gs / n, ba = bs / n;
  const warmth = clamp(Math.round(((ba - ra) / 255) * 120), -40, 40);
  const tint = clamp(Math.round(((ga - (ra + ba) / 2) / 255) * 120), -30, 30);
  return {
    adjust: { brightness, contrast, saturation },
    pro: { warmth, tint, shadows: mid < 100 ? 20 : 0, highlights: hi > 245 ? -20 : 0, sharpness: 20 },
  };
}

export function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, f: Frame) {
  if (f.style === 'none') return;
  const m = Math.min(w, h);
  ctx.save();
  if (f.style === 'rounded') {
    ctx.globalCompositeOperation = 'destination-in';
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, m * 0.08);
    ctx.fill();
  } else if (f.style === 'polaroid') {
    const b = m * 0.05;
    ctx.fillStyle = '#fafafa';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(b, b, w - 2 * b, h - b * 4.5);
    ctx.fill('evenodd');
  } else if (f.style === 'film') {
    const b = m * 0.07;
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(0, b, w, h - 2 * b);
    ctx.fill('evenodd');
    ctx.fillStyle = '#eee';
    const hw = b * 0.45, hh = b * 0.4, step = hw * 2.2;
    for (let x = step / 2; x < w; x += step) {
      ctx.fillRect(x, (b - hh) / 2, hw, hh);
      ctx.fillRect(x, h - b + (b - hh) / 2, hw, hh);
    }
  } else {
    const b = m * 0.04;
    ctx.fillStyle = f.style === 'white' ? '#fff' : f.style === 'black' ? '#000' : f.color;
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(b, b, w - 2 * b, h - 2 * b);
    ctx.fill('evenodd');
  }
  ctx.restore();
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
