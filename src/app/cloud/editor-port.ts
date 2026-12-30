import type { AppComponent } from '../app.component';
import type { ImageDoc } from '../models/editor.models';

/**
 * The slice of the editor that cloud sync relies on: its existing public
 * members. Sync talks to the editor only through this port, so the editor
 * component needs no cloud code of its own.
 */
export interface EditorPort {
  docs: ImageDoc[];
  readonly doc: ImageDoc | undefined;
  readonly busy: boolean;
  addFiles(files: File[]): void;
  selectDoc(i: number): void;
  toast(text: string, kind?: 'info' | 'error' | 'success'): void;
}

// Compile-time check that the editor still satisfies the port (type-only import: no runtime cycle).
type AssertEditor<T extends EditorPort> = T;
export type EditorComponentPort = AssertEditor<AppComponent>;

export function isEditorPort(x: unknown): x is EditorPort {
  const e = x as Partial<EditorPort> | null;
  return !!e && Array.isArray(e.docs) && typeof e.addFiles === 'function' && typeof e.selectDoc === 'function';
}
