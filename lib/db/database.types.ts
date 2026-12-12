export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      budget_items: {
        Row: {
          actual_amount: number | null;
          budget_id: string;
          category_id: string;
          created_at: string;
          deleted_at: string | null;
          id: string;
          name: string;
          planned_amount: number | null;
          sort_order: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          actual_amount?: number | null;
          budget_id: string;
          category_id: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          name: string;
          planned_amount?: number | null;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          actual_amount?: number | null;
          budget_id?: string;
          category_id?: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          name?: string;
          planned_amount?: number | null;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "budget_items_budget_fk";
            columns: ["budget_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "budgets";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "budget_items_category_fk";
            columns: ["category_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      budgets: {
        Row: {
          closed_at: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          month: number;
          notes: string | null;
          status: Database["public"]["Enums"]["budget_status"];
          updated_at: string;
          user_id: string;
          year: number;
        };
        ComputedFields: never;
        Insert: {
          closed_at?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          month: number;
          notes?: string | null;
          status?: Database["public"]["Enums"]["budget_status"];
          updated_at?: string;
          user_id: string;
          year: number;
        };
        Update: {
          closed_at?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          month?: number;
          notes?: string | null;
          status?: Database["public"]["Enums"]["budget_status"];
          updated_at?: string;
          user_id?: string;
          year?: number;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          group_503020: Database["public"]["Enums"]["spending_group"];
          id: string;
          is_default: boolean;
          is_savings: boolean;
          name: string;
          sort_order: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          group_503020?: Database["public"]["Enums"]["spending_group"];
          id?: string;
          is_default?: boolean;
          is_savings?: boolean;
          name: string;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          group_503020?: Database["public"]["Enums"]["spending_group"];
          id?: string;
          is_default?: boolean;
          is_savings?: boolean;
          name?: string;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      income_items: {
        Row: {
          amount: number | null;
          budget_id: string;
          created_at: string;
          deleted_at: string | null;
          id: string;
          kind: Database["public"]["Enums"]["income_kind"];
          name: string;
          sort_order: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount?: number | null;
          budget_id: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          kind: Database["public"]["Enums"]["income_kind"];
          name: string;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number | null;
          budget_id?: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          kind?: Database["public"]["Enums"]["income_kind"];
          name?: string;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "income_items_budget_fk";
            columns: ["budget_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "budgets";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          currency: string;
          full_name: string | null;
          id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          currency?: string;
          full_name?: string | null;
          id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          full_name?: string | null;
          id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      template_items: {
        Row: {
          category_id: string;
          created_at: string;
          deleted_at: string | null;
          id: string;
          name: string;
          planned_amount: number | null;
          sort_order: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          category_id: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          name: string;
          planned_amount?: number | null;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category_id?: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          name?: string;
          planned_amount?: number | null;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "template_items_category_fk";
            columns: ["category_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id", "user_id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      budget_category_totals: {
        Args: { p_budget_ids: string[] };
        Returns: {
          actual: string;
          budget_id: string;
          category_id: string;
          planned: string;
        }[];
      };
      budget_income_totals: {
        Args: { p_budget_ids: string[] };
        Returns: {
          budget_id: string;
          kind: Database["public"]["Enums"]["income_kind"];
          total: string;
        }[];
      };
      consume_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
      create_budget: {
        Args: { p_month: number; p_source_budget_id?: string; p_year: number };
        Returns: string;
      };
      delete_category: { Args: { p_category_id: string }; Returns: undefined };
      import_budget_month: {
        Args: {
          p_categories: Json;
          p_income: Json;
          p_month: number;
          p_replace: boolean;
          p_year: number;
        };
        Returns: string;
      };
      reorder_budget_items: {
        Args: { p_budget_id: string; p_category_id: string; p_item_ids: string[] };
        Returns: undefined;
      };
      reorder_categories: { Args: { p_category_ids: string[] }; Returns: undefined };
      reorder_income_items: {
        Args: {
          p_budget_id: string;
          p_item_ids: string[];
          p_kind: Database["public"]["Enums"]["income_kind"];
        };
        Returns: undefined;
      };
      reset_rate_limit: { Args: { p_key: string }; Returns: undefined };
    };
    Enums: {
      budget_status: "open" | "closed";
      income_kind: "planned" | "actual";
      spending_group: "need" | "want" | "saving";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      budget_status: ["open", "closed"],
      income_kind: ["planned", "actual"],
      spending_group: ["need", "want", "saving"],
    },
  },
} as const;
