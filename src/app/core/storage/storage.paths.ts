export const BUCKETS = {
  projectAssets: 'project-assets',
  avatars: 'avatars',
  templateAssets: 'template-assets',
} as const;

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg',
};

export function extensionFor(mime: string): string {
  const ext = EXT[mime];
  if (!ext) throw new Error(`Unsupported image type: ${mime}`);
  return ext;
}

/** {project_id}/{random}.{ext}: the first segment is what the storage RLS checks. */
export function projectAssetPath(projectId: string, mime: string, id: string = crypto.randomUUID()): string {
  return `${projectId}/${id}.${extensionFor(mime)}`;
}

export function projectThumbnailPath(projectId: string): string {
  return `${projectId}/thumbnail.webp`;
}

/** {user_id}/{random}.{ext}: random names because these buckets are public. */
export function userFilePath(userId: string, mime: string, id: string = crypto.randomUUID()): string {
  return `${userId}/${id}.${extensionFor(mime)}`;
}
