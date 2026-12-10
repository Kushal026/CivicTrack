export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      assignment_history: {
        Row: {
          assigned_by: string | null
          created_at: string
          department_id: string | null
          id: string
          issue_id: string
          new_worker_id: string | null
          notes: string | null
          previous_worker_id: string | null
        }
        Insert: {
          assigned_by?: string | null
          created_at?: string
          department_id?: string | null
          id?: string
          issue_id: string
          new_worker_id?: string | null
          notes?: string | null
          previous_worker_id?: string | null
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          department_id?: string | null
          id?: string
          issue_id?: string
          new_worker_id?: string | null
          notes?: string | null
          previous_worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_history_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      duplicate_candidates: {
        Row: {
          created_at: string
          distance_meters: number | null
          duplicate_issue_id: string
          id: string
          match_reasons: Json
          primary_issue_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          similarity_score: number
          status: string
        }
        Insert: {
          created_at?: string
          distance_meters?: number | null
          duplicate_issue_id: string
          id?: string
          match_reasons?: Json
          primary_issue_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          similarity_score: number
          status?: string
        }
        Update: {
          created_at?: string
          distance_meters?: number | null
          duplicate_issue_id?: string
          id?: string
          match_reasons?: Json
          primary_issue_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          similarity_score?: number
          status?: string
        }
        Relationships: []
      }
      issue_feedback: {
        Row: {
          citizen_id: string
          comment: string | null
          created_at: string
          id: string
          issue_id: string
          rating: number
        }
        Insert: {
          citizen_id: string
          comment?: string | null
          created_at?: string
          id?: string
          issue_id: string
          rating: number
        }
        Update: {
          citizen_id?: string
          comment?: string | null
          created_at?: string
          id?: string
          issue_id?: string
          rating?: number
        }
        Relationships: [
          {
            foreignKeyName: "issue_feedback_citizen_id_fkey"
            columns: ["citizen_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "issue_feedback_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: true
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      issue_updates: {
        Row: {
          after_image_url: string | null
          author_id: string
          author_role: Database["public"]["Enums"]["app_role"]
          before_image_url: string | null
          comment: string
          created_at: string
          id: string
          issue_id: string
          status_from: Database["public"]["Enums"]["issue_status"] | null
          status_to: Database["public"]["Enums"]["issue_status"] | null
        }
        Insert: {
          after_image_url?: string | null
          author_id: string
          author_role: Database["public"]["Enums"]["app_role"]
          before_image_url?: string | null
          comment: string
          created_at?: string
          id?: string
          issue_id: string
          status_from?: Database["public"]["Enums"]["issue_status"] | null
          status_to?: Database["public"]["Enums"]["issue_status"] | null
        }
        Update: {
          after_image_url?: string | null
          author_id?: string
          author_role?: Database["public"]["Enums"]["app_role"]
          before_image_url?: string | null
          comment?: string
          created_at?: string
          id?: string
          issue_id?: string
          status_from?: Database["public"]["Enums"]["issue_status"] | null
          status_to?: Database["public"]["Enums"]["issue_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "issue_updates_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "issue_updates_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      issues: {
        Row: {
          after_image_url: string | null
          affected_scale: string
          assigned_to: string | null
          before_image_url: string | null
          complaint_code: string
          created_at: string
          created_by: string
          deadline: string | null
          department_id: string | null
          description: string
          duplicate_count: number
          duplicate_of: string | null
          id: string
          image_url: string | null
          is_duplicate: boolean
          issue_type: string | null
          latitude: number
          location_address: string | null
          location_importance: string
          longitude: number
          merged_at: string | null
          merged_by: string | null
          priority: Database["public"]["Enums"]["issue_priority"]
          priority_breakdown: Json
          priority_overridden: boolean
          priority_override_reason: string | null
          priority_score: number
          rejection_reason: string | null
          resolution_notes: string | null
          resolved_at: string | null
          safety_impact: string
          severity_level: string
          sla_breached: boolean
          sla_breached_at: string | null
          sla_target_hours: number
          status: Database["public"]["Enums"]["issue_status"]
          title: string
          updated_at: string
          upvotes: number
          verified_at: string | null
          verified_by: string | null
          work_status: Database["public"]["Enums"]["work_status"] | null
          work_status_updated_at: string | null
        }
        Insert: {
          after_image_url?: string | null
          affected_scale?: string
          assigned_to?: string | null
          before_image_url?: string | null
          complaint_code?: string
          created_at?: string
          created_by: string
          deadline?: string | null
          department_id?: string | null
          description: string
          duplicate_count?: number
          duplicate_of?: string | null
          id?: string
          image_url?: string | null
          is_duplicate?: boolean
          issue_type?: string | null
          latitude: number
          location_address?: string | null
          location_importance?: string
          longitude: number
          merged_at?: string | null
          merged_by?: string | null
          priority?: Database["public"]["Enums"]["issue_priority"]
          priority_breakdown?: Json
          priority_overridden?: boolean
          priority_override_reason?: string | null
          priority_score?: number
          rejection_reason?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          safety_impact?: string
          severity_level?: string
          sla_breached?: boolean
          sla_breached_at?: string | null
          sla_target_hours?: number
          status?: Database["public"]["Enums"]["issue_status"]
          title: string
          updated_at?: string
          upvotes?: number
          verified_at?: string | null
          verified_by?: string | null
          work_status?: Database["public"]["Enums"]["work_status"] | null
          work_status_updated_at?: string | null
        }
        Update: {
          after_image_url?: string | null
          affected_scale?: string
          assigned_to?: string | null
          before_image_url?: string | null
          complaint_code?: string
          created_at?: string
          created_by?: string
          deadline?: string | null
          department_id?: string | null
          description?: string
          duplicate_count?: number
          duplicate_of?: string | null
          id?: string
          image_url?: string | null
          is_duplicate?: boolean
          issue_type?: string | null
          latitude?: number
          location_address?: string | null
          location_importance?: string
          longitude?: number
          merged_at?: string | null
          merged_by?: string | null
          priority?: Database["public"]["Enums"]["issue_priority"]
          priority_breakdown?: Json
          priority_overridden?: boolean
          priority_override_reason?: string | null
          priority_score?: number
          rejection_reason?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          safety_impact?: string
          severity_level?: string
          sla_breached?: boolean
          sla_breached_at?: string | null
          sla_target_hours?: number
          status?: Database["public"]["Enums"]["issue_status"]
          title?: string
          updated_at?: string
          upvotes?: number
          verified_at?: string | null
          verified_by?: string | null
          work_status?: Database["public"]["Enums"]["work_status"] | null
          work_status_updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "issues_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "issues_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "issues_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          event_type: string
          id: string
          is_read: boolean
          issue_id: string
          message: string
          title: string
          user_id: string
        }
        Insert: {
          created_at?: string
          event_type?: string
          id?: string
          is_read?: boolean
          issue_id: string
          message: string
          title: string
          user_id: string
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          is_read?: boolean
          issue_id?: string
          message?: string
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          address: string | null
          availability: Database["public"]["Enums"]["worker_availability"]
          created_at: string
          department_id: string | null
          email: string | null
          id: string
          name: string | null
          phone: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          availability?: Database["public"]["Enums"]["worker_availability"]
          created_at?: string
          department_id?: string | null
          email?: string | null
          id: string
          name?: string | null
          phone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          availability?: Database["public"]["Enums"]["worker_availability"]
          created_at?: string
          department_id?: string | null
          email?: string | null
          id?: string
          name?: string | null
          phone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      resolution_verifications: {
        Row: {
          after_image_url: string | null
          before_image_url: string | null
          created_at: string
          decision: string
          id: string
          issue_id: string
          notes: string
          reviewed_by: string
          worker_id: string | null
        }
        Insert: {
          after_image_url?: string | null
          before_image_url?: string | null
          created_at?: string
          decision: string
          id?: string
          issue_id: string
          notes: string
          reviewed_by: string
          worker_id?: string | null
        }
        Update: {
          after_image_url?: string | null
          before_image_url?: string | null
          created_at?: string
          decision?: string
          id?: string
          issue_id?: string
          notes?: string
          reviewed_by?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "resolution_verifications_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      sla_escalations: {
        Row: {
          created_at: string
          escalation_level: number
          id: string
          issue_id: string
          new_priority: Database["public"]["Enums"]["issue_priority"] | null
          previous_priority: Database["public"]["Enums"]["issue_priority"] | null
          reason: string
          triggered_by: string | null
        }
        Insert: {
          created_at?: string
          escalation_level?: number
          id?: string
          issue_id: string
          new_priority?: Database["public"]["Enums"]["issue_priority"] | null
          previous_priority?: Database["public"]["Enums"]["issue_priority"] | null
          reason: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          escalation_level?: number
          id?: string
          issue_id?: string
          new_priority?: Database["public"]["Enums"]["issue_priority"] | null
          previous_priority?: Database["public"]["Enums"]["issue_priority"] | null
          reason?: string
          triggered_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sla_escalations_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
        ]
      }
      sla_policies: {
        Row: {
          priority: Database["public"]["Enums"]["issue_priority"]
          target_hours: number
          updated_at: string
          updated_by: string | null
          warning_threshold_pct: number
        }
        Insert: {
          priority: Database["public"]["Enums"]["issue_priority"]
          target_hours: number
          updated_at?: string
          updated_by?: string | null
          warning_threshold_pct?: number
        }
        Update: {
          priority?: Database["public"]["Enums"]["issue_priority"]
          target_hours?: number
          updated_at?: string
          updated_by?: string | null
          warning_threshold_pct?: number
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          assigned_by: string | null
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        Insert: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      votes: {
        Row: {
          created_at: string
          id: string
          issue_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          issue_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          issue_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "votes_issue_id_fkey"
            columns: ["issue_id"]
            isOneToOne: false
            referencedRelation: "issues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      most_reported_issues: {
        Row: {
          issue_type: string | null
          report_count: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      check_and_flag_sla_violations: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      get_civic_analytics: {
        Args: {
          _category?: string | null
          _department_id?: string | null
          _end_date?: string | null
          _location_query?: string | null
          _priority?: Database["public"]["Enums"]["issue_priority"] | null
          _start_date?: string | null
          _status?: Database["public"]["Enums"]["issue_status"] | null
        }
        Returns: Json
      }
      get_user_role: {
        Args: { _user_id: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_admin: {
        Args: { _user_id: string }
        Returns: boolean
      }
      is_field_worker: {
        Args: { _user_id: string }
        Returns: boolean
      }
      merge_duplicate_complaint: {
        Args: {
          _duplicate_id: string
          _notes?: string
          _primary_id: string
        }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "citizen" | "admin" | "field_worker"
      issue_priority: "low" | "medium" | "high" | "critical"
      issue_status:
        | "submitted"
        | "under_review"
        | "verified"
        | "assigned"
        | "in_progress"
        | "resolved"
        | "closed"
        | "rejected"
        | "reopened"
      work_status:
        | "assigned"
        | "accepted"
        | "in_progress"
        | "work_completed"
        | "awaiting_verification"
        | "verified"
      worker_availability: "available" | "busy" | "on_leave" | "offline"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export const Constants = {
  public: {
    Enums: {
      app_role: ["citizen", "admin", "field_worker"],
      issue_priority: ["low", "medium", "high", "critical"],
      issue_status: [
        "submitted",
        "under_review",
        "verified",
        "assigned",
        "in_progress",
        "resolved",
        "closed",
        "rejected",
        "reopened",
      ],
      work_status: [
        "assigned",
        "accepted",
        "in_progress",
        "work_completed",
        "awaiting_verification",
        "verified",
      ],
      worker_availability: ["available", "busy", "on_leave", "offline"],
    },
  },
} as const
