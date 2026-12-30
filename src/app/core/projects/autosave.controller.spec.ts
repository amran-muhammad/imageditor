import { BackendError } from '../supabase/backend-error';
import { Json } from '../supabase/database.types';
import { AutosaveController, Scheduler } from './autosave.controller';

class FakeScheduler implements Scheduler {
  time = 0;
  private tasks: { id: number; at: number; fn: () => void }[] = [];
  private seq = 0;
  set(fn: () => void, ms: number) { const id = ++this.seq; this.tasks.push({ id, at: this.time + ms, fn }); return id; }
  clear(h: unknown) { this.tasks = this.tasks.filter(t => t.id !== h); }
  now() { return this.time; }
  get pending() { return this.tasks.length; }
  async advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const next = this.tasks.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.tasks = this.tasks.filter(t => t !== next);
      this.time = next.at;
      next.fn();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

const settle = () => new Promise<void>(r => setTimeout(r, 0));

// `unknown`, not Json: jasmine's deep matcher types recurse forever on Json.
interface Call { doc: unknown; base: number; resolve(rev: number): void; reject(e: unknown): void; }

function setup(extra: { checkpoint?: () => Promise<void>; checkpointMs?: number } = {}) {
  const sched = new FakeScheduler();
  const calls: Call[] = [];
  const ctrl = new AutosaveController({
    initialRevision: 1,
    delayMs: 1000,
    scheduler: sched,
    save: (doc, base) => new Promise<number>((resolve, reject) => calls.push({ doc, base, resolve, reject })),
    ...extra,
  });
  return { sched, calls, ctrl };
}

describe('AutosaveController', () => {
  it('debounces rapid changes into one save of the latest document', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(500);
    ctrl.markDirty({ v: 2 });
    await sched.advance(999);
    expect(calls.length).toBe(0);
    expect(ctrl.status()).toBe('dirty');

    await sched.advance(1);
    expect(calls.length).toBe(1);
    expect(calls[0].doc).toEqual({ v: 2 });
    expect(calls[0].base).toBe(1);
    expect(ctrl.status()).toBe('saving');

    calls[0].resolve(2);
    await settle();
    expect(ctrl.status()).toBe('saved');
    expect(ctrl.revision()).toBe(2);
    expect(ctrl.lastSavedAt()).toBe(1500);
    expect(ctrl.hasUnsavedChanges).toBeFalse();
  });

  it('never runs two saves at once and saves edits made during a save afterwards', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    ctrl.markDirty({ v: 2 });
    await sched.advance(1000);
    expect(calls.length).toBe(1);

    calls[0].resolve(2);
    await settle();
    expect(ctrl.status()).toBe('dirty');
    await sched.advance(1000);
    expect(calls.length).toBe(2);
    expect(calls[1]).toEqual(jasmine.objectContaining({ doc: { v: 2 }, base: 2 }));
  });

  it('stops on a revision conflict, keeps the local copy, and resolves by overwriting', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].reject({ code: 'P0001', message: 'revision_conflict' });
    await settle();

    expect(ctrl.status()).toBe('conflict');
    expect(ctrl.lastError()?.code).toBe('conflict');
    expect(ctrl.hasUnsavedChanges).toBeTrue();
    ctrl.markDirty({ v: 2 });
    await sched.advance(10_000);
    expect(calls.length).toBe(1);

    const done = ctrl.resolveConflict(7, true);
    await settle();
    expect(calls[1]).toEqual(jasmine.objectContaining({ doc: { v: 2 }, base: 7 }));
    calls[1].resolve(8);
    await done;
    expect(ctrl.status()).toBe('saved');
    expect(ctrl.revision()).toBe(8);
  });

  it('resolves a conflict by discarding local changes', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].reject({ code: 'P0001', message: 'revision_conflict' });
    await settle();

    await ctrl.resolveConflict(5, false);
    expect(calls.length).toBe(1);
    expect(ctrl.status()).toBe('saved');
    expect(ctrl.revision()).toBe(5);
    expect(ctrl.hasUnsavedChanges).toBeFalse();
  });

  it('goes offline on network errors and retries with backoff', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].reject(new TypeError('Failed to fetch'));
    await settle();
    expect(ctrl.status()).toBe('offline');

    await sched.advance(1000);
    expect(calls.length).toBe(2);
    calls[1].reject(new TypeError('Failed to fetch'));
    await settle();

    await sched.advance(1999);
    expect(calls.length).toBe(2);   // backoff doubled to 2 s
    await sched.advance(1);
    expect(calls.length).toBe(3);
    calls[2].resolve(2);
    await settle();
    expect(ctrl.status()).toBe('saved');
  });

  it('prefers newer edits over the copy that failed to save', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    ctrl.markDirty({ v: 2 });
    calls[0].reject(new TypeError('Failed to fetch'));
    await settle();
    await sched.advance(1000);
    expect(calls[1].doc).toEqual({ v: 2 });
  });

  it('does not retry permission errors', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].reject({ code: '42501', message: 'permission denied' });
    await settle();
    expect(ctrl.status()).toBe('error');
    await sched.advance(60_000);
    expect(calls.length).toBe(1);
  });

  it('retryNow() retries immediately after coming back online', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].reject(new TypeError('Failed to fetch'));
    await settle();
    ctrl.retryNow();
    await sched.advance(0);
    expect(calls.length).toBe(2);
  });

  it('flush() saves immediately without waiting for the debounce', async () => {
    const { calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    const done = ctrl.flush();
    await settle();
    expect(calls.length).toBe(1);
    calls[0].resolve(2);
    await done;
    expect(ctrl.status()).toBe('saved');
  });

  it('creates a checkpoint at most once per checkpoint interval', async () => {
    const checkpoint = jasmine.createSpy('checkpoint').and.resolveTo(undefined);
    const { sched, calls, ctrl } = setup({ checkpoint, checkpointMs: 10_000 });

    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].resolve(2);
    await settle();
    expect(checkpoint).not.toHaveBeenCalled();

    await sched.advance(9000);
    ctrl.markDirty({ v: 2 });
    await sched.advance(1000);
    calls[1].resolve(3);
    await settle();
    expect(checkpoint).toHaveBeenCalledTimes(1);

    ctrl.markDirty({ v: 3 });
    await sched.advance(1000);
    calls[2].resolve(4);
    await settle();
    expect(checkpoint).toHaveBeenCalledTimes(1);
  });

  it('a failing checkpoint does not mark the save as failed', async () => {
    const checkpoint = jasmine.createSpy('checkpoint').and.rejectWith(new BackendError('forbidden', 'no'));
    const { sched, calls, ctrl } = setup({ checkpoint, checkpointMs: 1 });
    ctrl.markDirty({ v: 1 });
    await sched.advance(1000);
    calls[0].resolve(2);
    await settle();
    expect(ctrl.status()).toBe('saved');
    expect(ctrl.lastError()?.code).toBe('forbidden');
  });

  it('dispose() cancels pending work', async () => {
    const { sched, calls, ctrl } = setup();
    ctrl.markDirty({ v: 1 });
    ctrl.dispose();
    await sched.advance(5000);
    expect(calls.length).toBe(0);
    expect(sched.pending).toBe(0);
  });
});
