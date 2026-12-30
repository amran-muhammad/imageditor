import { Injectable, Signal, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../auth/auth.service';
import { ProjectRow, ProjectVersionRow } from '../supabase/database.types';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';

export interface PresenceState {
  userId: string;
  name: string;
  color: string;
  cursor?: { x: number; y: number } | null;
  selectedLayerId?: number | null;
}

export type ChannelStatus = 'connecting' | 'joined' | 'error' | 'closed';

export interface ProjectChannelHandlers {
  /** Someone saved: compare `revision` with the local one and reload if newer. */
  onProjectSaved?(row: Pick<ProjectRow, 'id' | 'revision' | 'last_saved_by' | 'updated_at'>): void;
  onVersionCreated?(row: ProjectVersionRow): void;
  /** High-frequency editor events from other editors (e.g. live layer moves). */
  onBroadcast?(event: string, payload: unknown): void;
}

export interface ProjectChannel {
  readonly status: Signal<ChannelStatus>;
  readonly peers: Signal<PresenceState[]>;
  updatePresence(patch: Partial<Omit<PresenceState, 'userId'>>): void;
  broadcast(event: string, payload: unknown): void;
  leave(): Promise<void>;
}

const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];

export function colorFor(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/** Joins the private `project:{id}` channel (authorized by RLS on realtime.messages). */
@Injectable({ providedIn: 'root' })
export class ProjectChannelService {
  private readonly client = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);

  join(projectId: string, displayName: string, handlers: ProjectChannelHandlers = {}): ProjectChannel {
    const db = requireClient(this.client);
    const userId = this.auth.requireUserId();
    const status = signal<ChannelStatus>('connecting');
    const peers = signal<PresenceState[]>([]);
    let me: PresenceState = { userId, name: displayName, color: colorFor(userId), cursor: null, selectedLayerId: null };

    const channel: RealtimeChannel = db.channel(`project:${projectId}`, {
      config: { private: true, presence: { key: userId }, broadcast: { self: false } },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresenceState>();
        peers.set(Object.entries(state)
          .filter(([key]) => key !== userId)
          .map(([, metas]) => metas[metas.length - 1]));
      })
      .on('broadcast', { event: '*' }, msg => handlers.onBroadcast?.(msg.event, msg['payload']))
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'projects', filter: `id=eq.${projectId}` },
        p => handlers.onProjectSaved?.(p.new as ProjectRow))
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'project_versions', filter: `project_id=eq.${projectId}` },
        p => handlers.onVersionCreated?.(p.new as ProjectVersionRow))
      .subscribe(s => {
        if (s === 'SUBSCRIBED') { status.set('joined'); void channel.track(me); }
        else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') status.set('error');
        else if (s === 'CLOSED') status.set('closed');
      });

    // Cursor moves can fire at 60 Hz; send at most ~20 presence updates/s.
    let presenceTimer: ReturnType<typeof setTimeout> | null = null;

    return {
      status: status.asReadonly(),
      peers: peers.asReadonly(),
      updatePresence(patch) {
        me = { ...me, ...patch };
        if (presenceTimer || status() !== 'joined') return;
        presenceTimer = setTimeout(() => { presenceTimer = null; void channel.track(me); }, 50);
      },
      broadcast(event, payload) {
        if (status() === 'joined') void channel.send({ type: 'broadcast', event, payload });
      },
      async leave() {
        if (presenceTimer) clearTimeout(presenceTimer);
        await db.removeChannel(channel);
        status.set('closed');
      },
    };
  }
}
