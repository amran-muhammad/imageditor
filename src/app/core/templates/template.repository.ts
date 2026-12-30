import { Injectable, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { toBackendError, unwrap } from '../supabase/backend-error';
import { Json, TemplateRow } from '../supabase/database.types';
import { SUPABASE_CLIENT, requireClient } from '../supabase/supabase.client';

const SUMMARY_COLUMNS =
  'id, owner_id, title, description, category, tags, width, height, thumbnail_path, is_public, sort_order, created_at, updated_at';
export type TemplateSummary = Omit<TemplateRow, 'document'>;

export interface NewTemplate {
  title: string;
  description?: string;
  category?: string;
  tags?: string[];
  width: number;
  height: number;
  document: Json;
  thumbnailPath?: string;
  isPublic?: boolean;
}

@Injectable({ providedIn: 'root' })
export class TemplateRepository {
  private readonly client = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);

  private get db() { return requireClient(this.client); }

  /** Public gallery; works signed out. */
  async listPublic(opts: { category?: string; tag?: string; limit?: number } = {}): Promise<TemplateSummary[]> {
    let q = this.db.from('templates').select(SUMMARY_COLUMNS).eq('is_public', true);
    if (opts.category) q = q.eq('category', opts.category);
    if (opts.tag) q = q.contains('tags', [opts.tag]);
    return unwrap(await q.order('sort_order').order('created_at', { ascending: false }).limit(opts.limit ?? 60));
  }

  async listMine(): Promise<TemplateSummary[]> {
    const uid = this.auth.requireUserId();
    return unwrap(await this.db.from('templates').select(SUMMARY_COLUMNS)
      .eq('owner_id', uid).order('created_at', { ascending: false }));
  }

  async get(id: string): Promise<TemplateRow> {
    return unwrap(await this.db.from('templates').select('*').eq('id', id).single());
  }

  async create(t: NewTemplate): Promise<TemplateRow> {
    return unwrap(await this.db.from('templates').insert({
      owner_id: this.auth.requireUserId(),
      title: t.title,
      description: t.description ?? null,
      category: t.category ?? 'general',
      tags: t.tags ?? [],
      width: t.width,
      height: t.height,
      document: t.document,
      thumbnail_path: t.thumbnailPath ?? null,
      is_public: t.isPublic ?? false,
    }).select('*').single());
  }

  async remove(id: string): Promise<void> {
    const { error } = await this.db.from('templates').delete().eq('id', id);
    if (error) throw toBackendError(error);
  }
}
