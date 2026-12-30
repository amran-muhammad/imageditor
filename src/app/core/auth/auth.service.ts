import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Provider, Session, User } from '@supabase/supabase-js';
import { BackendError, toBackendError } from '../supabase/backend-error';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly client = inject(SUPABASE_CLIENT);

  private readonly _session = signal<Session | null>(null);
  private readonly _ready = signal(!this.client);

  readonly available = !!this.client;
  readonly session = this._session.asReadonly();
  /** False until the stored session has been read (avoids a signed-out flash). */
  readonly ready = this._ready.asReadonly();
  readonly user = computed<User | null>(() => this._session()?.user ?? null);
  readonly userId = computed(() => this.user()?.id ?? null);
  readonly isSignedIn = computed(() => !!this._session());

  constructor() {
    if (!this.client) return;
    const { data } = this.client.auth.onAuthStateChange((_event, session) => {
      this._session.set(session);
      this._ready.set(true);
    });
    inject(DestroyRef).onDestroy(() => data.subscription.unsubscribe());
  }

  async signInWithPassword(email: string, password: string): Promise<void> {
    const { error } = await requireClient(this.client).auth.signInWithPassword({ email, password });
    if (error) throw toBackendError(error);
  }

  /** Returns true when the user must confirm their email before signing in. */
  async signUp(email: string, password: string, fullName?: string): Promise<boolean> {
    const { data, error } = await requireClient(this.client).auth.signUp({
      email,
      password,
      options: { data: fullName ? { full_name: fullName } : undefined, emailRedirectTo: authRedirect() },
    });
    if (error) throw toBackendError(error);
    return !data.session;
  }

  async signInWithMagicLink(email: string): Promise<void> {
    const { error } = await requireClient(this.client).auth.signInWithOtp({
      email,
      options: { emailRedirectTo: authRedirect() },
    });
    if (error) throw toBackendError(error);
  }

  async signInWithOAuth(provider: Provider): Promise<void> {
    const { error } = await requireClient(this.client).auth.signInWithOAuth({
      provider,
      options: { redirectTo: authRedirect() },
    });
    if (error) throw toBackendError(error);
  }

  async resetPassword(email: string): Promise<void> {
    const { error } = await requireClient(this.client).auth.resetPasswordForEmail(email, {
      redirectTo: authRedirect(),
    });
    if (error) throw toBackendError(error);
  }

  async signOut(): Promise<void> {
    const { error } = await requireClient(this.client).auth.signOut();
    if (error) throw toBackendError(error);
  }

  requireUserId(): string {
    const id = this.userId();
    if (!id) throw new BackendError('not_signed_in', 'Sign in to use cloud features.');
    return id;
  }
}

/** Where email links and OAuth return to. Must be listed under Auth > URL Configuration > Redirect URLs. */
function authRedirect(): string {
  return `/projects`;
}
