import { InjectionToken } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import { BackendError } from './backend-error';
import { Database } from './database.types';

export type AppSupabaseClient = SupabaseClient<Database>;

/**
 * Null when no key is configured: the editor keeps working fully offline and
 * every backend service reports `available() === false`.
 */
export const SUPABASE_CLIENT = new InjectionToken<AppSupabaseClient | null>('SUPABASE_CLIENT', {
  providedIn: 'root',
  factory: () =>
    environment.supabaseUrl && environment.supabaseKey
      ? createClient<Database>(environment.supabaseUrl, environment.supabaseKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        })
      : null,
});

export function requireClient(client: AppSupabaseClient | null): AppSupabaseClient {
  if (!client) throw new BackendError('not_configured', 'Cloud features are not configured (missing Supabase key).');
  return client;
}
