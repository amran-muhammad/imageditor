import { Adjust, Frame, Pro } from '../image-ops';

// ─── Primitive types ─────────────────────────────────────────────────────────

export type Mode =
  | 'select' | 'hand' | 'crop' | 'brush' | 'shape' | 'mosaic'
  | 'text' | 'sticker' | 'erase' | 'adjust' | 'filters' | 'ai' | 'frames';

export type Tool = 'none' | 'hand' | 'crop' | 'draw' | 'text' | 'sticker' | 'shape' | 'mosaic' | 'erase';
export type ShapeKind = 'rect' | 'ellipse' | 'arrow' | 'line';
export type BgMode = 'transparent' | 'white' | 'color' | 'blur';
export type Format = 'image/png' | 'image/jpeg' | 'image/webp';
export type Blend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'darken' | 'lighten' | 'difference';
export type AssetTab = 'images' | 'stickers' | 'shapes' | 'frames' | 'filters';

// ─── Geometry ─────────────────────────────────────────────────────────────────

export interface Pt { x: number; y: number; }
export interface Rect { x: number; y: number; w: number; h: number; }

// ─── Layers ───────────────────────────────────────────────────────────────────

export interface Stroke { size: number; points: Pt[]; }

export interface LayerBase {
  id: number;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: Blend;
}

export interface StrokeLayer extends LayerBase {
  kind: 'draw' | 'pixelate' | 'blur';
  color: string;
  size: number;
  points: Pt[];
}

export interface LabelLayer extends LayerBase {
  kind: 'text' | 'sticker';
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
}

export interface ShapeLayer extends LayerBase {
  kind: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  fill: boolean;
}

export type Layer = StrokeLayer | LabelLayer | ShapeLayer;

// ─── Type guards ──────────────────────────────────────────────────────────────

export const isLabel = (l: Layer): l is LabelLayer =>
  l.kind === 'text' || l.kind === 'sticker';

export const isStroke = (l: Layer): l is StrokeLayer =>
  l.kind === 'draw' || l.kind === 'pixelate' || l.kind === 'blur';

// ─── Document / state ─────────────────────────────────────────────────────────

export interface EditState {
  src: string;
  label: string;
  adjust: Adjust;
  pro: Pro;
  preset: string;
  rotate: number;
  flipH: number;
  flipV: number;
  scale: number;
  layers: Layer[];
  nextLayerId: number;
  frame: Frame;
}

export interface ImageDoc {
  id: number;
  name: string;
  size: number;
  originalSrc: string;
  state: EditState;
  past: EditState[];
  future: EditState[];
}

// ─── UI helpers ───────────────────────────────────────────────────────────────

export interface MenuItem {
  label?: string;
  icon?: string;
  shortcut?: string;
  action?: () => void;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  sep?: boolean;
  header?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

// ─── Lookup maps ──────────────────────────────────────────────────────────────

export const MODE_TOOL: Record<Mode, Tool> = {
  select: 'none', hand: 'hand', crop: 'crop', brush: 'draw', shape: 'shape',
  mosaic: 'mosaic', text: 'text', sticker: 'sticker', erase: 'erase',
  adjust: 'none', filters: 'none', ai: 'none', frames: 'none',
};

export const KIND_NAME: Record<Layer['kind'], string> = {
  draw: 'Brush', pixelate: 'Pixelate', blur: 'Blur', text: 'Text',
  sticker: 'Sticker', rect: 'Rectangle', ellipse: 'Ellipse',
  arrow: 'Arrow', line: 'Line',
};

// ─── Constants ────────────────────────────────────────────────────────────────

export const MAX_HISTORY = 60;
export const MAX_OUTPUT_PX = 10000;
export const PREVIEW_MAX_PX = 1600;
export const INTERACTIVE_MAX_PX = 900;
export const THUMB_PX = 160;
export const VIRTUAL_LAYERS_AT = 40;
export const LAYER_ROW_PX = 37;
