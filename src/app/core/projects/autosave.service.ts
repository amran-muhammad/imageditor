import { DestroyRef, Injectable, inject } from '@angular/core';
import { BackendError } from '../supabase/backend-error';
import { Json } from '../supabase/database.types';
import { PreferencesService } from '../preferences/preferences.service';
import { AutosaveController } from './autosave.controller';
import { ProjectRepository } from './project.repository';

const CHECKPOINT_MS = 5 * 60_000;

/**
 * Creates one AutosaveController per open project, wired to the repository,
 * the user's autosave interval, connectivity and page lifecycle.
 */
@Injectable({ providedIn: 'root' })
export class AutosaveService {
  private readonly repo = inject(ProjectRepository);
  private readonly prefs = inject(PreferencesService);
  private readonly controllers = new Map<string, AutosaveController>();

  constructor() {
    const onOnline = () => this.controllers.forEach(c => c.retryNow());
    const onHide = () => { if (document.visibilityState === 'hidden') this.flushAll(); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if ([...this.controllers.values()].some(c => c.hasUnsavedChanges)) {
        this.flushAll();
        e.preventDefault();
      }
    };
    addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onHide);
    addEventListener('beforeunload', onBeforeUnload);
    inject(DestroyRef).onDestroy(() => {
      removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHide);
      removeEventListener('beforeunload', onBeforeUnload);
      this.controllers.forEach(c => c.dispose());
    });
  }

  open(projectId: string, revision: number): AutosaveController {
    this.close(projectId);
    const ctrl = new AutosaveController({
      initialRevision: revision,
      delayMs: this.prefs.prefs().autosave_seconds * 1000,
      checkpointMs: CHECKPOINT_MS,
      save: (doc: Json, base: number) => this.repo.save(projectId, doc, base),
      checkpoint: () => this.repo.createVersion(projectId, null, 'autosave').then(() => undefined),
    });
    this.controllers.set(projectId, ctrl);
    return ctrl;
  }

  get(projectId: string): AutosaveController | undefined {
    return this.controllers.get(projectId);
  }

  /** Flushes pending changes, then stops autosaving the project. */
  async close(projectId: string): Promise<void> {
    const ctrl = this.controllers.get(projectId);
    if (!ctrl) return;
    this.controllers.delete(projectId);
    await ctrl.flush().catch(() => undefined);
    ctrl.dispose();
  }

  /** Cloud save: persist local changes, then snapshot a named version. */
  async cloudSave(projectId: string, label: string | null = null) {
    const ctrl = this.controllers.get(projectId);
    if (ctrl) {
      await ctrl.flush();
      // Never snapshot the server copy while local edits failed to reach it.
      if (ctrl.hasUnsavedChanges) {
        throw ctrl.lastError() ?? new BackendError('unknown', 'Local changes could not be saved.');
      }
    }
    return this.repo.createVersion(projectId, label, 'manual');
  }

  private flushAll(): void {
    this.controllers.forEach(c => void c.flush());
  }
}
