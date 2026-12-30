import { Injectable } from '@angular/core';
import type { AiRequest, AiResponse } from './ai.types';

type Pending = { resolve: (d: Uint8ClampedArray) => void; reject: (e: Error) => void; onStatus: (s: string) => void };

/** Runs on-device AI models in a web worker. */
@Injectable({ providedIn: 'root' })
export class AiService {
  private worker?: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  /** Returns a canvas the size of `img` whose alpha channel is the subject mask. */
  async segment(img: HTMLCanvasElement, onStatus: (s: string) => void): Promise<HTMLCanvasElement> {
    const { width: w, height: h } = img;
    const rgba = img.getContext('2d')!.getImageData(0, 0, w, h).data;
    const alpha = await this.call({ type: 'segment', width: w, height: h, rgba }, [rgba.buffer], onStatus);
    const mask = new ImageData(w, h);
    for (let i = 0; i < alpha.length; i++) mask.data[i * 4 + 3] = alpha[i];
    return this.toCanvas(mask);
  }

  /** Fills the white areas of `mask` (black = keep) using the inpainting model. */
  async inpaint(img: HTMLCanvasElement, mask: HTMLCanvasElement, onStatus: (s: string) => void): Promise<HTMLCanvasElement> {
    const { width: w, height: h } = img;
    const rgba = img.getContext('2d')!.getImageData(0, 0, w, h).data;
    const m = mask.getContext('2d')!.getImageData(0, 0, w, h).data;
    // Model convention: 255 = keep, 0 = fill.
    const bin = new Uint8Array(w * h);
    for (let i = 0; i < bin.length; i++) bin[i] = m[i * 4] > 127 ? 0 : 255;
    const out = await this.call({ type: 'inpaint', width: w, height: h, rgba, mask: bin }, [rgba.buffer, bin.buffer], onStatus);
    return this.toCanvas(new ImageData(out, w, h));
  }

  /**
   * Stops all AI work: terminates the worker (which also aborts any model download in progress)
   * and rejects pending calls with an `AbortError`. The next call starts a fresh worker.
   */
  cancel() {
    const err = new DOMException('AI task cancelled', 'AbortError');
    this.pending.forEach(p => p.reject(err));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = undefined;
  }

  private call(req: DistributiveOmit<AiRequest, 'id'>, transfer: Transferable[], onStatus: (s: string) => void): Promise<Uint8ClampedArray> {
    const id = this.nextId++;
    const worker = this.getWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onStatus });
      worker.postMessage({ ...req, id } as AiRequest, transfer);
    });
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./ai.worker', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<AiResponse>) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if (data.type === 'status') {
        p.onStatus(data.text);
        return;
      }
      this.pending.delete(data.id);
      if (data.type === 'done') p.resolve(data.data);
      else p.reject(new Error(data.message));
    };
    w.onerror = e => {
      this.pending.forEach(p => p.reject(new Error(e.message || 'AI worker crashed')));
      this.pending.clear();
      this.worker?.terminate();
      this.worker = undefined;
    };
    return (this.worker = w);
  }

  private toCanvas(data: ImageData): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d')!.putImageData(data, 0, 0);
    return c;
  }
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
