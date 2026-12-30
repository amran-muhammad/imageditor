import { Injectable, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { toBackendError, unwrap } from '../supabase/backend-error';
import { ProjectAssetRow } from '../supabase/database.types';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';
import { BUCKETS, projectAssetPath, projectThumbnailPath, userFilePath } from './storage.paths';

export interface UploadedAsset { path: string; asset: ProjectAssetRow; }

@Injectable({ providedIn: 'root' })
export class StorageService {
  private readonly client = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);

  private get db() { return requireClient(this.client); }

  /** Uploads an image into the project and records it in project_assets. */
  async uploadProjectAsset(projectId: string, file: Blob, dims?: { width: number; height: number }): Promise<UploadedAsset> {
    const path = projectAssetPath(projectId, file.type);
    const { error } = await this.db.storage.from(BUCKETS.projectAssets)
      .upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
    if (error) throw toBackendError(error);
    try {
      const asset = unwrap(await this.db.from('project_assets').insert({
        project_id: projectId,
        object_path: path,
        mime_type: file.type,
        byte_size: file.size,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        uploaded_by: this.auth.requireUserId(),
      }).select('*').single());
      return { path, asset };
    } catch (err) {
      await this.db.storage.from(BUCKETS.projectAssets).remove([path]);  // don't leave orphans
      throw err;
    }
  }

  /** Overwrites {project_id}/thumbnail.webp and returns its path. */
  async uploadProjectThumbnail(projectId: string, webp: Blob): Promise<string> {
    const path = projectThumbnailPath(projectId);
    const { error } = await this.db.storage.from(BUCKETS.projectAssets)
      .upload(path, webp, { contentType: 'image/webp', cacheControl: '60', upsert: true });
    if (error) throw toBackendError(error);
    return path;
  }

  async listProjectAssets(projectId: string): Promise<ProjectAssetRow[]> {
    return unwrap(await this.db.from('project_assets').select('*')
      .eq('project_id', projectId).order('created_at', { ascending: false }));
  }

  /** Private bucket: short-lived signed URLs. */
  async signedUrls(paths: string[], expiresInSec = 3600): Promise<Map<string, string>> {
    if (!paths.length) return new Map();
    const data = unwrap(await this.db.storage.from(BUCKETS.projectAssets).createSignedUrls(paths, expiresInSec));
    const map = new Map<string, string>();
    for (const d of data) if (d.path && d.signedUrl) map.set(d.path, d.signedUrl);
    return map;
  }

  async download(path: string): Promise<Blob> {
    return unwrap(await this.db.storage.from(BUCKETS.projectAssets).download(path));
  }

  async removeProjectAsset(asset: ProjectAssetRow): Promise<void> {
    const { error } = await this.db.storage.from(BUCKETS.projectAssets).remove([asset.object_path]);
    if (error) throw toBackendError(error);
    const res = await this.db.from('project_assets').delete().eq('id', asset.id);
    if (res.error) throw toBackendError(res.error);
  }

  /** Removes every object under {project_id}/; call before deleting a project permanently. */
  async removeAllProjectFiles(projectId: string): Promise<void> {
    const bucket = this.db.storage.from(BUCKETS.projectAssets);
    for (;;) {
      const list = unwrap(await bucket.list(projectId, { limit: 1000 }));
      if (!list.length) return;
      const { error } = await bucket.remove(list.map(o => `${projectId}/${o.name}`));
      if (error) throw toBackendError(error);
      if (list.length < 1000) return;
    }
  }

  async uploadAvatar(file: Blob): Promise<string> {
    const uid = this.auth.requireUserId();
    const path = userFilePath(uid, file.type);
    const { error } = await this.db.storage.from(BUCKETS.avatars).upload(path, file, { contentType: file.type });
    if (error) throw toBackendError(error);
    const res = await this.db.from('profiles').update({ avatar_path: path }).eq('id', uid);
    if (res.error) throw toBackendError(res.error);
    return path;
  }

  publicUrl(bucket: typeof BUCKETS.avatars | typeof BUCKETS.templateAssets, path: string): string {
    return this.db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }
}
