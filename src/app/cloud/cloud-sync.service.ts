import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { AutosaveController, SaveStatus } from '../core/projects/autosave.controller';
import { AutosaveService } from '../core/projects/autosave.service';
import { ProjectRepository, VersionSummary } from '../core/projects/project.repository';
import { StorageService } from '../core/storage/storage.service';
import { BackendError, toBackendError } from '../core/supabase/backend-error';
import type { ImageDoc } from '../models/editor.models';
import { asJson, fingerprint, parseCloudDocument, toCloudDocument } from './cloud-document';
import { EditorPort } from './editor-port';

interface Tracked {
  projectId: string;
  docId: number;
  title: string;
  sourcePath: string;
  /** Editor blob: URL -> Storage path, so each image is uploaded once. */
  paths: Map<string, string>;
  lastFingerprint: string;
  ctrl: AutosaveController;
  uploading: boolean;
}

const TICK_MS = 500;
const CHECK_EVERY = 3;   // change detection every 1.5 s
const MAX_DIM = 10000;

/**
 * Connects open editor documents to cloud projects. The editor keeps owning its
 * documents; this service polls them through EditorPort, uploads new image
 * sources, and feeds changes to one AutosaveController per project.
 */
@Injectable({ providedIn: 'root' })
export class CloudSyncService {
  private readonly auth = inject(AuthService);
  private readonly repo = inject(ProjectRepository);
  private readonly storage = inject(StorageService);
  private readonly autosave = inject(AutosaveService);
  private readonly router = inject(Router);

  private editor: EditorPort | null = null;
  private readonly tracked = new Map<number, Tracked>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticks = 0;

  private readonly _currentDocId = signal<number | null>(null);
  private readonly _currentTracked = signal<Tracked | null>(null);
  private readonly _working = signal<string | null>(null);

  readonly available = this.auth.available;
  readonly hasDoc = computed(() => this._currentDocId() !== null);
  /** Null when the current image is local only (not a cloud project). */
  readonly projectId = computed(() => this._currentTracked()?.projectId ?? null);
  readonly status = computed<SaveStatus | 'local' | null>(() => {
    if (this._currentDocId() === null) return null;
    return this._currentTracked()?.ctrl.status() ?? 'local';
  });
  readonly lastSavedAt = computed(() => this._currentTracked()?.ctrl.lastSavedAt() ?? null);
  readonly lastError = computed(() => this._currentTracked()?.ctrl.lastError() ?? null);
  /** Label of a long-running action ("Saving to cloud…"), or null. */
  readonly working = this._working.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopTimer());
  }

  attach(editor: EditorPort): void {
    this.editor = editor;
    this.stopTimer();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  async detach(): Promise<void> {
    this.stopTimer();
    this.editor = null;
    const all = [...this.tracked.values()];
    this.tracked.clear();
    this._currentDocId.set(null);
    this._currentTracked.set(null);
    await Promise.all(all.map(t => this.autosave.close(t.projectId)));
  }

  private pendingImport: File | null = null;

  /** Projects page -> editor hand-off: the next editor visit opens `file` and saves it as a new project. */
  queueImport(file: File): void {
    this.pendingImport = file;
  }

  /** Called once the editor is showing; consumes a queued import. */
  async consumeImport(): Promise<void> {
    const file = this.pendingImport;
    if (!file || !this.editor) return;
    this.pendingImport = null;
    this.editor.addFiles([file]);
    await this.saveCurrentToCloud();
  }

  /** Open images with edits that exist only in this tab. */
  hasLocalOnlyEdits(): boolean {
    return !!this.editor?.docs.some(d => !this.tracked.has(d.id) && d.past.length > 0);
  }

  // ------------------------------------------------------------- open

  async openProject(projectId: string): Promise<void> {
    const ed = this.requireEditor();
    const existing = [...this.tracked.values()].find(t => t.projectId === projectId);
    if (existing) {
      const i = ed.docs.findIndex(d => d.id === existing.docId);
      if (i >= 0) ed.selectDoc(i);
      return;
    }
    await this.run('Opening project…', async () => {
      const project = await this.repo.get(projectId);
      const doc = parseCloudDocument(project.document, projectId);
      if (!doc) throw new BackendError('invalid', 'This project has no saved image yet.');
      const [current, original] = await Promise.all([
        this.storage.download(doc.state.src),
        doc.source === doc.state.src ? Promise.resolve(null) : this.storage.download(doc.source),
      ]);

      ed.addFiles([new File([current], project.title, { type: current.type || 'image/png' })]);
      const index = ed.docs.length - 1;
      const d = ed.docs[index];
      const currentUrl = d.state.src;
      const originalUrl = original ? URL.createObjectURL(original) : currentUrl;
      d.name = project.title;
      d.originalSrc = originalUrl;
      d.state = { ...structuredClone(doc.state), src: currentUrl };
      ed.selectDoc(index);

      const paths = new Map([[currentUrl, doc.state.src], [originalUrl, doc.source]]);
      this.track(d, {
        projectId, title: project.title, sourcePath: doc.source, paths,
        lastFingerprint: fingerprint(toCloudDocument(project.title, doc.source, d.state, doc.state.src)),
        revision: project.revision,
      });
    });
  }

  // ------------------------------------------------- save a local image

  /** Turns the current local image into a cloud project. Returns the project id. */
  async saveCurrentToCloud(): Promise<string | null> {
    const ed = this.requireEditor();
    const d = ed.doc;
    if (!d || this.tracked.has(d.id)) return this._currentTracked()?.projectId ?? null;
    this.auth.requireUserId();

    return this.run('Saving to cloud…', async () => {
      const currentBlob = await fetchBlob(d.state.src);
      const originalBlob = d.originalSrc === d.state.src ? currentBlob : await fetchBlob(d.originalSrc);
      const dims = await imageSize(currentBlob);
      const title = (d.name.replace(/\.[^.]+$/, '') || 'Untitled').slice(0, 120);
      const project = await this.repo.create({
        title, width: clampDim(dims.width), height: clampDim(dims.height),
      });

      try {
        const current = await this.storage.uploadProjectAsset(project.id, currentBlob, dims);
        const source = originalBlob === currentBlob
          ? current
          : await this.storage.uploadProjectAsset(project.id, originalBlob, await imageSize(originalBlob));
        const cloud = toCloudDocument(title, source.path, d.state, current.path);
        const revision = await this.repo.save(project.id, asJson(cloud), project.revision);
        await this.refreshThumbnail(project.id, currentBlob);

        this.track(d, {
          projectId: project.id, title, sourcePath: source.path,
          paths: new Map([[d.state.src, current.path], [d.originalSrc, source.path]]),
          lastFingerprint: fingerprint(cloud), revision,
        });
        void this.router.navigate(['/editor'], { queryParams: { project: project.id }, replaceUrl: true });
        return project.id;
      } catch (err) {
        await this.storage.removeAllProjectFiles(project.id).catch(() => undefined);
        await this.repo.deletePermanently(project.id).catch(() => undefined);
        throw err;
      }
    });
  }

  // ------------------------------------------------------- versions

  async saveVersion(label: string | null): Promise<void> {
    const t = this.requireTracked();
    await this.run('Saving version…', async () => {
      await this.check(t);
      await this.autosave.cloudSave(t.projectId, label?.trim() || null);
      const d = this.docOf(t);
      if (d) await this.refreshThumbnail(t.projectId, await fetchBlob(d.state.src));
    });
    this.editor?.toast('Version saved.', 'success');
  }

  listVersions(): Promise<VersionSummary[]> {
    return this.repo.listVersions(this.requireTracked().projectId);
  }

  async restoreVersion(versionId: string): Promise<void> {
    const t = this.requireTracked();
    await this.run('Restoring version…', async () => {
      await t.ctrl.flush();
      await this.repo.restoreVersion(versionId);
      await this.reload(t);
    });
    this.editor?.toast('Version restored. Your previous state was kept as a version.', 'success');
  }

  // ------------------------------------------------------- conflicts

  /** After a conflict: keep this tab's edits (overwrite) or load the cloud copy. */
  async resolveConflict(keepMine: boolean): Promise<void> {
    const t = this.requireTracked();
    await this.run(keepMine ? 'Overwriting cloud copy…' : 'Loading cloud copy…', async () => {
      if (keepMine) {
        const project = await this.repo.get(t.projectId);
        await t.ctrl.resolveConflict(project.revision, true);
      } else {
        await this.reload(t);
      }
    });
  }

  retry(): void {
    this._currentTracked()?.ctrl.retryNow();
  }

  // -------------------------------------------------------- internals

  private tick(): void {
    const ed = this.editor;
    if (!ed) return;
    const id = ed.doc?.id ?? null;
    if (id !== this._currentDocId()) {
      this._currentDocId.set(id);
      this._currentTracked.set(id === null ? null : this.tracked.get(id) ?? null);
    }
    for (const t of [...this.tracked.values()]) {
      if (!ed.docs.some(d => d.id === t.docId)) this.untrack(t);
    }
    if (++this.ticks % CHECK_EVERY === 0) {
      for (const t of this.tracked.values()) void this.check(t).catch(() => undefined);
    }
  }

  /** Uploads a new image source if needed and hands changed documents to autosave. */
  private async check(t: Tracked): Promise<void> {
    const d = this.docOf(t);
    if (!d || t.uploading || this.editor?.busy) return;
    let path = t.paths.get(d.state.src);
    if (!path) {
      t.uploading = true;
      try {
        const blob = await fetchBlob(d.state.src);
        path = (await this.storage.uploadProjectAsset(t.projectId, blob, await imageSize(blob))).path;
        t.paths.set(d.state.src, path);
      } catch (err) {
        this.editor?.toast(`Cloud save: could not upload the image (${toBackendError(err).message}).`, 'error');
        return;
      } finally {
        t.uploading = false;
      }
    }
    const cloud = toCloudDocument(t.title, t.sourcePath, d.state, path);
    const fp = fingerprint(cloud);
    if (fp === t.lastFingerprint) return;
    t.lastFingerprint = fp;
    t.ctrl.markDirty(asJson(cloud));
  }

  /** Replaces the editor's copy with the server copy. */
  private async reload(t: Tracked): Promise<void> {
    const ed = this.requireEditor();
    const project = await this.repo.get(t.projectId);
    const doc = parseCloudDocument(project.document, t.projectId);
    const d = this.docOf(t);
    if (!doc || !d) throw new BackendError('invalid', 'The cloud copy could not be read.');
    const url = await this.urlFor(t, doc.state.src);
    d.state = { ...structuredClone(doc.state), src: url };
    t.lastFingerprint = fingerprint(toCloudDocument(t.title, t.sourcePath, d.state, doc.state.src));
    await t.ctrl.resolveConflict(project.revision, false);
    const i = ed.docs.indexOf(d);
    if (i >= 0) ed.selectDoc(i);
  }

  private async urlFor(t: Tracked, path: string): Promise<string> {
    const live = new Set(this.editor?.docs.flatMap(d => [d.originalSrc, d.state.src, ...d.past.map(s => s.src), ...d.future.map(s => s.src)]));
    for (const [url, p] of t.paths) if (p === path && live.has(url)) return url;
    const url = URL.createObjectURL(await this.storage.download(path));
    t.paths.set(url, path);
    return url;
  }

  private track(d: ImageDoc, x: { projectId: string; title: string; sourcePath: string; paths: Map<string, string>; lastFingerprint: string; revision: number }): void {
    const t: Tracked = {
      projectId: x.projectId, docId: d.id, title: x.title, sourcePath: x.sourcePath, paths: x.paths,
      lastFingerprint: x.lastFingerprint, ctrl: this.autosave.open(x.projectId, x.revision), uploading: false,
    };
    this.tracked.set(d.id, t);
    if (this.editor?.doc?.id === d.id) {
      this._currentDocId.set(d.id);
      this._currentTracked.set(t);
    }
  }

  private untrack(t: Tracked): void {
    this.tracked.delete(t.docId);
    if (this._currentTracked() === t) this._currentTracked.set(null);
    void this.autosave.close(t.projectId);
  }

  private async refreshThumbnail(projectId: string, image: Blob): Promise<void> {
    try {
      const bmp = await createImageBitmap(image, { resizeWidth: 480, resizeQuality: 'medium' });
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const webp = await new Promise<Blob | null>(r => c.toBlob(r, 'image/webp', 0.8));
      if (!webp) return;
      const path = await this.storage.uploadProjectThumbnail(projectId, webp);
      await this.repo.setThumbnail(projectId, path);
    } catch {
      /* thumbnails are cosmetic */
    }
  }

  private docOf(t: Tracked): ImageDoc | undefined {
    return this.editor?.docs.find(d => d.id === t.docId);
  }

  private requireEditor(): EditorPort {
    if (!this.editor) throw new BackendError('unknown', 'The editor is not open.');
    return this.editor;
  }

  private requireTracked(): Tracked {
    const t = this._currentTracked();
    if (!t) throw new BackendError('invalid', 'This image is not saved to the cloud yet.');
    return t;
  }

  private async run<T>(label: string, fn: () => Promise<T>): Promise<T> {
    if (this._working()) throw new BackendError('invalid', 'Another cloud action is still running.');
    this._working.set(label);
    try {
      return await fn();
    } catch (err) {
      const e = toBackendError(err);
      this.editor?.toast(e.message, 'error');
      throw e;
    } finally {
      this._working.set(null);
    }
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

async function fetchBlob(url: string): Promise<Blob> {
  const blob = await (await fetch(url)).blob();
  return blob.type ? blob : new Blob([blob], { type: 'image/png' });
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

function clampDim(n: number): number {
  return Math.max(1, Math.min(MAX_DIM, Math.round(n)));
}
