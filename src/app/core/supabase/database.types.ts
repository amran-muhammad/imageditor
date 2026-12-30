export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      profiles: {
        Row: {
          avatar_path: string | null
          created_at: string
          display_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_path?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          avatar_path?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      project_assets: {
        Row: {
          byte_size: number
          created_at: string
          height: number | null
          id: string
          mime_type: string
          object_path: string
          project_id: string
          uploaded_by: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          created_at?: string
          height?: number | null
          id?: string
          mime_type: string
          object_path: string
          project_id: string
          uploaded_by?: string | null
          width?: number | null
        }
        Update: {
          byte_size?: number
          created_at?: string
          height?: number | null
          id?: string
          mime_type?: string
          object_path?: string
          project_id?: string
          uploaded_by?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "project_assets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_members: {
        Row: {
          created_at: string
          invited_by: string | null
          project_id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          invited_by?: string | null
          project_id: string
          role: string
          user_id: string
        }
        Update: {
          created_at?: string
          invited_by?: string | null
          project_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_versions: {
        Row: {
          created_at: string
          created_by: string | null
          document: NonNullable<Json>
          height: number
          id: string
          kind: string
          label: string | null
          project_id: string
          source_revision: number
          thumbnail_path: string | null
          version_number: number
          width: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          document: NonNullable<Json>
          height: number
          id?: string
          kind?: string
          label?: string | null
          project_id: string
          source_revision: number
          thumbnail_path?: string | null
          version_number: number
          width: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          document?: NonNullable<Json>
          height?: number
          id?: string
          kind?: string
          label?: string | null
          project_id?: string
          source_revision?: number
          thumbnail_path?: string | null
          version_number?: number
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "project_versions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          created_at: string
          deleted_at: string | null
          description: string | null
          document: NonNullable<Json>
          height: number
          id: string
          last_saved_by: string | null
          owner_id: string
          revision: number
          template_id: string | null
          thumbnail_path: string | null
          title: string
          updated_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          document?: NonNullable<Json>
          height: number
          id?: string
          last_saved_by?: string | null
          owner_id?: string
          revision?: number
          template_id?: string | null
          thumbnail_path?: string | null
          title?: string
          updated_at?: string
          width: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          document?: NonNullable<Json>
          height?: number
          id?: string
          last_saved_by?: string | null
          owner_id?: string
          revision?: number
          template_id?: string | null
          thumbnail_path?: string | null
          title?: string
          updated_at?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "projects_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "templates"
            referencedColumns: ["id"]
          },
        ]
      }
      templates: {
        Row: {
          category: string
          created_at: string
          description: string | null
          document: NonNullable<Json>
          height: number
          id: string
          is_public: boolean
          owner_id: string | null
          sort_order: number
          tags: string[]
          thumbnail_path: string | null
          title: string
          updated_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          document?: NonNullable<Json>
          height: number
          id?: string
          is_public?: boolean
          owner_id?: string | null
          sort_order?: number
          tags?: string[]
          thumbnail_path?: string | null
          title: string
          updated_at?: string
          width: number
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          document?: NonNullable<Json>
          height?: number
          id?: string
          is_public?: boolean
          owner_id?: string | null
          sort_order?: number
          tags?: string[]
          thumbnail_path?: string | null
          title?: string
          updated_at?: string
          width?: number
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          autosave_seconds: number
          export_format: string
          export_quality: number
          layout: NonNullable<Json>
          shortcuts: NonNullable<Json>
          theme: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          autosave_seconds?: number
          export_format?: string
          export_quality?: number
          layout?: NonNullable<Json>
          shortcuts?: NonNullable<Json>
          theme?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          autosave_seconds?: number
          export_format?: string
          export_quality?: number
          layout?: NonNullable<Json>
          shortcuts?: NonNullable<Json>
          theme?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      create_project_version: {
        Args: { p_kind?: string; p_label?: string; p_project_id: string }
        Returns: {
          created_at: string
          created_by: string | null
          document: NonNullable<Json>
          height: number
          id: string
          kind: string
          label: string | null
          project_id: string
          source_revision: number
          thumbnail_path: string | null
          version_number: number
          width: number
        }
        SetofOptions: {
          from: "*"
          to: "project_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      restore_project_version: {
        Args: { p_version_id: string }
        Returns: number
      }
      save_project: {
        Args: {
          p_base_revision: number
          p_document: Json
          p_project_id: string
          p_thumbnail_path?: string
        }
        Returns: number
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

// -----------------------------------------------------------------------------
// App aliases. Everything ABOVE this line is generated by
//   npx supabase gen types --remote --lang typescript --schema public
// When you regenerate, keep this block. Check constraints aren't Postgres
// enums, so the generator types these columns as plain `string`; the aliases
// below narrow them to the values the constraints allow.
// -----------------------------------------------------------------------------

export type ProjectRole = 'owner' | 'editor' | 'viewer';
export type VersionKind = 'manual' | 'autosave' | 'restore';
export type Theme = 'system' | 'light' | 'dark';
export type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp';

export type ProfileRow = Tables<'profiles'>;
export type UserPreferencesRow = Omit<Tables<'user_preferences'>, 'theme' | 'export_format'> & {
  theme: Theme;
  export_format: ExportFormat;
};
export type TemplateRow = Tables<'templates'>;
export type ProjectRow = Tables<'projects'>;
export type ProjectMemberRow = Omit<Tables<'project_members'>, 'role'> & { role: ProjectRole };
export type ProjectVersionRow = Omit<Tables<'project_versions'>, 'kind'> & { kind: VersionKind };
export type ProjectAssetRow = Tables<'project_assets'>;
