import { Signal, WritableSignal, signal } from '@angular/core';
import { BackendError, toBackendError } from '../supabase/backend-error';
import { Json } from '../supabase/database.types';

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'offline' | 'error';

export interface Scheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  now(): number;
}

export const browserScheduler: Scheduler = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: h => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export interface AutosaveOptions {
  /** Saves `doc` on top of `baseRevision`; resolves to the new revision. */
  save(doc: Json, baseRevision: number): Promise<number>;
  /** Optional history checkpoint, called at most every `checkpointMs` after a save. */
  checkpoint?(): Promise<void>;
  initialRevision: number;
  delayMs: number;
  checkpointMs?: number;
  maxRetryMs?: number;
  scheduler?: Scheduler;
}

/**
 * Debounced, single-flight autosave for one project.
 * - Changes made while a save is running are saved right after it.
 * - A stale revision stops autosave with status 'conflict' and keeps the local copy.
 * - Network/server failures retry with exponential backoff, keeping the local copy.
 */
export class AutosaveController {
  private readonly _status = signal<SaveStatus>('idle');
  private readonly _revision: WritableSignal<number>;
  private readonly _lastSavedAt = signal<number | null>(null);
  private readonly _lastError = signal<BackendError | null>(null);

  readonly status = this._status.asReadonly();
  readonly revision: Signal<number>;
  readonly lastSavedAt = this._lastSavedAt.asReadonly();
  readonly lastError = this._lastError.asReadonly();

  private readonly sched: Scheduler;
  private pending: Json | undefined;
  private timer: unknown = null;
  private inFlight: Promise<void> | null = null;
  private lastCheckpointAt: number;
  private retryMs: number;
  private disposed = false;

  constructor(private readonly opts: AutosaveOptions) {
    this.sched = opts.scheduler ?? browserScheduler;
    this._revision = signal(opts.initialRevision);
    this.revision = this._revision.asReadonly();
    this.lastCheckpointAt = this.sched.now();
    this.retryMs = opts.delayMs;
  }

  get hasUnsavedChanges(): boolean { return this.pending !== undefined || this.inFlight !== null; }

  /** Record the latest document; it is saved after `delayMs` of quiet. */
  markDirty(doc: Json): void {
    if (this.disposed) return;
    this.pending = doc;
    if (this._status() === 'conflict') return;
    if (!this.inFlight) this._status.set('dirty');
    this.schedule(this.opts.delayMs);
  }

  /** Save immediately (e.g. before a cloud save, on tab hide). */
  async flush(): Promise<void> {
    this.cancelTimer();
    while (!this.disposed && this._status() !== 'conflict' && (this.inFlight || this.pending !== undefined)) {
      if (this.inFlight) await this.inFlight;
      else await this.run();
      if (this._status() === 'offline' || this._status() === 'error') return;
    }
  }

  /**
   * After a conflict: `keepLocal` overwrites the server with the local copy
   * on top of `serverRevision`; otherwise the local changes are dropped.
   */
  async resolveConflict(serverRevision: number, keepLocal: boolean): Promise<void> {
    this._revision.set(serverRevision);
    this._lastError.set(null);
    if (!keepLocal) this.pending = undefined;
    this._status.set(this.pending === undefined ? 'saved' : 'dirty');
    await this.flush();
  }

  /** Network came back: retry right away. */
  retryNow(): void {
    if (this.pending !== undefined && (this._status() === 'offline' || this._status() === 'error')) this.schedule(0);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
  }

  private schedule(ms: number): void {
    this.cancelTimer();
    this.timer = this.sched.set(() => { this.timer = null; void this.run(); }, ms);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.sched.clear(this.timer);
    this.timer = null;
  }

  private run(): Promise<void> {
    if (this.inFlight || this.pending === undefined || this.disposed) return this.inFlight ?? Promise.resolve();
    this.cancelTimer();
    const doc = this.pending;
    this.pending = undefined;
    this._status.set('saving');
    this.inFlight = this.saveOnce(doc).finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  private async saveOnce(doc: Json): Promise<void> {
    try {
      const rev = await this.opts.save(doc, this._revision());
      this._revision.set(rev);
      this._lastSavedAt.set(this.sched.now());
      this._lastError.set(null);
      this.retryMs = this.opts.delayMs;
      if (this.disposed) return;
      if (this.pending !== undefined) {
        this._status.set('dirty');
        this.schedule(this.opts.delayMs);
      } else {
        this._status.set('saved');
      }
      await this.maybeCheckpoint();
    } catch (raw) {
      const err = toBackendError(raw);
      this._lastError.set(err);
      if (this.pending === undefined) this.pending = doc; // newer edits win over the failed copy
      if (this.disposed) return;
      if (err.code === 'conflict') {
        this._status.set('conflict');
        return;
      }
      this._status.set(err.code === 'network' ? 'offline' : 'error');
      if (err.code === 'forbidden' || err.code === 'not_found' || err.code === 'invalid') return;
      this.schedule(this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, this.opts.maxRetryMs ?? 60_000);
    }
  }

  private async maybeCheckpoint(): Promise<void> {
    const every = this.opts.checkpointMs;
    if (!this.opts.checkpoint || !every || this.sched.now() - this.lastCheckpointAt < every) return;
    this.lastCheckpointAt = this.sched.now();
    try {
      await this.opts.checkpoint();
    } catch (raw) {
      this._lastError.set(toBackendError(raw)); // history is best-effort; saving already succeeded
    }
  }
}
