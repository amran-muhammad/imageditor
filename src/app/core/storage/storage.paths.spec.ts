import { extensionFor, projectAssetPath, projectThumbnailPath, userFilePath } from './storage.paths';

describe('storage paths', () => {
  const pid = '6f1c2b1e-9d1a-4f5e-8a77-2f0b3c4d5e6f';

  it('puts project assets under the project id folder (checked by storage RLS)', () => {
    expect(projectAssetPath(pid, 'image/png', 'abc')).toBe(`${pid}/abc.png`);
    expect(projectAssetPath(pid, 'image/jpeg').startsWith(`${pid}/`)).toBeTrue();
  });

  it('uses random names by default', () => {
    expect(projectAssetPath(pid, 'image/webp')).not.toBe(projectAssetPath(pid, 'image/webp'));
  });

  it('has a fixed thumbnail path per project', () => {
    expect(projectThumbnailPath(pid)).toBe(`${pid}/thumbnail.webp`);
  });

  it('puts user files under the user id folder', () => {
    expect(userFilePath('u1', 'image/jpeg', 'x')).toBe('u1/x.jpg');
  });

  it('rejects unsupported types', () => {
    expect(() => extensionFor('application/pdf')).toThrowError(/Unsupported/);
  });
});
