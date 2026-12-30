import type { EditState } from '../models/editor.models';
import type { Json } from '../core/supabase/database.types';

export const CLOUD_FORMAT = 'easy-image-editor';
export const CLOUD_VERSION = 1;

/**
 * What projects.document stores. Image sources are Storage paths inside the
 * project folder (never blob: or data: URLs), so the row stays small.
 */
export interface CloudDocument {
  format: typeof CLOUD_FORMAT;
  version: typeof CLOUD_VERSION;
  name: string;
  /** Original upload; "Reset all" goes back to it. */
  source: string;
  /** Current edit state; `src` is a Storage path. */
  state: EditState;
}

/** Builds the stored document from an editor state, mapping its image URLs to Storage paths. */
export function toCloudDocument(name: string, sourcePath: string, state: EditState, srcPath: string): CloudDocument {
  const { src: _ignored, ...rest } = state;
  return { format: CLOUD_FORMAT, version: CLOUD_VERSION, name, source: sourcePath, state: { ...structuredClone(rest), src: srcPath } };
}

/** Stable string used to detect changes between autosaves. */
export function fingerprint(doc: CloudDocument): string {
  return JSON.stringify(doc);
}

export function asJson(doc: CloudDocument): Json {
  return doc as unknown as Json;
}

/**
 * Reads projects.document. Returns null for an empty or unknown document
 * (e.g. a project whose first save never finished).
 */
export function parseCloudDocument(raw: Json | null | undefined, projectId: string): CloudDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (d['format'] !== CLOUD_FORMAT || d['version'] !== CLOUD_VERSION) return null;
  const state = d['state'] as Record<string, unknown> | undefined;
  if (typeof d['source'] !== 'string' || !state || typeof state['src'] !== 'string') return null;
  if (!inProject(d['source'], projectId) || !inProject(state['src'], projectId)) return null;
  if (!Array.isArray(state['layers'])) return null;
  return raw as unknown as CloudDocument;
}

function inProject(path: string, projectId: string): boolean {
  return path.startsWith(`${projectId}/`) && !path.includes('..');
}
