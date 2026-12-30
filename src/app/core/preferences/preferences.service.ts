import { Injectable, effect, inject, signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { toBackendError, unwrap } from '../supabase/backend-error';
import { UserPreferencesRow } from '../supabase/database.types';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';

export type PreferencesPatch = Partial<Omit<UserPreferencesRow, 'user_id' | 'updated_at'>>;

export const DEFAULT_PREFERENCES: Omit<UserPreferencesRow, 'user_id' | 'updated_at'> = {
  theme: 'system',
  export_format: 'image/png',
  export_quality: 92,
  autosave_seconds: 15,
  layout: {},
  shortcuts: {},
};

/** Cloud-synced editor preferences; loads on sign-in, falls back to defaults when signed out. */
@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private readonly client = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);
  private readonly _prefs = signal(DEFAULT_PREFERENCES);
  private readonly _loaded = signal(false);

  readonly prefs = this._prefs.asReadonly();
  readonly loaded = this._loaded.asReadonly();

  constructor() {
    effect(() => {
      const uid = this.auth.userId();
      if (uid) this.load(uid).catch(() => this._loaded.set(false));  // keep defaults when offline
      else { this._prefs.set(DEFAULT_PREFERENCES); this._loaded.set(false); }
    });
  }

  async update(patch: PreferencesPatch): Promise<void> {
    const uid = this.auth.requireUserId();
    const previous = this._prefs();
    this._prefs.set({ ...previous, ...patch });  // optimistic
    try {
      const row = unwrap(await requireClient(this.client).from('user_preferences')
        .update(patch).eq('user_id', uid).select('*').single());
      this._prefs.set(stripKeys(row as UserPreferencesRow));
    } catch (err) {
      this._prefs.set(previous);
      throw toBackendError(err);
    }
  }

  private async load(uid: string): Promise<void> {
    const db = requireClient(this.client);
    const { data, error } = await db.from('user_preferences').select('*').eq('user_id', uid).maybeSingle();
    if (error) throw toBackendError(error);
    // Users created before the sign-up trigger existed have no row yet.
    const row = data ?? unwrap(await db.from('user_preferences').insert({ user_id: uid }).select('*').single());
    if (this.auth.userId() !== uid) return;  // signed out / switched while loading
    this._prefs.set(stripKeys(row as UserPreferencesRow));
    this._loaded.set(true);
  }
}

function stripKeys({ user_id: _u, updated_at: _t, ...rest }: UserPreferencesRow) {
  return rest;
}
