export type BackendErrorCode =
  | 'not_configured'
  | 'not_signed_in'
  | 'conflict'
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'network'
  | 'unknown';

export class BackendError extends Error {
  constructor(
    readonly code: BackendErrorCode,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'BackendError';
  }
}

interface ErrorLike { code?: string; message?: string; details?: string; status?: number; }

/** Maps PostgREST / Postgres / Storage errors onto the app's error codes. */
export function toBackendError(err: unknown): BackendError {
  if (err instanceof BackendError) return err;
  const e = (err ?? {}) as ErrorLike;
  const msg = e.message ?? 'Unexpected backend error';

  if (e.code === 'P0001' && msg.includes('revision_conflict')) return new BackendError('conflict', msg, err);
  if (e.code === 'P0002' || e.code === 'PGRST116' || e.status === 404) return new BackendError('not_found', msg, err);
  if (e.code === '42501' || e.status === 401 || e.status === 403) return new BackendError('forbidden', msg, err);
  if (e.code === '22023' || e.code === '23514' || e.code === '23505' || e.status === 400) {
    return new BackendError('invalid', msg, err);
  }
  if (err instanceof TypeError || msg.includes('Failed to fetch')) return new BackendError('network', msg, err);
  return new BackendError('unknown', msg, err);
}

/** Unwraps a supabase-js `{ data, error }` result. */
export function unwrap<T>(result: { data: T; error: unknown }): NonNullable<T> {
  if (result.error) throw toBackendError(result.error);
  if (result.data === null || result.data === undefined) throw new BackendError('not_found', 'No data returned');
  return result.data as NonNullable<T>;
}
