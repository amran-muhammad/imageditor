/// <reference lib="webworker" />
import type { ImageSegmentationPipeline } from '@huggingface/transformers';
import type { InferenceSession } from 'onnxruntime-web';
import type { AiRequest, AiResponse } from './ai.types';

const SEGMENT_MODEL = 'onnx-community/ormbg-ONNX';
const INPAINT_MODEL_URL = 'https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx';
const ORT_VERSION = '1.22.0-dev.20250409-89f8206ba4';

let segmenter: Promise<ImageSegmentationPipeline> | null = null;
let inpainter: Promise<InferenceSession> | null = null;

const post = (msg: AiResponse, transfer: Transferable[] = []) => postMessage(msg, transfer);

function getSegmenter(id: number): Promise<ImageSegmentationPipeline> {
  segmenter ??= (async () => {
    const { pipeline } = await import('@huggingface/transformers');
    const seen = new Map<string, number>();
    const seg = await pipeline('background-removal', SEGMENT_MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p: { status: string; file?: string; progress?: number }) => {
        if (p.status === 'progress' && p.file && p.progress !== undefined) {
          const pct = Math.round(p.progress);
          if (seen.get(p.file) !== pct) {
            seen.set(p.file, pct);
            post({ id, type: 'status', text: `Downloading AI model… ${pct}%` });
          }
        }
      },
    });
    return seg as unknown as ImageSegmentationPipeline;
  })().catch(e => {
    segmenter = null;
    throw e;
  });
  return segmenter;
}

function getInpainter(id: number): Promise<InferenceSession> {
  inpainter ??= (async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
    const model = await fetchCached(INPAINT_MODEL_URL, pct => post({ id, type: 'status', text: `Downloading eraser model… ${pct}%` }));
    post({ id, type: 'status', text: 'Loading eraser model…' });
    return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  })().catch(e => {
    inpainter = null;
    throw e;
  });
  return inpainter;
}

async function fetchCached(url: string, onProgress: (pct: number) => void): Promise<Uint8Array> {
  const cache = 'caches' in self ? await caches.open('image-editor-models') : null;
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0, last = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    const pct = total ? Math.round((got / total) * 100) : 0;
    if (pct !== last) { last = pct; onProgress(pct); }
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  await cache?.put(url, new Response(buf));
  return buf;
}

async function segment(req: Extract<AiRequest, { type: 'segment' }>): Promise<Uint8ClampedArray> {
  const seg = await getSegmenter(req.id);
  post({ id: req.id, type: 'status', text: 'Finding the subject…' });
  const { RawImage } = await import('@huggingface/transformers');
  const image = new RawImage(req.rgba, req.width, req.height, 4);
  const [out] = (await seg(image)) as unknown as InstanceType<typeof RawImage>[];
  const n = req.width * req.height;
  const alpha = new Uint8ClampedArray(n);
  const ch = out.channels;
  for (let i = 0; i < n; i++) alpha[i] = out.data[i * ch + ch - 1];
  return alpha;
}

async function inpaint(req: Extract<AiRequest, { type: 'inpaint' }>): Promise<Uint8ClampedArray> {
  const session = await getInpainter(req.id);
  post({ id: req.id, type: 'status', text: 'Erasing…' });
  const ort = await import('onnxruntime-web');
  const { width: w, height: h, rgba, mask } = req;
  const n = w * h;
  const chw = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    chw[i] = rgba[i * 4];
    chw[n + i] = rgba[i * 4 + 1];
    chw[2 * n + i] = rgba[i * 4 + 2];
  }
  const result = await session.run({
    image: new ort.Tensor('uint8', chw, [1, 3, h, w]),
    mask: new ort.Tensor('uint8', mask, [1, 1, h, w]),
  });
  const out = result['result'].data as Uint8Array;
  const rgbaOut = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    rgbaOut[i * 4] = out[i];
    rgbaOut[i * 4 + 1] = out[n + i];
    rgbaOut[i * 4 + 2] = out[2 * n + i];
    rgbaOut[i * 4 + 3] = rgba[i * 4 + 3];
  }
  return rgbaOut;
}

addEventListener('message', async ({ data }: MessageEvent<AiRequest>) => {
  try {
    const out = data.type === 'segment' ? await segment(data) : await inpaint(data);
    post({ id: data.id, type: 'done', data: out }, [out.buffer]);
  } catch (e) {
    post({ id: data.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
});
