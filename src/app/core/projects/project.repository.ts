import { Injectable, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { toBackendError, unwrap } from '../supabase/backend-error';
import { Json, ProjectMemberRow, ProjectRole, ProjectRow, ProjectVersionRow, VersionKind } from '../supabase/database.types';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';

/** Listing columns: everything except the (potentially large) document. */
const SUMMARY_COLUMNS =
  'id, owner_id, title, description, width, height, revision, thumbnail_path, template_id, last_saved_by, deleted_at, created_at, updated_at';
export type ProjectSummary = Omit<ProjectRow, 'document'>;
export type VersionSummary = Omit<ProjectVersionRow, 'document'>;

export interface NewProject {
  title?: string;
  width: number;
  height: number;
  document?: Json;
  templateId?: string | null;
}

@Injectable({ providedIn: 'root' })
export class ProjectRepository {
  private readonly client = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);

  private get db() { return requireClient(this.client); }

  /** Projects the user owns or was invited to (RLS decides), newest first. */
  async list(opts: { trash?: boolean; limit?: number } = {}): Promise<ProjectSummary[]> {
    let q = this.db.from('projects').select(SUMMARY_COLUMNS);
    q = opts.trash ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    return unwrap(await q.order('updated_at', { ascending: false }).limit(opts.limit ?? 100));
  }

  async get(id: string): Promise<ProjectRow> {
    return unwrap(await this.db.from('projects').select('*').eq('id', id).single());
  }

  async create(p: NewProject): Promise<ProjectRow> {
    const owner_id = this.auth.requireUserId();
    return unwrap(await this.db.from('projects').insert({
      owner_id,
      title: p.title ?? 'Untitled',
      width: p.width,
      height: p.height,
      document: p.document ?? {},
      template_id: p.templateId ?? null,
    }).select('*').single());
  }

  async rename(id: string, title: string): Promise<void> {
    const { error } = await this.db.from('projects').update({ title }).eq('id', id);
    if (error) throw toBackendError(error);
  }

  async setThumbnail(id: string, thumbnailPath: string): Promise<void> {
    const { error } = await this.db.from('projects').update({ thumbnail_path: thumbnailPath }).eq('id', id);
    if (error) throw toBackendError(error);
  }

  async moveToTrash(id: string): Promise<void> {
    const { error } = await this.db.from('projects').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) throw toBackendError(error);
  }

  async restoreFromTrash(id: string): Promise<void> {
    const { error } = await this.db.from('projects').update({ deleted_at: null }).eq('id', id);
    if (error) throw toBackendError(error);
  }

  /** Permanent. Storage objects under {id}/ must be removed separately (see StorageService). */
  async deletePermanently(id: string): Promise<void> {
    const { error } = await this.db.from('projects').delete().eq('id', id);
    if (error) throw toBackendError(error);
  }

  // ------------------------------------------------------------ saving

  /** Autosave. Returns the new revision; throws BackendError('conflict') on a stale base. */
  async save(id: string, document: Json, baseRevision: number, thumbnailPath?: string): Promise<number> {
    return unwrap(await this.db.rpc('save_project', {
      p_project_id: id,
      p_document: document,
      p_base_revision: baseRevision,
      p_thumbnail_path: thumbnailPath,
    }));
  }

  // ---------------------------------------------------------- versions

  async listVersions(projectId: string, kinds?: VersionKind[]): Promise<VersionSummary[]> {
    let q = this.db.from('project_versions')
      .select('id, project_id, version_number, kind, label, width, height, thumbnail_path, source_revision, created_by, created_at')
      .eq('project_id', projectId);
    if (kinds?.length) q = q.in('kind', kinds);
    return unwrap(await q.order('version_number', { ascending: false }).limit(200)) as VersionSummary[];
  }

  async getVersion(versionId: string): Promise<ProjectVersionRow> {
    return unwrap(await this.db.from('project_versions').select('*').eq('id', versionId).single()) as ProjectVersionRow;
  }

  /** Cloud save (manual) or checkpoint (autosave) of the current server copy. */
  async createVersion(projectId: string, label: string | null = null, kind: 'manual' | 'autosave' = 'manual'): Promise<ProjectVersionRow> {
    return unwrap(await this.db.rpc('create_project_version', { p_project_id: projectId, p_label: label ?? undefined, p_kind: kind })) as ProjectVersionRow;
  }

  /** Returns the project's new revision. */
  async restoreVersion(versionId: string): Promise<number> {
    return unwrap(await this.db.rpc('restore_project_version', { p_version_id: versionId }));
  }

  // ----------------------------------------------------------- members

  async listMembers(projectId: string): Promise<ProjectMemberRow[]> {
    return unwrap(await this.db.from('project_members').select('*').eq('project_id', projectId)) as ProjectMemberRow[];
  }

  async addMember(projectId: string, userId: string, role: Exclude<ProjectRole, 'owner'>): Promise<void> {
    const { error } = await this.db.from('project_members').insert({
      project_id: projectId, user_id: userId, role, invited_by: this.auth.requireUserId(),
    });
    if (error) throw toBackendError(error);
  }

  async setMemberRole(projectId: string, userId: string, role: Exclude<ProjectRole, 'owner'>): Promise<void> {
    const { error } = await this.db.from('project_members').update({ role })
      .eq('project_id', projectId).eq('user_id', userId);
    if (error) throw toBackendError(error);
  }

  async removeMember(projectId: string, userId: string): Promise<void> {
    const { error } = await this.db.from('project_members').delete()
      .eq('project_id', projectId).eq('user_id', userId);
    if (error) throw toBackendError(error);
  }
}
