// Mirrors supabase/migrations. Regenerate with:
//   npx supabase gen types typescript --project-id ufslbvnnjloxpuycsfbr > src/app/core/supabase/database.types.ts

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type ProjectRole = 'owner' | 'editor' | 'viewer';
export type VersionKind = 'manual' | 'autosave' | 'restore';
export type Theme = 'system' | 'light' | 'dark';
export type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp';

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type ProfileRow = {
  id: string;
  display_name: string | null;
  avatar_path: string | null;
  created_at: string;
  updated_at: string;
};

export type UserPreferencesRow = {
  user_id: string;
  theme: Theme;
  export_format: ExportFormat;
  export_quality: number;
  autosave_seconds: number;
  layout: Json;
  shortcuts: Json;
  updated_at: string;
};

export type TemplateRow = {
  id: string;
  owner_id: string | null;
  title: string;
  description: string | null;
  category: string;
  tags: string[];
  width: number;
  height: number;
  document: Json;
  thumbnail_path: string | null;
  is_public: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type ProjectRow = {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  width: number;
  height: number;
  document: Json;
  revision: number;
  thumbnail_path: string | null;
  template_id: string | null;
  last_saved_by: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ProjectMemberRow = {
  project_id: string;
  user_id: string;
  role: ProjectRole;
  invited_by: string | null;
  created_at: string;
};

export type ProjectVersionRow = {
  id: string;
  project_id: string;
  version_number: number;
  kind: VersionKind;
  label: string | null;
  document: Json;
  width: number;
  height: number;
  thumbnail_path: string | null;
  source_revision: number;
  created_by: string | null;
  created_at: string;
};

export type ProjectAssetRow = {
  id: string;
  project_id: string;
  uploaded_by: string | null;
  object_path: string;
  mime_type: string;
  byte_size: number;
  width: number | null;
  height: number | null;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<ProfileRow, Pick<ProfileRow, 'id'> & Partial<ProfileRow>,
        Partial<Pick<ProfileRow, 'display_name' | 'avatar_path'>>>;
      user_preferences: Table<UserPreferencesRow, Pick<UserPreferencesRow, 'user_id'> & Partial<UserPreferencesRow>,
        Partial<Omit<UserPreferencesRow, 'user_id' | 'updated_at'>>>;
      templates: Table<TemplateRow,
        Pick<TemplateRow, 'title' | 'width' | 'height' | 'owner_id'> & Partial<TemplateRow>>;
      projects: Table<ProjectRow,
        Pick<ProjectRow, 'width' | 'height'> & Partial<Omit<ProjectRow, 'revision' | 'last_saved_by'>>,
        Partial<Pick<ProjectRow, 'title' | 'description' | 'width' | 'height' | 'document' | 'thumbnail_path' | 'deleted_at'>>>;
      project_members: Table<ProjectMemberRow,
        Pick<ProjectMemberRow, 'project_id' | 'user_id' | 'role' | 'invited_by'>,
        Pick<ProjectMemberRow, 'role'>>;
      project_versions: Table<ProjectVersionRow, never, never>;
      project_assets: Table<ProjectAssetRow,
        Pick<ProjectAssetRow, 'project_id' | 'object_path' | 'mime_type' | 'byte_size'> & Partial<ProjectAssetRow>,
        never>;
    };
    Views: { [_ in never]: never };
    Functions: {
      save_project: {
        Args: { p_project_id: string; p_document: Json; p_base_revision: number; p_thumbnail_path?: string | null };
        Returns: number;
      };
      create_project_version: {
        Args: { p_project_id: string; p_label?: string | null; p_kind?: 'manual' | 'autosave' };
        Returns: ProjectVersionRow;
      };
      restore_project_version: {
        Args: { p_version_id: string };
        Returns: number;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
