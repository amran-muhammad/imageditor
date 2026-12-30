import { BackendError, toBackendError, unwrap } from './backend-error';

describe('toBackendError', () => {
  const cases: [unknown, string][] = [
    [{ code: 'P0001', message: 'revision_conflict' }, 'conflict'],
    [{ code: 'P0002', message: 'project not found' }, 'not_found'],
    [{ code: 'PGRST116', message: 'no rows' }, 'not_found'],
    [{ code: '42501', message: 'permission denied' }, 'forbidden'],
    [{ status: 403, message: 'new row violates row-level security policy' }, 'forbidden'],
    [{ code: '23514', message: 'check constraint' }, 'invalid'],
    [{ code: '23505', message: 'duplicate key' }, 'invalid'],
    [new TypeError('Failed to fetch'), 'network'],
    [{ code: 'P0001', message: 'some other raise' }, 'unknown'],
    [null, 'unknown'],
  ];

  cases.forEach(([input, code]) => {
    it(`maps ${JSON.stringify(input)} to ${code}`, () => {
      expect(toBackendError(input).code).toBe(code);
    });
  });

  it('passes BackendError through unchanged', () => {
    const e = new BackendError('not_signed_in', 'x');
    expect(toBackendError(e)).toBe(e);
  });
});

describe('unwrap', () => {
  it('returns data', () => expect(unwrap({ data: 3, error: null })).toBe(3));
  it('throws mapped errors', () =>
    expect(() => unwrap({ data: null, error: { code: '42501', message: 'no' } }))
      .toThrowMatching(e => e instanceof BackendError && e.code === 'forbidden'));
  it('treats null data as not_found', () =>
    expect(() => unwrap({ data: null, error: null }))
      .toThrowMatching(e => e instanceof BackendError && e.code === 'not_found'));
});
