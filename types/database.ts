// GENERATED — DO NOT EDIT — regenerate with `npm run db:types` (TYPES-1; schema: public)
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
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      access_policies: {
        Row: {
          item_key: string
          item_kind: string
          tier: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          item_key: string
          item_kind: string
          tier: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          item_key?: string
          item_kind?: string
          tier?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      access_settings: {
        Row: {
          free_limits_enabled: boolean
          id: boolean
          paywall_enabled: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          free_limits_enabled?: boolean
          id?: boolean
          paywall_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          free_limits_enabled?: boolean
          id?: boolean
          paywall_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      account_deletion_requests: {
        Row: {
          attempts: number
          blocked_code: string | null
          counts: Json | null
          erase_after: string
          id: string
          last_error: string | null
          next_attempt_at: string | null
          prev_leaderboard_opt_in: boolean | null
          prev_profile_public: boolean | null
          processed_at: string | null
          requested_at: string
          restored_at: string | null
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          blocked_code?: string | null
          counts?: Json | null
          erase_after: string
          id?: string
          last_error?: string | null
          next_attempt_at?: string | null
          prev_leaderboard_opt_in?: boolean | null
          prev_profile_public?: boolean | null
          processed_at?: string | null
          requested_at?: string
          restored_at?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          attempts?: number
          blocked_code?: string | null
          counts?: Json | null
          erase_after?: string
          id?: string
          last_error?: string | null
          next_attempt_at?: string | null
          prev_leaderboard_opt_in?: boolean | null
          prev_profile_public?: boolean | null
          processed_at?: string | null
          requested_at?: string
          restored_at?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      account_deletion_survey: {
        Row: {
          answered_month: string
          come_back: string | null
          id: string
          reason: string | null
          stay: string | null
          used_for: string | null
        }
        ComputedFields: never
        Insert: {
          answered_month: string
          come_back?: string | null
          id?: string
          reason?: string | null
          stay?: string | null
          used_for?: string | null
        }
        Update: {
          answered_month?: string
          come_back?: string | null
          id?: string
          reason?: string | null
          stay?: string | null
          used_for?: string | null
        }
        Relationships: []
      }
      admin_audit_logs: {
        Row: {
          action_type: string
          actor_email: string
          actor_id: string | null
          created_at: string
          id: string
          new_value: Json | null
          old_value: Json | null
          reason: string | null
          target_entity: string
          target_id: string | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_email: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          reason?: string | null
          target_entity: string
          target_id?: string | null
        }
        Update: {
          action_type?: string
          actor_email?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          reason?: string | null
          target_entity?: string
          target_id?: string | null
        }
        Relationships: []
      }
      algorithm_configs: {
        Row: {
          algorithm_name: string
          created_at: string
          description: string | null
          effective_from: string
          id: string
          is_active: boolean
          parameters: NonNullable<Json>
          version_tag: string
        }
        ComputedFields: never
        Insert: {
          algorithm_name: string
          created_at?: string
          description?: string | null
          effective_from?: string
          id?: string
          is_active?: boolean
          parameters?: NonNullable<Json>
          version_tag: string
        }
        Update: {
          algorithm_name?: string
          created_at?: string
          description?: string | null
          effective_from?: string
          id?: string
          is_active?: boolean
          parameters?: NonNullable<Json>
          version_tag?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          founding_limit: number
          free_daily_mock: number
          free_memory_lock_active: number
          free_practice_daily: number
          gst_registered: boolean
          id: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          founding_limit?: number
          free_daily_mock?: number
          free_memory_lock_active?: number
          free_practice_daily?: number
          gst_registered?: boolean
          id?: boolean
          updated_at?: string
        }
        Update: {
          founding_limit?: number
          free_daily_mock?: number
          free_memory_lock_active?: number
          free_practice_daily?: number
          gst_registered?: boolean
          id?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      attempt_answers: {
        Row: {
          attempt_id: string
          created_at: string
          evaluated_marks: number | null
          id: string
          is_correct: boolean | null
          is_marked_for_review: boolean
          mock_question_id: string
          question_version_id: string
          selected_option_key: string | null
          time_spent_seconds: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          created_at?: string
          evaluated_marks?: number | null
          id?: string
          is_correct?: boolean | null
          is_marked_for_review?: boolean
          mock_question_id: string
          question_version_id: string
          selected_option_key?: string | null
          time_spent_seconds?: number
          updated_at?: string
        }
        Update: {
          attempt_id?: string
          created_at?: string
          evaluated_marks?: number | null
          id?: string
          is_correct?: boolean | null
          is_marked_for_review?: boolean
          mock_question_id?: string
          question_version_id?: string
          selected_option_key?: string | null
          time_spent_seconds?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attempt_answers_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attempt_answers_mock_question_id_fkey"
            columns: ["mock_question_id"]
            isOneToOne: false
            referencedRelation: "mock_questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attempt_answers_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      attempt_proctor_events: {
        Row: {
          attempt_id: string
          client_seq: number
          event_type: Database["public"]["Enums"]["proctor_event_type"]
          id: number
          occurred_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          client_seq: number
          event_type: Database["public"]["Enums"]["proctor_event_type"]
          id?: never
          occurred_at?: string
          user_id: string
        }
        Update: {
          attempt_id?: string
          client_seq?: number
          event_type?: Database["public"]["Enums"]["proctor_event_type"]
          id?: never
          occurred_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attempt_proctor_events_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      badges: {
        Row: {
          category: string
          code: string
          coin_reward: number
          created_at: string
          criteria_json: NonNullable<Json>
          description: string
          display_order: number
          icon_url: string | null
          id: string
          is_active: boolean
          tier: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          code: string
          coin_reward?: number
          created_at?: string
          criteria_json?: NonNullable<Json>
          description: string
          display_order?: number
          icon_url?: string | null
          id?: string
          is_active?: boolean
          tier: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          code?: string
          coin_reward?: number
          created_at?: string
          criteria_json?: NonNullable<Json>
          description?: string
          display_order?: number
          icon_url?: string | null
          id?: string
          is_active?: boolean
          tier?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      batch_curriculum_assignments: {
        Row: {
          assigned_by_user_id: string | null
          assignment_type: string
          available_from: string
          batch_id: string
          course_id: string | null
          course_lesson_id: string | null
          created_at: string
          display_order: number
          due_at: string | null
          flashcard_deck_id: string | null
          id: string
          institute_id: string
          instructions_md: string | null
          is_mandatory: boolean
          learning_document_id: string | null
          mock_test_id: string | null
          status: string
          title: string
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_by_user_id?: string | null
          assignment_type: string
          available_from?: string
          batch_id: string
          course_id?: string | null
          course_lesson_id?: string | null
          created_at?: string
          display_order?: number
          due_at?: string | null
          flashcard_deck_id?: string | null
          id?: string
          institute_id: string
          instructions_md?: string | null
          is_mandatory?: boolean
          learning_document_id?: string | null
          mock_test_id?: string | null
          status?: string
          title: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
        }
        Update: {
          assigned_by_user_id?: string | null
          assignment_type?: string
          available_from?: string
          batch_id?: string
          course_id?: string | null
          course_lesson_id?: string | null
          created_at?: string
          display_order?: number
          due_at?: string | null
          flashcard_deck_id?: string | null
          id?: string
          institute_id?: string
          instructions_md?: string | null
          is_mandatory?: boolean
          learning_document_id?: string | null
          mock_test_id?: string | null
          status?: string
          title?: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "batch_curriculum_assignments_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "institute_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_course_lesson_id_fkey"
            columns: ["course_lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_flashcard_deck_id_fkey"
            columns: ["flashcard_deck_id"]
            isOneToOne: false
            referencedRelation: "flashcard_decks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_institute_id_fkey"
            columns: ["institute_id"]
            isOneToOne: false
            referencedRelation: "institutes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_learning_document_id_fkey"
            columns: ["learning_document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_curriculum_assignments_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      batch_memberships: {
        Row: {
          batch_id: string
          created_at: string
          id: string
          institute_id: string
          invited_by_user_id: string | null
          joined_at: string
          left_at: string | null
          role: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          created_at?: string
          id?: string
          institute_id: string
          invited_by_user_id?: string | null
          joined_at?: string
          left_at?: string | null
          role?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          batch_id?: string
          created_at?: string
          id?: string
          institute_id?: string
          invited_by_user_id?: string | null
          joined_at?: string
          left_at?: string | null
          role?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "batch_memberships_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "institute_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batch_memberships_institute_id_fkey"
            columns: ["institute_id"]
            isOneToOne: false
            referencedRelation: "institutes"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_invoices: {
        Row: {
          billing_address: string | null
          billing_name: string
          billing_state: string
          cgst_amount: number
          created_at: string
          currency: string
          gstin: string | null
          id: string
          igst_amount: number
          invoice_date: string
          invoice_number: string
          order_id: string
          place_of_supply: string
          sgst_amount: number
          status: string
          tax_rate_pct: number
          taxable_amount: number
          total_amount: number
          transaction_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          billing_address?: string | null
          billing_name: string
          billing_state?: string
          cgst_amount?: number
          created_at?: string
          currency?: string
          gstin?: string | null
          id?: string
          igst_amount?: number
          invoice_date?: string
          invoice_number: string
          order_id: string
          place_of_supply?: string
          sgst_amount?: number
          status?: string
          tax_rate_pct?: number
          taxable_amount: number
          total_amount: number
          transaction_id?: string | null
          user_id: string
        }
        Update: {
          billing_address?: string | null
          billing_name?: string
          billing_state?: string
          cgst_amount?: number
          created_at?: string
          currency?: string
          gstin?: string | null
          id?: string
          igst_amount?: number
          invoice_date?: string
          invoice_number?: string
          order_id?: string
          place_of_supply?: string
          sgst_amount?: number
          status?: string
          tax_rate_pct?: number
          taxable_amount?: number
          total_amount?: number
          transaction_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_invoices_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_invoices_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      ca_sync_items: {
        Row: {
          article_id: string | null
          attempts: number
          created_at: string
          error_code: string | null
          external_key: string
          feed: string
          gate: string | null
          id: string
          outcome: string
          payload_checksum: string
          recovered: boolean
          run_id: string
        }
        ComputedFields: never
        Insert: {
          article_id?: string | null
          attempts?: number
          created_at?: string
          error_code?: string | null
          external_key: string
          feed: string
          gate?: string | null
          id?: string
          outcome: string
          payload_checksum: string
          recovered?: boolean
          run_id: string
        }
        Update: {
          article_id?: string | null
          attempts?: number
          created_at?: string
          error_code?: string | null
          external_key?: string
          feed?: string
          gate?: string | null
          id?: string
          outcome?: string
          payload_checksum?: string
          recovered?: boolean
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ca_sync_items_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "ca_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      ca_sync_runs: {
        Row: {
          drafted: number
          dry_run: boolean
          duplicates: number
          ended_at: string | null
          error_code: string | null
          failed: number
          feed_files_read: number
          gate_read_failures: number
          id: string
          inspected: number
          recovered: number
          rejected: number
          rejected_adapter: number
          rejected_gate1: number
          rejected_gate2: number
          rejected_gate3: number
          rejected_gate4: number
          retries: number
          started_at: string
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          drafted?: number
          dry_run: boolean
          duplicates?: number
          ended_at?: string | null
          error_code?: string | null
          failed?: number
          feed_files_read?: number
          gate_read_failures?: number
          id?: string
          inspected?: number
          recovered?: number
          rejected?: number
          rejected_adapter?: number
          rejected_gate1?: number
          rejected_gate2?: number
          rejected_gate3?: number
          rejected_gate4?: number
          retries?: number
          started_at?: string
          status: string
          trigger: string
        }
        Update: {
          drafted?: number
          dry_run?: boolean
          duplicates?: number
          ended_at?: string | null
          error_code?: string | null
          failed?: number
          feed_files_read?: number
          gate_read_failures?: number
          id?: string
          inspected?: number
          recovered?: number
          rejected?: number
          rejected_adapter?: number
          rejected_gate1?: number
          rejected_gate2?: number
          rejected_gate3?: number
          rejected_gate4?: number
          retries?: number
          started_at?: string
          status?: string
          trigger?: string
        }
        Relationships: []
      }
      canonical_taxonomy_nodes: {
        Row: {
          created_at: string
          display_order: number
          hierarchy_path: string
          id: string
          is_active: boolean
          is_internal: boolean
          is_qa_fixture: boolean
          legacy_subject_id: string | null
          legacy_subject_id_node_type: string | null
          legacy_subtopic_id: string | null
          legacy_subtopic_id_node_type: string | null
          legacy_topic_id: string | null
          legacy_topic_id_node_type: string | null
          metadata: NonNullable<Json>
          name: string
          name_hi: string | null
          node_depth: number
          node_type: string
          parent_id: string | null
          root_subject_id: string | null
          slug: string
          state_code: string | null
          subject_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          hierarchy_path: string
          id?: string
          is_active?: boolean
          is_internal?: boolean
          is_qa_fixture?: boolean
          legacy_subject_id?: string | null
          legacy_subject_id_node_type?: never
          legacy_subtopic_id?: string | null
          legacy_subtopic_id_node_type?: never
          legacy_topic_id?: string | null
          legacy_topic_id_node_type?: never
          metadata?: NonNullable<Json>
          name: string
          name_hi?: string | null
          node_depth: number
          node_type?: string
          parent_id?: string | null
          root_subject_id?: string | null
          slug: string
          state_code?: string | null
          subject_type?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_order?: number
          hierarchy_path?: string
          id?: string
          is_active?: boolean
          is_internal?: boolean
          is_qa_fixture?: boolean
          legacy_subject_id?: string | null
          legacy_subject_id_node_type?: never
          legacy_subtopic_id?: string | null
          legacy_subtopic_id_node_type?: never
          legacy_topic_id?: string | null
          legacy_topic_id_node_type?: never
          metadata?: NonNullable<Json>
          name?: string
          name_hi?: string | null
          node_depth?: number
          node_type?: string
          parent_id?: string | null
          root_subject_id?: string | null
          slug?: string
          state_code?: string | null
          subject_type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "canonical_taxonomy_nodes_legacy_subject_id_node_fkey"
            columns: ["legacy_subject_id", "legacy_subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "canonical_taxonomy_nodes_legacy_subtopic_id_node_fkey"
            columns: ["legacy_subtopic_id", "legacy_subtopic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "canonical_taxonomy_nodes_legacy_topic_id_node_fkey"
            columns: ["legacy_topic_id", "legacy_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "canonical_taxonomy_nodes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canonical_taxonomy_nodes_root_subject_id_fkey"
            columns: ["root_subject_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      coin_ledger: {
        Row: {
          admin_user_id: string | null
          amount: number
          balance_after: number
          created_at: string
          direction: string
          id: string
          idempotency_key: string
          metadata: Json | null
          reason_code: string
          reversal_of_ledger_id: string | null
          source_event_id: string | null
          source_id: string | null
          source_type: string
          transaction_type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_user_id?: string | null
          amount: number
          balance_after: number
          created_at?: string
          direction: string
          id?: string
          idempotency_key: string
          metadata?: Json | null
          reason_code: string
          reversal_of_ledger_id?: string | null
          source_event_id?: string | null
          source_id?: string | null
          source_type: string
          transaction_type: string
          user_id: string
        }
        Update: {
          admin_user_id?: string | null
          amount?: number
          balance_after?: number
          created_at?: string
          direction?: string
          id?: string
          idempotency_key?: string
          metadata?: Json | null
          reason_code?: string
          reversal_of_ledger_id?: string | null
          source_event_id?: string | null
          source_id?: string | null
          source_type?: string
          transaction_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coin_ledger_reversal_of_ledger_id_fkey"
            columns: ["reversal_of_ledger_id"]
            isOneToOne: false
            referencedRelation: "coin_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coin_ledger_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "gamification_events"
            referencedColumns: ["id"]
          },
        ]
      }
      coin_wallets: {
        Row: {
          created_at: string
          current_balance: number
          freezes_held: number
          is_locked: boolean
          last_transaction_at: string | null
          lifetime_earned: number
          lifetime_spent: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_balance?: number
          freezes_held?: number
          is_locked?: boolean
          last_transaction_at?: string | null
          lifetime_earned?: number
          lifetime_spent?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_balance?: number
          freezes_held?: number
          is_locked?: boolean
          last_transaction_at?: string | null
          lifetime_earned?: number
          lifetime_spent?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      conducting_orgs: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          logo_alt: string | null
          logo_path: string | null
          logo_sha256: string | null
          logo_updated_at: string | null
          name: string
          official_website: string | null
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          logo_alt?: string | null
          logo_path?: never
          logo_sha256?: string | null
          logo_updated_at?: string | null
          name: string
          official_website?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          logo_alt?: string | null
          logo_path?: never
          logo_sha256?: string | null
          logo_updated_at?: string | null
          name?: string
          official_website?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      coupon_redemptions: {
        Row: {
          committed_at: string | null
          coupon_id: string
          created_at: string
          discount_amount: number
          id: string
          order_id: string
          released_at: string | null
          reserved_at: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          committed_at?: string | null
          coupon_id: string
          created_at?: string
          discount_amount: number
          id?: string
          order_id: string
          released_at?: string | null
          reserved_at?: string
          status?: string
          user_id: string
        }
        Update: {
          committed_at?: string | null
          coupon_id?: string
          created_at?: string
          discount_amount?: number
          id?: string
          order_id?: string
          released_at?: string | null
          reserved_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coupon_redemptions_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "discount_coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_redemptions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      course_lessons: {
        Row: {
          created_at: string
          display_order: number
          duration_seconds: number
          id: string
          is_free_preview: boolean
          is_published: boolean
          learning_document_id: string | null
          lesson_type: string
          module_id: string
          slug: string
          title: string
          updated_at: string
          video_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          duration_seconds?: number
          id?: string
          is_free_preview?: boolean
          is_published?: boolean
          learning_document_id?: string | null
          lesson_type?: string
          module_id: string
          slug: string
          title: string
          updated_at?: string
          video_url?: string | null
        }
        Update: {
          created_at?: string
          display_order?: number
          duration_seconds?: number
          id?: string
          is_free_preview?: boolean
          is_published?: boolean
          learning_document_id?: string | null
          lesson_type?: string
          module_id?: string
          slug?: string
          title?: string
          updated_at?: string
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "course_lessons_learning_document_id_fkey"
            columns: ["learning_document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_lessons_module_id_fkey"
            columns: ["module_id"]
            isOneToOne: false
            referencedRelation: "course_modules"
            referencedColumns: ["id"]
          },
        ]
      }
      course_modules: {
        Row: {
          course_id: string
          created_at: string
          display_order: number
          id: string
          is_published: boolean
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          created_at?: string
          display_order?: number
          id?: string
          is_published?: boolean
          title: string
          updated_at?: string
        }
        Update: {
          course_id?: string
          created_at?: string
          display_order?: number
          id?: string
          is_published?: boolean
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "course_modules_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          access_tier: string
          author_id: string | null
          created_at: string
          description: string | null
          id: string
          is_published: boolean
          price_inr: number
          slug: string
          thumbnail_url: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_tier?: string
          author_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_published?: boolean
          price_inr?: number
          slug: string
          thumbnail_url?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          access_tier?: string
          author_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_published?: boolean
          price_inr?: number
          slug?: string
          thumbnail_url?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      current_affairs_article_versions: {
        Row: {
          article_id: string
          checksum_sha256: string
          compiled_ast_json: Json | null
          created_at: string
          created_by: string | null
          exam_relevance_notes: Json | null
          headline: string
          id: string
          important_facts: NonNullable<Json>
          key_takeaways: NonNullable<Json>
          provenance_sources: NonNullable<Json>
          published_at: string | null
          reviewed_by: string | null
          status: string
          summary_md: string
          updated_at: string
          validation_flags: NonNullable<Json>
          version_number: number
        }
        ComputedFields: never
        Insert: {
          article_id: string
          checksum_sha256: string
          compiled_ast_json?: Json | null
          created_at?: string
          created_by?: string | null
          exam_relevance_notes?: Json | null
          headline: string
          id?: string
          important_facts?: NonNullable<Json>
          key_takeaways?: NonNullable<Json>
          provenance_sources?: NonNullable<Json>
          published_at?: string | null
          reviewed_by?: string | null
          status?: string
          summary_md: string
          updated_at?: string
          validation_flags?: NonNullable<Json>
          version_number: number
        }
        Update: {
          article_id?: string
          checksum_sha256?: string
          compiled_ast_json?: Json | null
          created_at?: string
          created_by?: string | null
          exam_relevance_notes?: Json | null
          headline?: string
          id?: string
          important_facts?: NonNullable<Json>
          key_takeaways?: NonNullable<Json>
          provenance_sources?: NonNullable<Json>
          published_at?: string | null
          reviewed_by?: string | null
          status?: string
          summary_md?: string
          updated_at?: string
          validation_flags?: NonNullable<Json>
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_article_versions_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_articles"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_articles: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          daily_quiz_mock_id: string | null
          id: string
          importance_tier: string
          news_date: string
          published_at: string | null
          published_version_id: string | null
          slug: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          created_by?: string | null
          daily_quiz_mock_id?: string | null
          id?: string
          importance_tier?: string
          news_date: string
          published_at?: string | null
          published_version_id?: string | null
          slug?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          daily_quiz_mock_id?: string | null
          id?: string
          importance_tier?: string
          news_date?: string
          published_at?: string | null
          published_version_id?: string | null
          slug?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_articles_daily_quiz_mock_id_fkey"
            columns: ["daily_quiz_mock_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_ca_articles_published_version"
            columns: ["published_version_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_article_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_exam_mappings: {
        Row: {
          article_id: string
          created_at: string
          display_priority: number
          exam_id: string
          id: string
          is_high_yield: boolean
          relevance_weight: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          display_priority?: number
          exam_id: string
          id?: string
          is_high_yield?: boolean
          relevance_weight?: string
        }
        Update: {
          article_id?: string
          created_at?: string
          display_priority?: number
          exam_id?: string
          id?: string
          is_high_yield?: boolean
          relevance_weight?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_exam_mappings_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "current_affairs_exam_mappings_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_learning_mappings: {
        Row: {
          article_id: string
          created_at: string
          display_order: number
          id: string
          learning_document_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          display_order?: number
          id?: string
          learning_document_id: string
        }
        Update: {
          article_id?: string
          created_at?: string
          display_order?: number
          id?: string
          learning_document_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_learning_mappings_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "current_affairs_learning_mappings_learning_document_id_fkey"
            columns: ["learning_document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_question_mappings: {
        Row: {
          article_id: string
          created_at: string
          display_order: number
          id: string
          question_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          display_order?: number
          id?: string
          question_id: string
        }
        Update: {
          article_id?: string
          created_at?: string
          display_order?: number
          id?: string
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_question_mappings_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "current_affairs_question_mappings_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_sources: {
        Row: {
          citation_context: string | null
          created_at: string
          id: string
          publisher: string
          retrieved_at: string
          tier: string
          title: string
          url: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          citation_context?: string | null
          created_at?: string
          id?: string
          publisher: string
          retrieved_at?: string
          tier: string
          title: string
          url: string
          version_id: string
        }
        Update: {
          citation_context?: string | null
          created_at?: string
          id?: string
          publisher?: string
          retrieved_at?: string
          tier?: string
          title?: string
          url?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_sources_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_article_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      current_affairs_taxonomy_mappings: {
        Row: {
          article_id: string
          created_at: string
          id: string
          is_primary: boolean
          relevance_score: number
          taxonomy_node_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          id?: string
          is_primary?: boolean
          relevance_score?: number
          taxonomy_node_id: string
        }
        Update: {
          article_id?: string
          created_at?: string
          id?: string
          is_primary?: boolean
          relevance_score?: number
          taxonomy_node_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "current_affairs_taxonomy_mappings_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "current_affairs_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "current_affairs_taxonomy_mappings_taxonomy_node_id_fkey"
            columns: ["taxonomy_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_practice_sessions: {
        Row: {
          accuracy_pct: number | null
          completed_at: string | null
          created_at: string
          id: string
          question_version_ids_json: NonNullable<Json>
          score: number | null
          session_mode: string
          status: string
          target_topic_ids_json: NonNullable<Json>
          test_attempt_id: string | null
          title: string
          total_questions: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy_pct?: number | null
          completed_at?: string | null
          created_at?: string
          id?: string
          question_version_ids_json: NonNullable<Json>
          score?: number | null
          session_mode: string
          status?: string
          target_topic_ids_json?: NonNullable<Json>
          test_attempt_id?: string | null
          title: string
          total_questions: number
          user_id: string
        }
        Update: {
          accuracy_pct?: number | null
          completed_at?: string | null
          created_at?: string
          id?: string
          question_version_ids_json?: NonNullable<Json>
          score?: number | null
          session_mode?: string
          status?: string
          target_topic_ids_json?: NonNullable<Json>
          test_attempt_id?: string | null
          title?: string
          total_questions?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_practice_sessions_test_attempt_id_fkey"
            columns: ["test_attempt_id"]
            isOneToOne: true
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_study_recommendations: {
        Row: {
          action_type: string
          completed_at: string | null
          course_lesson_id: string | null
          created_at: string
          custom_practice_id: string | null
          engine_version: string
          generated_at: string
          id: string
          learning_document_id: string | null
          priority_rank: number
          priority_score: number
          reason_code: string
          reason_text_snapshot: string
          recommendation_date: string
          signal_snapshot_json: NonNullable<Json>
          status: string
          topic_id: string | null
          topic_id_node_type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          completed_at?: string | null
          course_lesson_id?: string | null
          created_at?: string
          custom_practice_id?: string | null
          engine_version?: string
          generated_at?: string
          id?: string
          learning_document_id?: string | null
          priority_rank: number
          priority_score: number
          reason_code: string
          reason_text_snapshot: string
          recommendation_date?: string
          signal_snapshot_json?: NonNullable<Json>
          status?: string
          topic_id?: string | null
          topic_id_node_type?: never
          user_id: string
        }
        Update: {
          action_type?: string
          completed_at?: string | null
          course_lesson_id?: string | null
          created_at?: string
          custom_practice_id?: string | null
          engine_version?: string
          generated_at?: string
          id?: string
          learning_document_id?: string | null
          priority_rank?: number
          priority_score?: number
          reason_code?: string
          reason_text_snapshot?: string
          recommendation_date?: string
          signal_snapshot_json?: NonNullable<Json>
          status?: string
          topic_id?: string | null
          topic_id_node_type?: never
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_study_recommendations_course_lesson_id_fkey"
            columns: ["course_lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "daily_study_recommendations_custom_practice_id_fkey"
            columns: ["custom_practice_id"]
            isOneToOne: false
            referencedRelation: "custom_practice_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "daily_study_recommendations_learning_document_id_fkey"
            columns: ["learning_document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "daily_study_recommendations_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      descriptive_questions: {
        Row: {
          created_at: string
          difficulty: string
          evaluation_guidelines_md: string | null
          exam_id: string | null
          id: string
          is_published: boolean
          max_marks: number
          model_answer_md: string | null
          question_text: string
          slug: string
          subject_id: string | null
          subject_id_node_type: string | null
          time_limit_minutes: number | null
          title: string
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
          word_limit_max: number
          word_limit_min: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          difficulty?: string
          evaluation_guidelines_md?: string | null
          exam_id?: string | null
          id?: string
          is_published?: boolean
          max_marks?: number
          model_answer_md?: string | null
          question_text: string
          slug: string
          subject_id?: string | null
          subject_id_node_type?: never
          time_limit_minutes?: number | null
          title: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          word_limit_max?: number
          word_limit_min?: number | null
        }
        Update: {
          created_at?: string
          difficulty?: string
          evaluation_guidelines_md?: string | null
          exam_id?: string | null
          id?: string
          is_published?: boolean
          max_marks?: number
          model_answer_md?: string | null
          question_text?: string
          slug?: string
          subject_id?: string | null
          subject_id_node_type?: never
          time_limit_minutes?: number | null
          title?: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          word_limit_max?: number
          word_limit_min?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "descriptive_questions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "descriptive_questions_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "descriptive_questions_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      diagnostic_assessments: {
        Row: {
          created_at: string
          description: string | null
          exam_id: string
          id: string
          is_active: boolean
          mock_template_id: string
          target_duration_minutes: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          exam_id: string
          id?: string
          is_active?: boolean
          mock_template_id: string
          target_duration_minutes?: number
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          exam_id?: string
          id?: string
          is_active?: boolean
          mock_template_id?: string
          target_duration_minutes?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "diagnostic_assessments_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "diagnostic_assessments_mock_template_id_fkey"
            columns: ["mock_template_id"]
            isOneToOne: false
            referencedRelation: "mock_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      discount_coupons: {
        Row: {
          applicability_scope: string
          coupon_code: string
          created_at: string
          current_usage_count: number
          discount_type: string
          discount_value: number
          expires_at: string | null
          id: string
          is_active: boolean
          max_discount_inr: number | null
          max_total_usage: number | null
          max_usage_per_user: number
          min_order_inr: number
          starts_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          applicability_scope?: string
          coupon_code: string
          created_at?: string
          current_usage_count?: number
          discount_type: string
          discount_value: number
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_discount_inr?: number | null
          max_total_usage?: number | null
          max_usage_per_user?: number
          min_order_inr?: number
          starts_at?: string
          updated_at?: string
        }
        Update: {
          applicability_scope?: string
          coupon_code?: string
          created_at?: string
          current_usage_count?: number
          discount_type?: string
          discount_value?: number
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_discount_inr?: number | null
          max_total_usage?: number | null
          max_usage_per_user?: number
          min_order_inr?: number
          starts_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      discussion_messages: {
        Row: {
          author_id: string
          content_markdown: string
          created_at: string
          deleted_at: string | null
          id: string
          is_deleted: boolean
          is_faculty_verified: boolean
          parent_message_id: string | null
          thread_id: string
          updated_at: string
          upvote_count: number
          verified_at: string | null
          verified_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          author_id: string
          content_markdown: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_deleted?: boolean
          is_faculty_verified?: boolean
          parent_message_id?: string | null
          thread_id: string
          updated_at?: string
          upvote_count?: number
          verified_at?: string | null
          verified_by_user_id?: string | null
        }
        Update: {
          author_id?: string
          content_markdown?: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_deleted?: boolean
          is_faculty_verified?: boolean
          parent_message_id?: string | null
          thread_id?: string
          updated_at?: string
          upvote_count?: number
          verified_at?: string | null
          verified_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "discussion_messages_parent_message_id_fkey"
            columns: ["parent_message_id"]
            isOneToOne: false
            referencedRelation: "discussion_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discussion_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "discussion_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      discussion_moderation_flags: {
        Row: {
          created_at: string
          details: string | null
          id: string
          moderated_at: string | null
          moderated_by_user_id: string | null
          moderation_note: string | null
          reason: string
          reported_by_user_id: string
          resolution_action: string | null
          status: string
          target_id: string
          target_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          details?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by_user_id?: string | null
          moderation_note?: string | null
          reason: string
          reported_by_user_id: string
          resolution_action?: string | null
          status?: string
          target_id: string
          target_type: string
        }
        Update: {
          created_at?: string
          details?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by_user_id?: string | null
          moderation_note?: string | null
          reason?: string
          reported_by_user_id?: string
          resolution_action?: string | null
          status?: string
          target_id?: string
          target_type?: string
        }
        Relationships: []
      }
      discussion_threads: {
        Row: {
          accepted_answer_id: string | null
          author_id: string
          context_type: string
          created_at: string
          has_faculty_answer: boolean
          id: string
          is_pinned: boolean
          last_activity_at: string
          learning_document_id: string | null
          lesson_id: string | null
          message_count: number
          question_id: string | null
          status: string
          title: string
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
          upvote_count: number
          view_count: number
        }
        ComputedFields: never
        Insert: {
          accepted_answer_id?: string | null
          author_id: string
          context_type: string
          created_at?: string
          has_faculty_answer?: boolean
          id?: string
          is_pinned?: boolean
          last_activity_at?: string
          learning_document_id?: string | null
          lesson_id?: string | null
          message_count?: number
          question_id?: string | null
          status?: string
          title: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          upvote_count?: number
          view_count?: number
        }
        Update: {
          accepted_answer_id?: string | null
          author_id?: string
          context_type?: string
          created_at?: string
          has_faculty_answer?: boolean
          id?: string
          is_pinned?: boolean
          last_activity_at?: string
          learning_document_id?: string | null
          lesson_id?: string | null
          message_count?: number
          question_id?: string | null
          status?: string
          title?: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          upvote_count?: number
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "discussion_threads_learning_document_id_fkey"
            columns: ["learning_document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discussion_threads_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discussion_threads_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discussion_threads_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "fk_thread_accepted_answer"
            columns: ["accepted_answer_id"]
            isOneToOne: false
            referencedRelation: "discussion_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      discussion_votes: {
        Row: {
          created_at: string
          id: string
          message_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "discussion_votes_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "discussion_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      document_versions: {
        Row: {
          approved_by_user_id: string | null
          author_type: string
          blocks: Json | null
          blocks_hash: string | null
          blocks_schema_version: string | null
          compiled_artifact_hash: string | null
          compiled_artifact_storage_key: string | null
          compiler_version: string
          component_contract_version: string
          content_format: string
          created_at: string
          document_id: string
          id: string
          is_current: boolean
          is_published: boolean
          language: string
          lesson_meta: Json | null
          published_at: string | null
          review_status: string
          schema_version: string
          source_spec_hash: string | null
          source_spec_storage_key: string | null
          translated_from_version_id: string | null
          updated_at: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          approved_by_user_id?: string | null
          author_type?: string
          blocks?: Json | null
          blocks_hash?: string | null
          blocks_schema_version?: string | null
          compiled_artifact_hash?: string | null
          compiled_artifact_storage_key?: string | null
          compiler_version?: string
          component_contract_version?: string
          content_format?: string
          created_at?: string
          document_id: string
          id?: string
          is_current?: boolean
          is_published?: boolean
          language?: string
          lesson_meta?: Json | null
          published_at?: string | null
          review_status?: string
          schema_version?: string
          source_spec_hash?: string | null
          source_spec_storage_key?: string | null
          translated_from_version_id?: string | null
          updated_at?: string
          version_number: number
        }
        Update: {
          approved_by_user_id?: string | null
          author_type?: string
          blocks?: Json | null
          blocks_hash?: string | null
          blocks_schema_version?: string | null
          compiled_artifact_hash?: string | null
          compiled_artifact_storage_key?: string | null
          compiler_version?: string
          component_contract_version?: string
          content_format?: string
          created_at?: string
          document_id?: string
          id?: string
          is_current?: boolean
          is_published?: boolean
          language?: string
          lesson_meta?: Json | null
          published_at?: string | null
          review_status?: string
          schema_version?: string
          source_spec_hash?: string | null
          source_spec_storage_key?: string | null
          translated_from_version_id?: string | null
          updated_at?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "document_versions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_versions_translated_from_version_id_fkey"
            columns: ["translated_from_version_id"]
            isOneToOne: false
            referencedRelation: "document_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      email_events: {
        Row: {
          attempts: number
          created_at: string
          error_code: string | null
          event_key: string
          gateway_mode: string
          id: string
          kind: string
          provider_ref: string | null
          sent_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          error_code?: string | null
          event_key: string
          gateway_mode?: string
          id?: string
          kind: string
          provider_ref?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          error_code?: string | null
          event_key?: string
          gateway_mode?: string
          id?: string
          kind?: string
          provider_ref?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      evaluation_rubrics: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          criteria: NonNullable<Json>
          description: string | null
          exam_id: string | null
          id: string
          is_active: boolean
          max_total_score: number
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          criteria?: NonNullable<Json>
          description?: string | null
          exam_id?: string | null
          id?: string
          is_active?: boolean
          max_total_score?: number
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          criteria?: NonNullable<Json>
          description?: string | null
          exam_id?: string | null
          id?: string
          is_active?: boolean
          max_total_score?: number
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "evaluation_rubrics_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_announcements: {
        Row: {
          announcement_type: string
          created_at: string
          created_by_user_id: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          is_published: boolean
          official_source_url: string | null
          priority: string
          published_at: string
          summary: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          announcement_type: string
          created_at?: string
          created_by_user_id?: string | null
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          is_published?: boolean
          official_source_url?: string | null
          priority?: string
          published_at?: string
          summary: string
          title: string
          updated_at?: string
        }
        Update: {
          announcement_type?: string
          created_at?: string
          created_by_user_id?: string | null
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          is_published?: boolean
          official_source_url?: string | null
          priority?: string
          published_at?: string
          summary?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_announcements_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_announcements_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_categories: {
        Row: {
          created_at: string
          display_order: number
          icon_alt: string | null
          icon_key: string
          icon_path: string | null
          icon_sha256: string | null
          icon_updated_at: string | null
          id: string
          is_active: boolean
          is_internal: boolean
          name: string
          short_desc: string | null
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          icon_alt?: string | null
          icon_key?: string
          icon_path?: never
          icon_sha256?: string | null
          icon_updated_at?: string | null
          id?: string
          is_active?: boolean
          is_internal?: boolean
          name: string
          short_desc?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_order?: number
          icon_alt?: string | null
          icon_key?: string
          icon_path?: never
          icon_sha256?: string | null
          icon_updated_at?: string | null
          id?: string
          is_active?: boolean
          is_internal?: boolean
          name?: string
          short_desc?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      exam_claim_sources: {
        Row: {
          claim_id: string
          created_at: string
          page_or_clause_reference: string | null
          source_id: string
        }
        ComputedFields: never
        Insert: {
          claim_id: string
          created_at?: string
          page_or_clause_reference?: string | null
          source_id: string
        }
        Update: {
          claim_id?: string
          created_at?: string
          page_or_clause_reference?: string | null
          source_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_claim_sources_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "exam_claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_claim_sources_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "exam_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_claims: {
        Row: {
          claim_key: string
          created_at: string
          doc_version_id: string | null
          effective_end_date: string | null
          effective_start_date: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          stated_value: string
          updated_at: string
          value_data_type: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          claim_key: string
          created_at?: string
          doc_version_id?: string | null
          effective_end_date?: string | null
          effective_start_date?: string | null
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          stated_value: string
          updated_at?: string
          value_data_type?: string
          verification_status?: string
        }
        Update: {
          claim_key?: string
          created_at?: string
          doc_version_id?: string | null
          effective_end_date?: string | null
          effective_start_date?: string | null
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          stated_value?: string
          updated_at?: string
          value_data_type?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_claims_doc_version_id_fkey"
            columns: ["doc_version_id"]
            isOneToOne: false
            referencedRelation: "exam_doc_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_claims_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_claims_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_course_launches: {
        Row: {
          changed_at: string
          changed_by_email: string
          coverage: NonNullable<Json>
          exam_cycle_id: string | null
          exam_id: string
          id: string
          launched_at: string
          launched_by: string | null
          launched_by_email: string
          status: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by_email: string
          coverage: NonNullable<Json>
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          launched_at?: string
          launched_by?: string | null
          launched_by_email: string
          status: string
        }
        Update: {
          changed_at?: string
          changed_by_email?: string
          coverage?: NonNullable<Json>
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          launched_at?: string
          launched_by?: string | null
          launched_by_email?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_course_launches_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_course_launches_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_cutoff_benchmarks: {
        Row: {
          category: string
          created_at: string
          cutoff_marks: number
          cutoff_pct: number | null
          exam_cycle_id: string
          exam_id: string
          id: string
          provenance_notes: string | null
          stage: string
          total_marks: number
          year: number
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          cutoff_marks: number
          cutoff_pct?: never
          exam_cycle_id: string
          exam_id: string
          id?: string
          provenance_notes?: string | null
          stage?: string
          total_marks: number
          year: number
        }
        Update: {
          category?: string
          created_at?: string
          cutoff_marks?: number
          cutoff_pct?: never
          exam_cycle_id?: string
          exam_id?: string
          id?: string
          provenance_notes?: string | null
          stage?: string
          total_marks?: number
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "exam_cutoff_benchmarks_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_cutoff_benchmarks_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_cycles: {
        Row: {
          admit_card_date: string | null
          application_end_date: string | null
          application_start_date: string | null
          created_at: string
          cycle_year: number
          dates_tentative: boolean
          exam_id: string
          exam_window_end: string | null
          exam_window_start: string | null
          id: string
          notification_date: string | null
          official_notice_url: string | null
          result_date: string | null
          status: string
          total_vacancies: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admit_card_date?: string | null
          application_end_date?: string | null
          application_start_date?: string | null
          created_at?: string
          cycle_year: number
          dates_tentative?: boolean
          exam_id: string
          exam_window_end?: string | null
          exam_window_start?: string | null
          id?: string
          notification_date?: string | null
          official_notice_url?: string | null
          result_date?: string | null
          status?: string
          total_vacancies?: number | null
          updated_at?: string
        }
        Update: {
          admit_card_date?: string | null
          application_end_date?: string | null
          application_start_date?: string | null
          created_at?: string
          cycle_year?: number
          dates_tentative?: boolean
          exam_id?: string
          exam_window_end?: string | null
          exam_window_start?: string | null
          id?: string
          notification_date?: string | null
          official_notice_url?: string | null
          result_date?: string | null
          status?: string
          total_vacancies?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_cycles_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_doc_review_checks: {
        Row: {
          checked_at: string
          point_id: string
          reviewer_id: string
          version_id: string
          via_bulk: boolean
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          point_id: string
          reviewer_id: string
          version_id: string
          via_bulk?: boolean
        }
        Update: {
          checked_at?: string
          point_id?: string
          reviewer_id?: string
          version_id?: string
          via_bulk?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "exam_doc_review_checks_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "exam_doc_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_doc_versions: {
        Row: {
          approved_by_user_id: string | null
          author_type: string
          compiled_artifact_hash: string | null
          compiled_artifact_storage_key: string | null
          compiled_mdx: string | null
          created_at: string
          document_id: string
          id: string
          is_published: boolean
          published_at: string | null
          review_feedback: string | null
          review_status: string
          reviewed_at: string | null
          schema_version: string
          source_spec_hash: string | null
          source_spec_storage_key: string | null
          structured_payload: NonNullable<Json>
          updated_at: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          approved_by_user_id?: string | null
          author_type?: string
          compiled_artifact_hash?: string | null
          compiled_artifact_storage_key?: string | null
          compiled_mdx?: string | null
          created_at?: string
          document_id: string
          id?: string
          is_published?: boolean
          published_at?: string | null
          review_feedback?: string | null
          review_status?: string
          reviewed_at?: string | null
          schema_version?: string
          source_spec_hash?: string | null
          source_spec_storage_key?: string | null
          structured_payload?: NonNullable<Json>
          updated_at?: string
          version_number?: number
        }
        Update: {
          approved_by_user_id?: string | null
          author_type?: string
          compiled_artifact_hash?: string | null
          compiled_artifact_storage_key?: string | null
          compiled_mdx?: string | null
          created_at?: string
          document_id?: string
          id?: string
          is_published?: boolean
          published_at?: string | null
          review_feedback?: string | null
          review_status?: string
          reviewed_at?: string | null
          schema_version?: string
          source_spec_hash?: string | null
          source_spec_storage_key?: string | null
          structured_payload?: NonNullable<Json>
          updated_at?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "exam_doc_versions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "exam_knowledge_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_knowledge_documents: {
        Row: {
          canonical_slug: string
          created_at: string
          current_published_version_id: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          language: string
          module_key: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          canonical_slug: string
          created_at?: string
          current_published_version_id?: string | null
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          language?: string
          module_key: string
          status?: string
          updated_at?: string
        }
        Update: {
          canonical_slug?: string
          created_at?: string
          current_published_version_id?: string | null
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          language?: string
          module_key?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_knowledge_documents_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_knowledge_documents_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_exam_docs_current_pub_version"
            columns: ["current_published_version_id"]
            isOneToOne: false
            referencedRelation: "exam_doc_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_node_notes: {
        Row: {
          blocks: NonNullable<Json>
          blocks_hash: string
          created_at: string
          created_by_email: string
          exam_id: string
          id: string
          language: string
          meta: NonNullable<Json>
          node_id: string
          published_at: string | null
          published_by_email: string | null
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          blocks: NonNullable<Json>
          blocks_hash: string
          created_at?: string
          created_by_email: string
          exam_id: string
          id?: string
          language: string
          meta: NonNullable<Json>
          node_id: string
          published_at?: string | null
          published_by_email?: string | null
          status?: string
          updated_at?: string
          version: number
        }
        Update: {
          blocks?: NonNullable<Json>
          blocks_hash?: string
          created_at?: string
          created_by_email?: string
          exam_id?: string
          id?: string
          language?: string
          meta?: NonNullable<Json>
          node_id?: string
          published_at?: string | null
          published_by_email?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "exam_node_notes_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_node_notes_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_patterns: {
        Row: {
          created_at: string
          description: string | null
          duration_minutes: number
          exam_cycle_id: string
          id: string
          is_active: boolean
          max_passage_sets_per_section: number
          name: string
          negative_mark_value: number
          negative_marking_type: string
          passing_marks: number | null
          tier_name: string
          total_marks: number
          total_questions: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          duration_minutes: number
          exam_cycle_id: string
          id?: string
          is_active?: boolean
          max_passage_sets_per_section?: number
          name: string
          negative_mark_value?: number
          negative_marking_type?: string
          passing_marks?: number | null
          tier_name?: string
          total_marks: number
          total_questions: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          duration_minutes?: number
          exam_cycle_id?: string
          id?: string
          is_active?: boolean
          max_passage_sets_per_section?: number
          name?: string
          negative_mark_value?: number
          negative_marking_type?: string
          passing_marks?: number | null
          tier_name?: string
          total_marks?: number
          total_questions?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_patterns_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_posts: {
        Row: {
          classification_group: string | null
          cpc_basic_pay_max: number | null
          cpc_basic_pay_min: number | null
          created_at: string
          department: string | null
          display_order: number
          exam_id: string
          grade_pay: number | null
          id: string
          is_active: boolean
          is_gazetted: boolean
          ministry: string | null
          pay_level: number
          post_code: string | null
          post_name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          classification_group?: string | null
          cpc_basic_pay_max?: number | null
          cpc_basic_pay_min?: number | null
          created_at?: string
          department?: string | null
          display_order?: number
          exam_id: string
          grade_pay?: number | null
          id?: string
          is_active?: boolean
          is_gazetted?: boolean
          ministry?: string | null
          pay_level?: number
          post_code?: string | null
          post_name: string
          updated_at?: string
        }
        Update: {
          classification_group?: string | null
          cpc_basic_pay_max?: number | null
          cpc_basic_pay_min?: number | null
          created_at?: string
          department?: string | null
          display_order?: number
          exam_id?: string
          grade_pay?: number | null
          id?: string
          is_active?: boolean
          is_gazetted?: boolean
          ministry?: string | null
          pay_level?: number
          post_code?: string | null
          post_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_posts_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_question_mappings: {
        Row: {
          created_at: string
          exam_id: string
          id: string
          question_id: string
          relevance_score: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          exam_id: string
          id?: string
          question_id: string
          relevance_score?: number | null
        }
        Update: {
          created_at?: string
          exam_id?: string
          id?: string
          question_id?: string
          relevance_score?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "exam_question_mappings_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_question_mappings_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_selection_stages: {
        Row: {
          archived_at: string | null
          as_of_date: string | null
          created_at: string
          created_by: string | null
          created_by_email: string
          details: NonNullable<Json>
          exam_cycle_id: string | null
          exam_id: string
          id: string
          name: string
          nature: string
          paper_name: string | null
          position: number
          published_at: string | null
          published_by: string | null
          source_url: string | null
          stage_kind: string
          status: string
          uncertain: boolean
          uncertain_reason: string | null
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          as_of_date?: string | null
          created_at?: string
          created_by?: string | null
          created_by_email: string
          details?: NonNullable<Json>
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          name: string
          nature: string
          paper_name?: string | null
          position: number
          published_at?: string | null
          published_by?: string | null
          source_url?: string | null
          stage_kind: string
          status?: string
          uncertain?: boolean
          uncertain_reason?: string | null
        }
        Update: {
          archived_at?: string | null
          as_of_date?: string | null
          created_at?: string
          created_by?: string | null
          created_by_email?: string
          details?: NonNullable<Json>
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          name?: string
          nature?: string
          paper_name?: string | null
          position?: number
          published_at?: string | null
          published_by?: string | null
          source_url?: string | null
          stage_kind?: string
          status?: string
          uncertain?: boolean
          uncertain_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "exam_selection_stages_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_selection_stages_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_sources: {
        Row: {
          created_at: string
          document_checksum: string | null
          effective_date: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          issuing_authority: string
          notes: string | null
          published_date: string | null
          source_type: string
          source_url: string
          title: string
          updated_at: string
          verification_status: string
          verified_at: string | null
          verified_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_checksum?: string | null
          effective_date?: string | null
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          issuing_authority: string
          notes?: string | null
          published_date?: string | null
          source_type: string
          source_url: string
          title: string
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
          verified_by_user_id?: string | null
        }
        Update: {
          created_at?: string
          document_checksum?: string | null
          effective_date?: string | null
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          issuing_authority?: string
          notes?: string | null
          published_date?: string | null
          source_type?: string
          source_url?: string
          title?: string
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
          verified_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "exam_sources_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_sources_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_syllabus_canonical_mappings: {
        Row: {
          candidate_matches: Json | null
          canonical_node_id: string | null
          canonical_node_type: string | null
          created_at: string
          id: string
          mapping_weight: number | null
          match_confidence: number
          match_method: string | null
          match_notes: string | null
          match_status: string
          position: number | null
          reconciliation_metadata: Json | null
          reviewed_at: string | null
          reviewed_by: string | null
          rollup_topic_id: string | null
          syllabus_node_id: string
          topic_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          candidate_matches?: Json | null
          canonical_node_id?: string | null
          canonical_node_type?: string | null
          created_at?: string
          id?: string
          mapping_weight?: number | null
          match_confidence?: number
          match_method?: string | null
          match_notes?: string | null
          match_status: string
          position?: number | null
          reconciliation_metadata?: Json | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          rollup_topic_id?: string | null
          syllabus_node_id: string
          topic_id?: never
          updated_at?: string
        }
        Update: {
          candidate_matches?: Json | null
          canonical_node_id?: string | null
          canonical_node_type?: string | null
          created_at?: string
          id?: string
          mapping_weight?: number | null
          match_confidence?: number
          match_method?: string | null
          match_notes?: string | null
          match_status?: string
          position?: number | null
          reconciliation_metadata?: Json | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          rollup_topic_id?: string | null
          syllabus_node_id?: string
          topic_id?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_syllabus_canonical_mappings_syllabus_node_id_fkey"
            columns: ["syllabus_node_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_syllabus_canonical_mappings_topic_fkey"
            columns: ["canonical_node_id", "canonical_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      exam_syllabus_nodes: {
        Row: {
          choice_group: string | null
          created_at: string
          description: string | null
          display_order: number
          expected_questions_max: number | null
          expected_questions_min: number | null
          id: string
          is_mandatory: boolean
          metadata: NonNullable<Json>
          node_depth: number
          node_kind: string
          parent_node_id: string | null
          raw_slug: string
          raw_title: string
          required_cognitive_depth: string | null
          syllabus_version_id: string
          updated_at: string
          weightage_tier: string | null
        }
        ComputedFields: never
        Insert: {
          choice_group?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          expected_questions_max?: number | null
          expected_questions_min?: number | null
          id?: string
          is_mandatory?: boolean
          metadata?: NonNullable<Json>
          node_depth: number
          node_kind?: string
          parent_node_id?: string | null
          raw_slug: string
          raw_title: string
          required_cognitive_depth?: string | null
          syllabus_version_id: string
          updated_at?: string
          weightage_tier?: string | null
        }
        Update: {
          choice_group?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          expected_questions_max?: number | null
          expected_questions_min?: number | null
          id?: string
          is_mandatory?: boolean
          metadata?: NonNullable<Json>
          node_depth?: number
          node_kind?: string
          parent_node_id?: string | null
          raw_slug?: string
          raw_title?: string
          required_cognitive_depth?: string | null
          syllabus_version_id?: string
          updated_at?: string
          weightage_tier?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "exam_syllabus_nodes_parent_node_id_fkey"
            columns: ["parent_node_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_syllabus_nodes_syllabus_version_id_fkey"
            columns: ["syllabus_version_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_syllabus_versions: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          is_active: boolean
          metadata: NonNullable<Json>
          published_at: string | null
          published_by: string | null
          raw_payload_hash: string | null
          source_document_id: string | null
          source_kind: string
          status: string
          supersedes_version_id: string | null
          tier: string | null
          updated_at: string
          version_number: number
          version_tag: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          is_active?: boolean
          metadata?: NonNullable<Json>
          published_at?: string | null
          published_by?: string | null
          raw_payload_hash?: string | null
          source_document_id?: string | null
          source_kind?: string
          status?: string
          supersedes_version_id?: string | null
          tier?: string | null
          updated_at?: string
          version_number: number
          version_tag: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          is_active?: boolean
          metadata?: NonNullable<Json>
          published_at?: string | null
          published_by?: string | null
          raw_payload_hash?: string | null
          source_document_id?: string | null
          source_kind?: string
          status?: string
          supersedes_version_id?: string | null
          tier?: string | null
          updated_at?: string
          version_number?: number
          version_tag?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_syllabus_versions_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_syllabus_versions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_syllabus_versions_source_document_id_fkey"
            columns: ["source_document_id"]
            isOneToOne: false
            referencedRelation: "exam_knowledge_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exam_syllabus_versions_supersedes_version_id_fkey"
            columns: ["supersedes_version_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      exams: {
        Row: {
          category: string
          category_id: string
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          logo_override_alt: string | null
          logo_override_path: string | null
          logo_override_sha256: string | null
          org_id: string
          require_subtopic_on_publish: boolean
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          category_id?: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          logo_override_alt?: string | null
          logo_override_path?: never
          logo_override_sha256?: string | null
          org_id: string
          require_subtopic_on_publish?: boolean
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          category_id?: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          logo_override_alt?: string | null
          logo_override_path?: never
          logo_override_sha256?: string | null
          org_id?: string
          require_subtopic_on_publish?: boolean
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exams_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "exam_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exams_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "conducting_orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      flashcard_decks: {
        Row: {
          access_tier: string
          author_id: string | null
          card_count: number
          created_at: string
          description: string | null
          exam_id: string | null
          id: string
          is_curated: boolean
          is_published: boolean
          slug: string
          subject_id: string | null
          subject_id_node_type: string | null
          title_en: string
          title_hi: string | null
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_tier?: string
          author_id?: string | null
          card_count?: number
          created_at?: string
          description?: string | null
          exam_id?: string | null
          id?: string
          is_curated?: boolean
          is_published?: boolean
          slug: string
          subject_id?: string | null
          subject_id_node_type?: never
          title_en: string
          title_hi?: string | null
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
        }
        Update: {
          access_tier?: string
          author_id?: string | null
          card_count?: number
          created_at?: string
          description?: string | null
          exam_id?: string | null
          id?: string
          is_curated?: boolean
          is_published?: boolean
          slug?: string
          subject_id?: string | null
          subject_id_node_type?: never
          title_en?: string
          title_hi?: string | null
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "flashcard_decks_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flashcard_decks_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "flashcard_decks_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      flashcards: {
        Row: {
          back_markdown_en: string
          back_markdown_hi: string | null
          card_order: number
          created_at: string
          deck_id: string
          explanation: string | null
          front_markdown_en: string
          front_markdown_hi: string | null
          hint: string | null
          id: string
          is_active: boolean
          latex_formulas: string[] | null
          mnemonic_en: string | null
          mnemonic_hi: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          back_markdown_en: string
          back_markdown_hi?: string | null
          card_order?: number
          created_at?: string
          deck_id: string
          explanation?: string | null
          front_markdown_en: string
          front_markdown_hi?: string | null
          hint?: string | null
          id?: string
          is_active?: boolean
          latex_formulas?: string[] | null
          mnemonic_en?: string | null
          mnemonic_hi?: string | null
          updated_at?: string
        }
        Update: {
          back_markdown_en?: string
          back_markdown_hi?: string | null
          card_order?: number
          created_at?: string
          deck_id?: string
          explanation?: string | null
          front_markdown_en?: string
          front_markdown_hi?: string | null
          hint?: string | null
          id?: string
          is_active?: boolean
          latex_formulas?: string[] | null
          mnemonic_en?: string | null
          mnemonic_hi?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "flashcards_deck_id_fkey"
            columns: ["deck_id"]
            isOneToOne: false
            referencedRelation: "flashcard_decks"
            referencedColumns: ["id"]
          },
        ]
      }
      founding_offer: {
        Row: {
          id: boolean
          sold: number
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          sold?: number
        }
        Update: {
          id?: boolean
          sold?: number
        }
        Relationships: []
      }
      founding_seats: {
        Row: {
          gateway_mode: string
          order_id: string
          over_limit: boolean
          plan_code: string
          taken_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          gateway_mode: string
          order_id: string
          over_limit?: boolean
          plan_code: string
          taken_at?: string
          user_id: string
        }
        Update: {
          gateway_mode?: string
          order_id?: string
          over_limit?: boolean
          plan_code?: string
          taken_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "founding_seats_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      gamification_events: {
        Row: {
          actual_coins_awarded: number
          calculated_coins: number
          event_type: string
          id: string
          idempotency_key: string
          metadata: Json | null
          occurred_at: string
          policy_version: string
          processed_at: string | null
          reason_code: string
          reward_status: string
          source_id: string | null
          source_type: string
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          actual_coins_awarded?: number
          calculated_coins?: number
          event_type: string
          id?: string
          idempotency_key: string
          metadata?: Json | null
          occurred_at?: string
          policy_version?: string
          processed_at?: string | null
          reason_code?: string
          reward_status?: string
          source_id?: string | null
          source_type: string
          user_id: string
          verification_status?: string
        }
        Update: {
          actual_coins_awarded?: number
          calculated_coins?: number
          event_type?: string
          id?: string
          idempotency_key?: string
          metadata?: Json | null
          occurred_at?: string
          policy_version?: string
          processed_at?: string | null
          reason_code?: string
          reward_status?: string
          source_id?: string | null
          source_type?: string
          user_id?: string
          verification_status?: string
        }
        Relationships: []
      }
      institute_batches: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          description: string | null
          end_date: string | null
          id: string
          institute_id: string
          max_capacity: number
          name: string
          settings: NonNullable<Json>
          slug: string
          start_date: string | null
          status: string
          target_exam_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          end_date?: string | null
          id?: string
          institute_id: string
          max_capacity?: number
          name: string
          settings?: NonNullable<Json>
          slug: string
          start_date?: string | null
          status?: string
          target_exam_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          end_date?: string | null
          id?: string
          institute_id?: string
          max_capacity?: number
          name?: string
          settings?: NonNullable<Json>
          slug?: string
          start_date?: string | null
          status?: string
          target_exam_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "institute_batches_institute_id_fkey"
            columns: ["institute_id"]
            isOneToOne: false
            referencedRelation: "institutes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "institute_batches_target_exam_id_fkey"
            columns: ["target_exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      institutes: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_verified: boolean
          logo_url: string | null
          name: string
          owner_user_id: string
          settings: NonNullable<Json>
          slug: string
          status: string
          updated_at: string
          website_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_verified?: boolean
          logo_url?: string | null
          name: string
          owner_user_id: string
          settings?: NonNullable<Json>
          slug: string
          status?: string
          updated_at?: string
          website_url?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_verified?: boolean
          logo_url?: string | null
          name?: string
          owner_user_id?: string
          settings?: NonNullable<Json>
          slug?: string
          status?: string
          updated_at?: string
          website_url?: string | null
        }
        Relationships: []
      }
      leaderboard_weekly_snapshots: {
        Row: {
          accuracy_pct: number | null
          exam_id: string | null
          id: string
          leaderboard_type: string
          questions_attempted_count: number
          rank: number
          score_value: number
          snapshot_generated_at: string
          study_minutes: number
          tasks_completed_count: number
          user_id: string
          week_start_date: string
        }
        ComputedFields: never
        Insert: {
          accuracy_pct?: number | null
          exam_id?: string | null
          id?: string
          leaderboard_type: string
          questions_attempted_count?: number
          rank: number
          score_value?: number
          snapshot_generated_at?: string
          study_minutes?: number
          tasks_completed_count?: number
          user_id: string
          week_start_date: string
        }
        Update: {
          accuracy_pct?: number | null
          exam_id?: string | null
          id?: string
          leaderboard_type?: string
          questions_attempted_count?: number
          rank?: number
          score_value?: number
          snapshot_generated_at?: string
          study_minutes?: number
          tasks_completed_count?: number
          user_id?: string
          week_start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "leaderboard_weekly_snapshots_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_activity_events: {
        Row: {
          event_type: string
          id: string
          idempotency_key: string | null
          metadata: Json | null
          occurred_at: string
          resource_slug: string
          time_spent_seconds: number
          topic_id: string
          topic_id_node_type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          event_type: string
          id?: string
          idempotency_key?: string | null
          metadata?: Json | null
          occurred_at?: string
          resource_slug: string
          time_spent_seconds?: number
          topic_id: string
          topic_id_node_type?: never
          user_id: string
        }
        Update: {
          event_type?: string
          id?: string
          idempotency_key?: string | null
          metadata?: Json | null
          occurred_at?: string
          resource_slug?: string
          time_spent_seconds?: number
          topic_id?: string
          topic_id_node_type?: never
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_activity_events_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      learning_assets: {
        Row: {
          access_class: string
          alt_text: string
          aspect_ratio: number | null
          asset_type: string
          attribution: string | null
          byte_size: number
          caption: string | null
          created_at: string
          height: number | null
          id: string
          is_sanitized_svg: boolean
          language: string
          mime_type: string
          original_filename: string | null
          sha256_hash: string
          status: string
          storage_bucket: string
          storage_key: string
          storage_provider: string
          updated_at: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          access_class?: string
          alt_text: string
          aspect_ratio?: number | null
          asset_type: string
          attribution?: string | null
          byte_size: number
          caption?: string | null
          created_at?: string
          height?: number | null
          id?: string
          is_sanitized_svg?: boolean
          language?: string
          mime_type: string
          original_filename?: string | null
          sha256_hash: string
          status?: string
          storage_bucket?: string
          storage_key: string
          storage_provider?: string
          updated_at?: string
          width?: number | null
        }
        Update: {
          access_class?: string
          alt_text?: string
          aspect_ratio?: number | null
          asset_type?: string
          attribution?: string | null
          byte_size?: number
          caption?: string | null
          created_at?: string
          height?: number | null
          id?: string
          is_sanitized_svg?: boolean
          language?: string
          mime_type?: string
          original_filename?: string | null
          sha256_hash?: string
          status?: string
          storage_bucket?: string
          storage_key?: string
          storage_provider?: string
          updated_at?: string
          width?: number | null
        }
        Relationships: []
      }
      learning_content_artifacts: {
        Row: {
          access_class: string
          artifact_type: string
          byte_size: number
          compiler_version: string
          content_version_id: string | null
          created_at: string
          id: string
          is_renderable: boolean
          is_source_artifact: boolean
          language: string
          learning_unit_id: string
          mime_type: string
          published_at: string | null
          schema_version: string
          sha256_hash: string
          status: string
          storage_bucket: string
          storage_key: string
          storage_provider: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_class?: string
          artifact_type: string
          byte_size: number
          compiler_version?: string
          content_version_id?: string | null
          created_at?: string
          id?: string
          is_renderable?: boolean
          is_source_artifact?: boolean
          language?: string
          learning_unit_id: string
          mime_type?: string
          published_at?: string | null
          schema_version?: string
          sha256_hash: string
          status?: string
          storage_bucket?: string
          storage_key: string
          storage_provider?: string
          updated_at?: string
        }
        Update: {
          access_class?: string
          artifact_type?: string
          byte_size?: number
          compiler_version?: string
          content_version_id?: string | null
          created_at?: string
          id?: string
          is_renderable?: boolean
          is_source_artifact?: boolean
          language?: string
          learning_unit_id?: string
          mime_type?: string
          published_at?: string | null
          schema_version?: string
          sha256_hash?: string
          status?: string
          storage_bucket?: string
          storage_key?: string
          storage_provider?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_content_artifacts_learning_unit_id_fkey"
            columns: ["learning_unit_id"]
            isOneToOne: false
            referencedRelation: "learning_units"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_documents: {
        Row: {
          access_level: string
          canonical_slug: string
          created_at: string
          current_published_version_id: string | null
          document_type: string
          id: string
          is_test_content: boolean
          learning_unit_id: string | null
          node_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_level?: string
          canonical_slug: string
          created_at?: string
          current_published_version_id?: string | null
          document_type: string
          id?: string
          is_test_content?: boolean
          learning_unit_id?: string | null
          node_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          access_level?: string
          canonical_slug?: string
          created_at?: string
          current_published_version_id?: string | null
          document_type?: string
          id?: string
          is_test_content?: boolean
          learning_unit_id?: string | null
          node_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_learning_doc_current_published_version"
            columns: ["current_published_version_id"]
            isOneToOne: false
            referencedRelation: "document_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_documents_learning_unit_id_fkey"
            columns: ["learning_unit_id"]
            isOneToOne: false
            referencedRelation: "learning_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_documents_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_unit_asset_bindings: {
        Row: {
          artifact_id: string | null
          asset_id: string
          created_at: string
          id: string
          learning_unit_id: string
          usage_context: string
        }
        ComputedFields: never
        Insert: {
          artifact_id?: string | null
          asset_id: string
          created_at?: string
          id?: string
          learning_unit_id: string
          usage_context?: string
        }
        Update: {
          artifact_id?: string | null
          asset_id?: string
          created_at?: string
          id?: string
          learning_unit_id?: string
          usage_context?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_unit_asset_bindings_artifact_id_fkey"
            columns: ["artifact_id"]
            isOneToOne: false
            referencedRelation: "learning_content_artifacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_unit_asset_bindings_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "learning_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_unit_asset_bindings_learning_unit_id_fkey"
            columns: ["learning_unit_id"]
            isOneToOne: false
            referencedRelation: "learning_units"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_units: {
        Row: {
          created_at: string
          display_order: number
          estimated_minutes: number
          id: string
          is_active: boolean
          slug: string
          subtopic_id: string | null
          subtopic_id_node_type: string | null
          title: string
          topic_id: string
          topic_id_node_type: string | null
          unit_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          estimated_minutes?: number
          id?: string
          is_active?: boolean
          slug: string
          subtopic_id?: string | null
          subtopic_id_node_type?: never
          title: string
          topic_id: string
          topic_id_node_type?: never
          unit_type: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_order?: number
          estimated_minutes?: number
          id?: string
          is_active?: boolean
          slug?: string
          subtopic_id?: string | null
          subtopic_id_node_type?: never
          title?: string
          topic_id?: string
          topic_id_node_type?: never
          unit_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_units_subtopic_id_node_fkey"
            columns: ["subtopic_id", "subtopic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "learning_units_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      lesson_quick_check_attempts: {
        Row: {
          attempted_at: string
          block_id: string
          document_id: string
          is_correct: boolean
          language: string
          option_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string
          block_id: string
          document_id: string
          is_correct: boolean
          language: string
          option_id: string
          user_id: string
        }
        Update: {
          attempted_at?: string
          block_id?: string
          document_id?: string
          is_correct?: boolean
          language?: string
          option_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_quick_check_attempts_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      lesson_reading_sessions: {
        Row: {
          document_id: string
          end_reached_at: string | null
          last_block_id: string | null
          started_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          document_id: string
          end_reached_at?: string | null
          last_block_id?: string | null
          started_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          document_id?: string
          end_reached_at?: string | null
          last_block_id?: string | null
          started_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_reading_sessions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      mistake_cognitive_types: {
        Row: {
          created_at: string
          default_remediation_action: string
          description: string
          display_order: number
          id: string
          is_active: boolean
          name: string
          remediation_guidance: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_remediation_action: string
          description: string
          display_order?: number
          id: string
          is_active?: boolean
          name: string
          remediation_guidance: string
        }
        Update: {
          created_at?: string
          default_remediation_action?: string
          description?: string
          display_order?: number
          id?: string
          is_active?: boolean
          name?: string
          remediation_guidance?: string
        }
        Relationships: []
      }
      mock_questions: {
        Row: {
          created_at: string
          id: string
          marks: number
          mock_section_id: string
          mock_test_id: string
          negative_mark: number
          question_order: number
          question_version_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          marks?: number
          mock_section_id: string
          mock_test_id: string
          negative_mark?: number
          question_order: number
          question_version_id: string
        }
        Update: {
          created_at?: string
          id?: string
          marks?: number
          mock_section_id?: string
          mock_test_id?: string
          negative_mark?: number
          question_order?: number
          question_version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_mock_questions_section_test"
            columns: ["mock_section_id", "mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_sections"
            referencedColumns: ["id", "mock_test_id"]
          },
          {
            foreignKeyName: "mock_questions_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mock_questions_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      mock_sections: {
        Row: {
          choice_group: string | null
          created_at: string
          duration_minutes: number | null
          id: string
          marks_per_question: number
          mock_test_id: string
          negative_mark: number
          num_questions: number
          section_name: string
          section_order: number
          subject_id: string
          subject_id_node_type: string | null
        }
        ComputedFields: never
        Insert: {
          choice_group?: string | null
          created_at?: string
          duration_minutes?: number | null
          id?: string
          marks_per_question?: number
          mock_test_id: string
          negative_mark?: number
          num_questions: number
          section_name: string
          section_order?: number
          subject_id: string
          subject_id_node_type?: never
        }
        Update: {
          choice_group?: string | null
          created_at?: string
          duration_minutes?: number | null
          id?: string
          marks_per_question?: number
          mock_test_id?: string
          negative_mark?: number
          num_questions?: number
          section_name?: string
          section_order?: number
          subject_id?: string
          subject_id_node_type?: never
        }
        Relationships: [
          {
            foreignKeyName: "mock_sections_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mock_sections_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      mock_templates: {
        Row: {
          created_at: string
          daily_weekday: number | null
          description: string | null
          exam_cycle_id: string
          exam_id: string
          id: string
          is_active: boolean
          is_free: boolean
          mock_kind: string
          pattern_id: string
          slug: string
          test_type: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          daily_weekday?: number | null
          description?: string | null
          exam_cycle_id: string
          exam_id: string
          id?: string
          is_active?: boolean
          is_free?: boolean
          mock_kind?: string
          pattern_id: string
          slug: string
          test_type?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          daily_weekday?: number | null
          description?: string | null
          exam_cycle_id?: string
          exam_id?: string
          id?: string
          is_active?: boolean
          is_free?: boolean
          mock_kind?: string
          pattern_id?: string
          slug?: string
          test_type?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mock_templates_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mock_templates_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mock_templates_pattern_id_fkey"
            columns: ["pattern_id"]
            isOneToOne: false
            referencedRelation: "exam_patterns"
            referencedColumns: ["id"]
          },
        ]
      }
      mock_tests: {
        Row: {
          created_at: string
          created_for_user_id: string | null
          duration_minutes: number
          expires_at: string | null
          generation_metadata: NonNullable<Json>
          id: string
          is_dynamic: boolean
          is_free: boolean
          lifecycle_status: string
          medium: string | null
          published_at: string | null
          scheduled_for: string | null
          series_id: string | null
          slug: string
          status: string
          template_id: string
          title: string
          total_marks: number
          total_questions: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_for_user_id?: string | null
          duration_minutes: number
          expires_at?: string | null
          generation_metadata?: NonNullable<Json>
          id?: string
          is_dynamic?: boolean
          is_free?: boolean
          lifecycle_status?: string
          medium?: string | null
          published_at?: string | null
          scheduled_for?: string | null
          series_id?: string | null
          slug: string
          status?: string
          template_id: string
          title: string
          total_marks: number
          total_questions: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_for_user_id?: string | null
          duration_minutes?: number
          expires_at?: string | null
          generation_metadata?: NonNullable<Json>
          id?: string
          is_dynamic?: boolean
          is_free?: boolean
          lifecycle_status?: string
          medium?: string | null
          published_at?: string | null
          scheduled_for?: string | null
          series_id?: string | null
          slug?: string
          status?: string
          template_id?: string
          title?: string
          total_marks?: number
          total_questions?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mock_tests_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "test_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mock_tests_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "mock_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_templates: {
        Row: {
          action_url_template: string | null
          body_template: string
          category: string
          channel: string
          created_at: string
          icon_name: string | null
          id: string
          is_active: boolean
          priority: string
          template_code: string
          title_template: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          action_url_template?: string | null
          body_template: string
          category: string
          channel?: string
          created_at?: string
          icon_name?: string | null
          id?: string
          is_active?: boolean
          priority?: string
          template_code: string
          title_template: string
          updated_at?: string
        }
        Update: {
          action_url_template?: string | null
          body_template?: string
          category?: string
          channel?: string
          created_at?: string
          icon_name?: string | null
          id?: string
          is_active?: boolean
          priority?: string
          template_code?: string
          title_template?: string
          updated_at?: string
        }
        Relationships: []
      }
      otp_attempts: {
        Row: {
          expires_at: string
          key_hash: string
          tries: number
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          key_hash: string
          tries?: number
        }
        Update: {
          expires_at?: string
          key_hash?: string
          tries?: number
        }
        Relationships: []
      }
      passage_versions: {
        Row: {
          content_checksum: string
          created_at: string
          created_by: string | null
          id: string
          is_current: boolean
          language: string
          lifecycle_status: string
          passage_id: string
          passage_text: string
          published_at: string | null
          pyq_exam_date: string | null
          pyq_exam_name: string | null
          pyq_shift: number | null
          pyq_tier: string | null
          pyq_year: number | null
          question_count: number
          review_checklist: Json | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_key: string
          title: string | null
          updated_at: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          content_checksum: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          language: string
          lifecycle_status?: string
          passage_id: string
          passage_text: string
          published_at?: string | null
          pyq_exam_date?: string | null
          pyq_exam_name?: string | null
          pyq_shift?: number | null
          pyq_tier?: string | null
          pyq_year?: number | null
          question_count: number
          review_checklist?: Json | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_key: string
          title?: string | null
          updated_at?: string
          version_number: number
        }
        Update: {
          content_checksum?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          language?: string
          lifecycle_status?: string
          passage_id?: string
          passage_text?: string
          published_at?: string | null
          pyq_exam_date?: string | null
          pyq_exam_name?: string | null
          pyq_shift?: number | null
          pyq_tier?: string | null
          pyq_year?: number | null
          question_count?: number
          review_checklist?: Json | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_key?: string
          title?: string | null
          updated_at?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "passage_versions_passage_id_fkey"
            columns: ["passage_id"]
            isOneToOne: false
            referencedRelation: "passages"
            referencedColumns: ["id"]
          },
        ]
      }
      passages: {
        Row: {
          created_at: string
          created_by: string | null
          exam_id: string
          id: string
          kind: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          exam_id: string
          id?: string
          kind: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          exam_id?: string
          id?: string
          kind?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "passages_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      pattern_sections: {
        Row: {
          choice_group: string | null
          created_at: string
          id: string
          instructions: string | null
          is_optional: boolean
          marks_per_question: number
          negative_mark: number
          num_questions: number
          pattern_id: string
          section_duration_minutes: number | null
          section_name: string
          section_order: number
          subject_id: string
          subject_id_node_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          choice_group?: string | null
          created_at?: string
          id?: string
          instructions?: string | null
          is_optional?: boolean
          marks_per_question?: number
          negative_mark?: number
          num_questions: number
          pattern_id: string
          section_duration_minutes?: number | null
          section_name: string
          section_order?: number
          subject_id: string
          subject_id_node_type?: never
          updated_at?: string
        }
        Update: {
          choice_group?: string | null
          created_at?: string
          id?: string
          instructions?: string | null
          is_optional?: boolean
          marks_per_question?: number
          negative_mark?: number
          num_questions?: number
          pattern_id?: string
          section_duration_minutes?: number | null
          section_name?: string
          section_order?: number
          subject_id?: string
          subject_id_node_type?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pattern_sections_pattern_id_fkey"
            columns: ["pattern_id"]
            isOneToOne: false
            referencedRelation: "exam_patterns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pattern_sections_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      payment_job_leases: {
        Row: {
          holder: string
          job: string
          lease_until: string
        }
        ComputedFields: never
        Insert: {
          holder: string
          job: string
          lease_until: string
        }
        Update: {
          holder?: string
          job?: string
          lease_until?: string
        }
        Relationships: []
      }
      payment_orders: {
        Row: {
          amount_paise: number | null
          base_amount: number
          course_id: string | null
          created_at: string
          currency: string
          discount_amount: number
          exam_cycle_id: string | null
          expires_at: string
          founding: boolean
          gateway: string
          gateway_mode: string
          gateway_order_id: string | null
          id: string
          idempotency_key: string | null
          list_price_paise: number | null
          order_type: string
          plan_code: string | null
          plan_id: string | null
          plan_version: number | null
          price_reason: string | null
          pro_plan_version_id: string | null
          status: string
          tax_amount: number
          tax_rate_pct: number
          taxable_amount: number
          total_payable_amount: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_paise?: number | null
          base_amount: number
          course_id?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          exam_cycle_id?: string | null
          expires_at?: string
          founding?: boolean
          gateway?: string
          gateway_mode?: string
          gateway_order_id?: string | null
          id?: string
          idempotency_key?: string | null
          list_price_paise?: number | null
          order_type: string
          plan_code?: string | null
          plan_id?: string | null
          plan_version?: number | null
          price_reason?: string | null
          pro_plan_version_id?: string | null
          status?: string
          tax_amount?: number
          tax_rate_pct?: number
          taxable_amount: number
          total_payable_amount: number
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paise?: number | null
          base_amount?: number
          course_id?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          exam_cycle_id?: string | null
          expires_at?: string
          founding?: boolean
          gateway?: string
          gateway_mode?: string
          gateway_order_id?: string | null
          id?: string
          idempotency_key?: string | null
          list_price_paise?: number | null
          order_type?: string
          plan_code?: string | null
          plan_id?: string | null
          plan_version?: number | null
          price_reason?: string | null
          pro_plan_version_id?: string | null
          status?: string
          tax_amount?: number
          tax_rate_pct?: number
          taxable_amount?: number
          total_payable_amount?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_orders_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_pro_plan_version_id_fkey"
            columns: ["pro_plan_version_id"]
            isOneToOne: false
            referencedRelation: "pro_plan_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_receipts: {
        Row: {
          amount_paise: number
          business_name: string
          created_at: string
          currency: string
          email_sent_at: string | null
          gateway_payment_id: string
          id: string
          order_id: string
          period_end: string
          period_start: string
          plan_code: string
          plan_version: number
          receipt_number: string
          transaction_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          business_name: string
          created_at?: string
          currency?: string
          email_sent_at?: string | null
          gateway_payment_id: string
          id?: string
          order_id: string
          period_end: string
          period_start: string
          plan_code: string
          plan_version: number
          receipt_number: string
          transaction_id?: string | null
          user_id: string
        }
        Update: {
          amount_paise?: number
          business_name?: string
          created_at?: string
          currency?: string
          email_sent_at?: string | null
          gateway_payment_id?: string
          id?: string
          order_id?: string
          period_end?: string
          period_start?: string
          plan_code?: string
          plan_version?: number
          receipt_number?: string
          transaction_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_receipts_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_receipts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          amount: number
          captured_at: string | null
          created_at: string
          currency: string
          gateway: string
          gateway_payment_id: string | null
          gateway_response_json: Json | null
          gateway_signature: string | null
          id: string
          order_id: string
          payment_method: string | null
          refund_amount: number | null
          refund_reason: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          captured_at?: string | null
          created_at?: string
          currency?: string
          gateway: string
          gateway_payment_id?: string | null
          gateway_response_json?: Json | null
          gateway_signature?: string | null
          id?: string
          order_id: string
          payment_method?: string | null
          refund_amount?: number | null
          refund_reason?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          amount?: number
          captured_at?: string | null
          created_at?: string
          currency?: string
          gateway?: string
          gateway_payment_id?: string | null
          gateway_response_json?: Json | null
          gateway_signature?: string | null
          id?: string
          order_id?: string
          payment_method?: string | null
          refund_amount?: number | null
          refund_reason?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_webhook_events: {
        Row: {
          event_type: string
          gateway: string
          gateway_event_id: string
          id: string
          processed_at: string | null
          processing_error: string | null
          processing_status: string
          raw_payload: NonNullable<Json>
          received_at: string
          signature_verified: boolean
        }
        ComputedFields: never
        Insert: {
          event_type: string
          gateway: string
          gateway_event_id: string
          id?: string
          processed_at?: string | null
          processing_error?: string | null
          processing_status?: string
          raw_payload: NonNullable<Json>
          received_at?: string
          signature_verified?: boolean
        }
        Update: {
          event_type?: string
          gateway?: string
          gateway_event_id?: string
          id?: string
          processed_at?: string | null
          processing_error?: string | null
          processing_status?: string
          raw_payload?: NonNullable<Json>
          received_at?: string
          signature_verified?: boolean
        }
        Relationships: []
      }
      permission_catalog: {
        Row: {
          area: string
          key: string
          label: string
          owner_only: boolean
          retired_at: string | null
        }
        ComputedFields: never
        Insert: {
          area: string
          key: string
          label: string
          owner_only?: boolean
          retired_at?: string | null
        }
        Update: {
          area?: string
          key?: string
          label?: string
          owner_only?: boolean
          retired_at?: string | null
        }
        Relationships: []
      }
      popular_search_terms: {
        Row: {
          category: string | null
          display_title_en: string
          display_title_hi: string | null
          id: string
          is_blocked: boolean
          is_promoted: boolean
          normalized_query: string
          search_count: number
          trend_score: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          display_title_en: string
          display_title_hi?: string | null
          id?: string
          is_blocked?: boolean
          is_promoted?: boolean
          normalized_query: string
          search_count?: number
          trend_score?: number
          updated_at?: string
        }
        Update: {
          category?: string | null
          display_title_en?: string
          display_title_hi?: string | null
          id?: string
          is_blocked?: boolean
          is_promoted?: boolean
          normalized_query?: string
          search_count?: number
          trend_score?: number
          updated_at?: string
        }
        Relationships: []
      }
      practice_answers: {
        Row: {
          answered_at: string
          id: string
          is_correct: boolean
          language: string
          mode: string
          question_id: string
          question_version_id: string
          selected_option_key: string | null
          set_id: string
          time_taken_ms: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          answered_at?: string
          id?: string
          is_correct: boolean
          language: string
          mode: string
          question_id: string
          question_version_id: string
          selected_option_key?: string | null
          set_id: string
          time_taken_ms?: number | null
          user_id: string
        }
        Update: {
          answered_at?: string
          id?: string
          is_correct?: boolean
          language?: string
          mode?: string
          question_id?: string
          question_version_id?: string
          selected_option_key?: string | null
          set_id?: string
          time_taken_ms?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_answers_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      premium_system_configs: {
        Row: {
          config_domain: string
          config_key: string
          config_value: NonNullable<Json>
          id: string
          is_enabled: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          config_domain: string
          config_key: string
          config_value?: NonNullable<Json>
          id?: string
          is_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          config_domain?: string
          config_key?: string
          config_value?: NonNullable<Json>
          id?: string
          is_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      pro_plan_versions: {
        Row: {
          active: boolean
          badge: string | null
          billing: string
          created_at: string
          currency: string
          display_order: number
          duration_months: number
          end_rule: string
          founding_price_paise: number | null
          id: string
          is_founding: boolean
          label: string
          plan_code: string
          price_paise: number
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          badge?: string | null
          billing?: string
          created_at?: string
          currency?: string
          display_order?: number
          duration_months: number
          end_rule?: string
          founding_price_paise?: number | null
          id?: string
          is_founding?: boolean
          label: string
          plan_code: string
          price_paise: number
          version: number
        }
        Update: {
          active?: boolean
          badge?: string | null
          billing?: string
          created_at?: string
          currency?: string
          display_order?: number
          duration_months?: number
          end_rule?: string
          founding_price_paise?: number | null
          id?: string
          is_founding?: boolean
          label?: string
          plan_code?: string
          price_paise?: number
          version?: number
        }
        Relationships: []
      }
      pro_refund_approvals: {
        Row: {
          approved_by: string
          created_at: string
          eligibility: Json | null
          id: string
          note: string | null
          order_id: string
          payment_id: string
          reason: string
          refund_id: string | null
          refunded_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          created_at?: string
          eligibility?: Json | null
          id?: string
          note?: string | null
          order_id: string
          payment_id: string
          reason: string
          refund_id?: string | null
          refunded_at?: string | null
          user_id: string
        }
        Update: {
          approved_by?: string
          created_at?: string
          eligibility?: Json | null
          id?: string
          note?: string | null
          order_id?: string
          payment_id?: string
          reason?: string
          refund_id?: string | null
          refunded_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pro_refund_approvals_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      pro_reminders_sent: {
        Row: {
          entitlement_id: string
          id: string
          kind: string
          sent_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          entitlement_id: string
          id?: string
          kind: string
          sent_at?: string
          user_id: string
        }
        Update: {
          entitlement_id?: string
          id?: string
          kind?: string
          sent_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pro_reminders_sent_entitlement_id_fkey"
            columns: ["entitlement_id"]
            isOneToOne: false
            referencedRelation: "user_entitlements"
            referencedColumns: ["id"]
          },
        ]
      }
      prompt_templates: {
        Row: {
          activated_at: string | null
          activated_by_email: string | null
          body: string
          body_sha256: string
          created_at: string
          created_by: string | null
          created_by_email: string
          id: string
          notes: string | null
          status: string
          template_type: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          activated_by_email?: string | null
          body: string
          body_sha256: string
          created_at?: string
          created_by?: string | null
          created_by_email: string
          id?: string
          notes?: string | null
          status?: string
          template_type: string
          updated_at?: string
          version: number
        }
        Update: {
          activated_at?: string | null
          activated_by_email?: string | null
          body?: string
          body_sha256?: string
          created_at?: string
          created_by?: string | null
          created_by_email?: string
          id?: string
          notes?: string | null
          status?: string
          template_type?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      question_answers: {
        Row: {
          correct_option_key: string
          created_at: string
          explanation_md: string | null
          question_version_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          correct_option_key: string
          created_at?: string
          explanation_md?: string | null
          question_version_id: string
          updated_at?: string
        }
        Update: {
          correct_option_key?: string
          created_at?: string
          explanation_md?: string | null
          question_version_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_answers_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: true
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      question_errata_reports: {
        Row: {
          created_at: string
          description: string
          gamification_event_id: string | null
          id: string
          issue_type: string
          question_id: string
          question_version_id: string
          reporter_user_id: string
          resolution_notes: string | null
          reviewer_user_id: string | null
          reward_coins_granted: number
          status: string
          suggested_fix: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          gamification_event_id?: string | null
          id?: string
          issue_type: string
          question_id: string
          question_version_id: string
          reporter_user_id: string
          resolution_notes?: string | null
          reviewer_user_id?: string | null
          reward_coins_granted?: number
          status?: string
          suggested_fix?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          gamification_event_id?: string | null
          id?: string
          issue_type?: string
          question_id?: string
          question_version_id?: string
          reporter_user_id?: string
          resolution_notes?: string | null
          reviewer_user_id?: string | null
          reward_coins_granted?: number
          status?: string
          suggested_fix?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_qer_question_version_pair"
            columns: ["question_version_id", "question_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id", "question_id"]
          },
          {
            foreignKeyName: "question_errata_reports_gamification_event_id_fkey"
            columns: ["gamification_event_id"]
            isOneToOne: false
            referencedRelation: "gamification_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_errata_reports_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      question_import_batches: {
        Row: {
          accepted_count: number
          context_hash: string | null
          contract_version: string | null
          created_at: string
          created_by: string | null
          gate_report: NonNullable<Json>
          id: string
          origin: string
          rejected_count: number
          submitted_count: number
          target_exam_id: string | null
          target_topic_id: string
          target_topic_id_node_type: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_count?: number
          context_hash?: string | null
          contract_version?: string | null
          created_at?: string
          created_by?: string | null
          gate_report?: NonNullable<Json>
          id?: string
          origin: string
          rejected_count?: number
          submitted_count?: number
          target_exam_id?: string | null
          target_topic_id: string
          target_topic_id_node_type?: never
        }
        Update: {
          accepted_count?: number
          context_hash?: string | null
          contract_version?: string | null
          created_at?: string
          created_by?: string | null
          gate_report?: NonNullable<Json>
          id?: string
          origin?: string
          rejected_count?: number
          submitted_count?: number
          target_exam_id?: string | null
          target_topic_id?: string
          target_topic_id_node_type?: never
        }
        Relationships: [
          {
            foreignKeyName: "question_import_batches_target_exam_id_fkey"
            columns: ["target_exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_import_batches_target_topic_id_node_fkey"
            columns: ["target_topic_id", "target_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      question_options: {
        Row: {
          id: string
          option_image_url: string | null
          option_key: string
          option_text: string
          order_index: number
          question_version_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          option_image_url?: string | null
          option_key: string
          option_text: string
          order_index?: number
          question_version_id: string
        }
        Update: {
          id?: string
          option_image_url?: string | null
          option_key?: string
          option_text?: string
          order_index?: number
          question_version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_options_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      question_sources: {
        Row: {
          created_at: string
          exam_cycle_id: string | null
          exam_date: string | null
          exam_name: string
          id: string
          paper_code: string | null
          question_id: string
          question_number: number | null
          shift: number | null
          source_type: string
          source_url: string | null
          tier_stage: string | null
          year: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          exam_cycle_id?: string | null
          exam_date?: string | null
          exam_name: string
          id?: string
          paper_code?: string | null
          question_id: string
          question_number?: number | null
          shift?: number | null
          source_type?: string
          source_url?: string | null
          tier_stage?: string | null
          year: number
        }
        Update: {
          created_at?: string
          exam_cycle_id?: string | null
          exam_date?: string | null
          exam_name?: string
          id?: string
          paper_code?: string | null
          question_id?: string
          question_number?: number | null
          shift?: number | null
          source_type?: string
          source_url?: string | null
          tier_stage?: string | null
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "question_sources_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_sources_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      question_subtopic_suggestions: {
        Row: {
          applied_subtopic_id: string | null
          created_at: string
          evidence: NonNullable<Json>
          id: string
          question_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          source: string
          status: string
          subtopic_id: string
        }
        ComputedFields: never
        Insert: {
          applied_subtopic_id?: string | null
          created_at?: string
          evidence?: NonNullable<Json>
          id?: string
          question_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source: string
          status?: string
          subtopic_id: string
        }
        Update: {
          applied_subtopic_id?: string | null
          created_at?: string
          evidence?: NonNullable<Json>
          id?: string
          question_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source?: string
          status?: string
          subtopic_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_subtopic_suggestions_applied_subtopic_id_fkey"
            columns: ["applied_subtopic_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_subtopic_suggestions_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_subtopic_suggestions_subtopic_id_fkey"
            columns: ["subtopic_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      question_version_authoring: {
        Row: {
          authoring_metadata: NonNullable<Json>
          context_hash: string | null
          contract_version: string | null
          created_at: string
          created_by: string | null
          import_batch_id: string | null
          origin: string
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          updated_at: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          authoring_metadata?: NonNullable<Json>
          context_hash?: string | null
          contract_version?: string | null
          created_at?: string
          created_by?: string | null
          import_batch_id?: string | null
          origin?: string
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          updated_at?: string
          version_id: string
        }
        Update: {
          authoring_metadata?: NonNullable<Json>
          context_hash?: string | null
          contract_version?: string | null
          created_at?: string
          created_by?: string | null
          import_batch_id?: string | null
          origin?: string
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          updated_at?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_version_authoring_import_batch_id_fkey"
            columns: ["import_batch_id"]
            isOneToOne: false
            referencedRelation: "question_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_version_authoring_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: true
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      question_versions: {
        Row: {
          content_checksum: string | null
          created_at: string
          difficulty: string
          id: string
          is_current: boolean
          language: string
          lifecycle_status: string
          options_type: string
          passage_position: number | null
          passage_version_id: string | null
          published_at: string | null
          question_id: string
          question_image_url: string | null
          question_text: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          content_checksum?: string | null
          created_at?: string
          difficulty?: string
          id?: string
          is_current?: boolean
          language?: string
          lifecycle_status?: string
          options_type?: string
          passage_position?: number | null
          passage_version_id?: string | null
          published_at?: string | null
          question_id: string
          question_image_url?: string | null
          question_text: string
          version_number?: number
        }
        Update: {
          content_checksum?: string | null
          created_at?: string
          difficulty?: string
          id?: string
          is_current?: boolean
          language?: string
          lifecycle_status?: string
          options_type?: string
          passage_position?: number | null
          passage_version_id?: string | null
          published_at?: string | null
          question_id?: string
          question_image_url?: string | null
          question_text?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "question_versions_passage_version_id_fkey"
            columns: ["passage_version_id"]
            isOneToOne: false
            referencedRelation: "passage_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_versions_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          canonical_topic_id: string
          canonical_topic_id_node_type: string | null
          created_at: string
          exam_id: string
          id: string
          stale_after: string | null
          status: string
          subtopic_id: string | null
          subtopic_id_node_type: string | null
          time_sensitive: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          canonical_topic_id: string
          canonical_topic_id_node_type?: never
          created_at?: string
          exam_id: string
          id?: string
          stale_after?: string | null
          status?: string
          subtopic_id?: string | null
          subtopic_id_node_type?: never
          time_sensitive?: boolean
          updated_at?: string
        }
        Update: {
          canonical_topic_id?: string
          canonical_topic_id_node_type?: never
          created_at?: string
          exam_id?: string
          id?: string
          stale_after?: string | null
          status?: string
          subtopic_id?: string | null
          subtopic_id_node_type?: never
          time_sensitive?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "questions_canonical_topic_id_node_fkey"
            columns: ["canonical_topic_id", "canonical_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "questions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_subtopic_id_node_fkey"
            columns: ["subtopic_id", "subtopic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      quiz_battle_participants: {
        Row: {
          coins_awarded: number
          created_at: string
          elo_delta: number
          final_score: number
          id: string
          is_ready: boolean
          is_winner: boolean
          joined_at: string
          rank: number | null
          room_id: string
          total_time_ms: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          coins_awarded?: number
          created_at?: string
          elo_delta?: number
          final_score?: number
          id?: string
          is_ready?: boolean
          is_winner?: boolean
          joined_at?: string
          rank?: number | null
          room_id: string
          total_time_ms?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          coins_awarded?: number
          created_at?: string
          elo_delta?: number
          final_score?: number
          id?: string
          is_ready?: boolean
          is_winner?: boolean
          joined_at?: string
          rank?: number | null
          room_id?: string
          total_time_ms?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_battle_participants_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "quiz_battle_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_battle_rooms: {
        Row: {
          access_tier: string
          battle_type: string
          created_at: string
          created_by_user_id: string | null
          current_round: number
          exam_id: string | null
          id: string
          is_private: boolean
          max_participants: number
          question_ids: string[]
          room_code: string
          round_ends_at: string | null
          round_started_at: string | null
          status: string
          time_per_question_seconds: number
          topic_id: string | null
          topic_id_node_type: string | null
          total_rounds: number
          updated_at: string
          winner_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          access_tier?: string
          battle_type?: string
          created_at?: string
          created_by_user_id?: string | null
          current_round?: number
          exam_id?: string | null
          id?: string
          is_private?: boolean
          max_participants?: number
          question_ids: string[]
          room_code: string
          round_ends_at?: string | null
          round_started_at?: string | null
          status?: string
          time_per_question_seconds?: number
          topic_id?: string | null
          topic_id_node_type?: never
          total_rounds?: number
          updated_at?: string
          winner_user_id?: string | null
        }
        Update: {
          access_tier?: string
          battle_type?: string
          created_at?: string
          created_by_user_id?: string | null
          current_round?: number
          exam_id?: string | null
          id?: string
          is_private?: boolean
          max_participants?: number
          question_ids?: string[]
          room_code?: string
          round_ends_at?: string | null
          round_started_at?: string | null
          status?: string
          time_per_question_seconds?: number
          topic_id?: string | null
          topic_id_node_type?: never
          total_rounds?: number
          updated_at?: string
          winner_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quiz_battle_rooms_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_battle_rooms_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      quiz_battle_round_answers: {
        Row: {
          id: string
          is_correct: boolean
          latency_ms: number
          question_id: string
          received_at: string
          room_id: string
          round_number: number
          score_points: number
          selected_option_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          is_correct?: boolean
          latency_ms?: number
          question_id: string
          received_at?: string
          room_id: string
          round_number: number
          score_points?: number
          selected_option_id?: string | null
          user_id: string
        }
        Update: {
          id?: string
          is_correct?: boolean
          latency_ms?: number
          question_id?: string
          received_at?: string
          room_id?: string
          round_number?: number
          score_points?: number
          selected_option_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_battle_round_answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_battle_round_answers_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "quiz_battle_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_battle_round_answers_selected_option_id_fkey"
            columns: ["selected_option_id"]
            isOneToOne: false
            referencedRelation: "question_options"
            referencedColumns: ["id"]
          },
        ]
      }
      redirect_routes: {
        Row: {
          created_at: string
          destination_path: string
          id: string
          is_active: boolean
          source_path: string
          status_code: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          destination_path: string
          id?: string
          is_active?: boolean
          source_path: string
          status_code?: number
        }
        Update: {
          created_at?: string
          destination_path?: string
          id?: string
          is_active?: boolean
          source_path?: string
          status_code?: number
        }
        Relationships: []
      }
      reward_catalog: {
        Row: {
          coin_cost: number
          created_at: string
          description: string | null
          display_order: number
          id: string
          image_url: string | null
          is_active: boolean
          metadata: Json | null
          reward_type: string
          slug: string
          stock_quantity: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          coin_cost: number
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          metadata?: Json | null
          reward_type: string
          slug: string
          stock_quantity?: number
          title: string
          updated_at?: string
        }
        Update: {
          coin_cost?: number
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          metadata?: Json | null
          reward_type?: string
          slug?: string
          stock_quantity?: number
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      reward_claims: {
        Row: {
          admin_notes: string | null
          coins_spent: number
          created_at: string
          fulfilled_at: string | null
          id: string
          ledger_transaction_id: string | null
          reversal_ledger_id: string | null
          reward_id: string
          shipping_address: string | null
          shipping_city: string | null
          shipping_full_name: string | null
          shipping_phone: string | null
          shipping_pincode: string | null
          shipping_state: string | null
          status: string
          tracking_code: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_notes?: string | null
          coins_spent: number
          created_at?: string
          fulfilled_at?: string | null
          id?: string
          ledger_transaction_id?: string | null
          reversal_ledger_id?: string | null
          reward_id: string
          shipping_address?: string | null
          shipping_city?: string | null
          shipping_full_name?: string | null
          shipping_phone?: string | null
          shipping_pincode?: string | null
          shipping_state?: string | null
          status?: string
          tracking_code?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_notes?: string | null
          coins_spent?: number
          created_at?: string
          fulfilled_at?: string | null
          id?: string
          ledger_transaction_id?: string | null
          reversal_ledger_id?: string | null
          reward_id?: string
          shipping_address?: string | null
          shipping_city?: string | null
          shipping_full_name?: string | null
          shipping_phone?: string | null
          shipping_pincode?: string | null
          shipping_state?: string | null
          status?: string
          tracking_code?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reward_claims_ledger_transaction_id_fkey"
            columns: ["ledger_transaction_id"]
            isOneToOne: false
            referencedRelation: "coin_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_claims_reversal_ledger_id_fkey"
            columns: ["reversal_ledger_id"]
            isOneToOne: false
            referencedRelation: "coin_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_claims_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "reward_catalog"
            referencedColumns: ["id"]
          },
        ]
      }
      reward_policies: {
        Row: {
          base_coins: number
          consistency_bonus_coins: number
          cooldown_seconds: number | null
          created_at: string
          daily_limit_count: number | null
          effective_from: string
          eligibility_rules: NonNullable<Json>
          event_type: string
          id: string
          improvement_bonus_coins: number
          is_active: boolean
          min_duration_seconds: number | null
          performance_bonus_coins: number
          policy_code: string
          policy_version: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_coins?: number
          consistency_bonus_coins?: number
          cooldown_seconds?: number | null
          created_at?: string
          daily_limit_count?: number | null
          effective_from?: string
          eligibility_rules?: NonNullable<Json>
          event_type: string
          id?: string
          improvement_bonus_coins?: number
          is_active?: boolean
          min_duration_seconds?: number | null
          performance_bonus_coins?: number
          policy_code: string
          policy_version?: string
          updated_at?: string
        }
        Update: {
          base_coins?: number
          consistency_bonus_coins?: number
          cooldown_seconds?: number | null
          created_at?: string
          daily_limit_count?: number | null
          effective_from?: string
          eligibility_rules?: NonNullable<Json>
          event_type?: string
          id?: string
          improvement_bonus_coins?: number
          is_active?: boolean
          min_duration_seconds?: number | null
          performance_bonus_coins?: number
          policy_code?: string
          policy_version?: string
          updated_at?: string
        }
        Relationships: []
      }
      schema_migration_ledger: {
        Row: {
          applied_at: string | null
          applied_by_tool: string | null
          checksum_sha256: string
          filename: string
          notes: string | null
          recorded_at: string
          status: string
          superseded_by: string | null
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          applied_by_tool?: string | null
          checksum_sha256: string
          filename: string
          notes?: string | null
          recorded_at?: string
          status: string
          superseded_by?: string | null
        }
        Update: {
          applied_at?: string | null
          applied_by_tool?: string | null
          checksum_sha256?: string
          filename?: string
          notes?: string | null
          recorded_at?: string
          status?: string
          superseded_by?: string | null
        }
        Relationships: []
      }
      search_indexes: {
        Row: {
          access_tier: string
          body_snippet_en: string | null
          body_snippet_hi: string | null
          canonical_url: string
          category: string | null
          entity_type: string
          exam_id: string | null
          id: string
          indexed_at: string
          is_published: boolean
          normalized_keywords: string
          quality_rank: number
          search_vector_en: unknown
          search_vector_hi: unknown
          source_id: string
          source_updated_at: string
          subject_id: string | null
          subject_id_node_type: string | null
          title_en: string | null
          title_hi: string | null
          topic_id: string | null
          topic_id_node_type: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          access_tier?: string
          body_snippet_en?: string | null
          body_snippet_hi?: string | null
          canonical_url: string
          category?: string | null
          entity_type: string
          exam_id?: string | null
          id?: string
          indexed_at?: string
          is_published?: boolean
          normalized_keywords?: string
          quality_rank?: number
          search_vector_en?: never
          search_vector_hi?: never
          source_id: string
          source_updated_at?: string
          subject_id?: string | null
          subject_id_node_type?: never
          title_en?: string | null
          title_hi?: string | null
          topic_id?: string | null
          topic_id_node_type?: never
          year?: number | null
        }
        Update: {
          access_tier?: string
          body_snippet_en?: string | null
          body_snippet_hi?: string | null
          canonical_url?: string
          category?: string | null
          entity_type?: string
          exam_id?: string | null
          id?: string
          indexed_at?: string
          is_published?: boolean
          normalized_keywords?: string
          quality_rank?: number
          search_vector_en?: never
          search_vector_hi?: never
          source_id?: string
          source_updated_at?: string
          subject_id?: string | null
          subject_id_node_type?: never
          title_en?: string | null
          title_hi?: string | null
          topic_id?: string | null
          topic_id_node_type?: never
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "search_indexes_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "search_indexes_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "search_indexes_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      search_query_logs: {
        Row: {
          created_at: string
          execution_latency_ms: number
          id: string
          is_zero_result: boolean
          language_detected: string
          query_hash: string
          result_count: number
          sanitized_query: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          execution_latency_ms?: number
          id?: string
          is_zero_result?: boolean
          language_detected?: string
          query_hash: string
          result_count?: number
          sanitized_query: string
        }
        Update: {
          created_at?: string
          execution_latency_ms?: number
          id?: string
          is_zero_result?: boolean
          language_detected?: string
          query_hash?: string
          result_count?: number
          sanitized_query?: string
        }
        Relationships: []
      }
      section_results: {
        Row: {
          accuracy_percentage: number
          attempted_count: number
          correct_count: number
          created_at: string
          id: string
          incorrect_count: number
          max_section_score: number
          mock_section_id: string
          section_score: number
          test_result_id: string
          time_spent_seconds: number
          total_questions: number
          unanswered_count: number
        }
        ComputedFields: never
        Insert: {
          accuracy_percentage: number
          attempted_count: number
          correct_count: number
          created_at?: string
          id?: string
          incorrect_count: number
          max_section_score: number
          mock_section_id: string
          section_score: number
          test_result_id: string
          time_spent_seconds?: number
          total_questions: number
          unanswered_count: number
        }
        Update: {
          accuracy_percentage?: number
          attempted_count?: number
          correct_count?: number
          created_at?: string
          id?: string
          incorrect_count?: number
          max_section_score?: number
          mock_section_id?: string
          section_score?: number
          test_result_id?: string
          time_spent_seconds?: number
          total_questions?: number
          unanswered_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "section_results_mock_section_id_fkey"
            columns: ["mock_section_id"]
            isOneToOne: false
            referencedRelation: "mock_sections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "section_results_test_result_id_fkey"
            columns: ["test_result_id"]
            isOneToOne: false
            referencedRelation: "test_results"
            referencedColumns: ["id"]
          },
        ]
      }
      security_settings: {
        Row: {
          admin_mfa_required: boolean
          id: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_mfa_required?: boolean
          id?: boolean
          updated_at?: string
        }
        Update: {
          admin_mfa_required?: boolean
          id?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      site_gallery: {
        Row: {
          alt: string
          created_at: string
          height: number
          id: string
          path: string | null
          people_basis: string
          position: number
          sha256: string
          updated_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          alt: string
          created_at?: string
          height: number
          id?: string
          path?: never
          people_basis: string
          position: number
          sha256: string
          updated_at?: string
          width: number
        }
        Update: {
          alt?: string
          created_at?: string
          height?: number
          id?: string
          path?: never
          people_basis?: string
          position?: number
          sha256?: string
          updated_at?: string
          width?: number
        }
        Relationships: []
      }
      site_media: {
        Row: {
          alt: string
          height: number
          key: string
          path: string | null
          sha256: string
          updated_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          alt: string
          height: number
          key: string
          path?: never
          sha256: string
          updated_at?: string
          width: number
        }
        Update: {
          alt?: string
          height?: number
          key?: string
          path?: never
          sha256?: string
          updated_at?: string
          width?: number
        }
        Relationships: []
      }
      spaced_repetition_schedules: {
        Row: {
          created_at: string
          ease_factor: number
          id: string
          interval_days: number
          last_reviewed_at: string
          next_review_at: string
          question_id: string | null
          repetition_level: number
          review_count: number
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ease_factor?: number
          id?: string
          interval_days?: number
          last_reviewed_at?: string
          next_review_at?: string
          question_id?: string | null
          repetition_level?: number
          review_count?: number
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          ease_factor?: number
          id?: string
          interval_days?: number
          last_reviewed_at?: string
          next_review_at?: string
          question_id?: string | null
          repetition_level?: number
          review_count?: number
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "spaced_repetition_schedules_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "spaced_repetition_schedules_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      streak_activity_logs: {
        Row: {
          activity_date: string
          created_at: string
          duration_seconds: number
          id: string
          metadata: Json | null
          qualifying_action_type: string
          source_id: string | null
          timezone: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activity_date: string
          created_at?: string
          duration_seconds?: number
          id?: string
          metadata?: Json | null
          qualifying_action_type: string
          source_id?: string | null
          timezone?: string
          user_id: string
        }
        Update: {
          activity_date?: string
          created_at?: string
          duration_seconds?: number
          id?: string
          metadata?: Json | null
          qualifying_action_type?: string
          source_id?: string | null
          timezone?: string
          user_id?: string
        }
        Relationships: []
      }
      study_plan_items: {
        Row: {
          completed_at: string | null
          created_at: string
          estimated_duration_minutes: number
          id: string
          is_user_modified: boolean
          mock_test_id: string | null
          override_type: string | null
          priority_score: number
          reason_code: string
          reason_text: string
          scheduled_order: number
          status: string
          study_plan_id: string
          task_type: string
          topic_id: string | null
          topic_id_node_type: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          estimated_duration_minutes?: number
          id?: string
          is_user_modified?: boolean
          mock_test_id?: string | null
          override_type?: string | null
          priority_score?: number
          reason_code?: string
          reason_text: string
          scheduled_order?: number
          status?: string
          study_plan_id: string
          task_type: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          estimated_duration_minutes?: number
          id?: string
          is_user_modified?: boolean
          mock_test_id?: string | null
          override_type?: string | null
          priority_score?: number
          reason_code?: string
          reason_text?: string
          scheduled_order?: number
          status?: string
          study_plan_id?: string
          task_type?: string
          topic_id?: string | null
          topic_id_node_type?: never
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_plan_items_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_plan_items_study_plan_id_fkey"
            columns: ["study_plan_id"]
            isOneToOne: false
            referencedRelation: "user_study_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_plan_items_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      subjects: {
        Row: {
          created_at: string
          display_order: number
          icon: string | null
          id: string
          is_active: boolean
          name: string
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          icon?: string | null
          id?: string
          is_active?: boolean
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_order?: number
          icon?: string | null
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      submission_evaluations: {
        Row: {
          completed_at: string
          created_at: string
          evaluation_status: string
          evaluator_type: string
          evaluator_user_id: string | null
          id: string
          improvement_suggestions: string | null
          model_answer_comparison_md: string | null
          percentage_score: number
          rubric_id: string | null
          rubric_scores: NonNullable<Json>
          rubric_snapshot: NonNullable<Json>
          strengths_feedback: string | null
          submission_id: string
          total_score_awarded: number
          updated_at: string
          weaknesses_feedback: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string
          created_at?: string
          evaluation_status?: string
          evaluator_type?: string
          evaluator_user_id?: string | null
          id?: string
          improvement_suggestions?: string | null
          model_answer_comparison_md?: string | null
          percentage_score: number
          rubric_id?: string | null
          rubric_scores?: NonNullable<Json>
          rubric_snapshot?: NonNullable<Json>
          strengths_feedback?: string | null
          submission_id: string
          total_score_awarded: number
          updated_at?: string
          weaknesses_feedback?: string | null
        }
        Update: {
          completed_at?: string
          created_at?: string
          evaluation_status?: string
          evaluator_type?: string
          evaluator_user_id?: string | null
          id?: string
          improvement_suggestions?: string | null
          model_answer_comparison_md?: string | null
          percentage_score?: number
          rubric_id?: string | null
          rubric_scores?: NonNullable<Json>
          rubric_snapshot?: NonNullable<Json>
          strengths_feedback?: string | null
          submission_id?: string
          total_score_awarded?: number
          updated_at?: string
          weaknesses_feedback?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "submission_evaluations_rubric_id_fkey"
            columns: ["rubric_id"]
            isOneToOne: false
            referencedRelation: "evaluation_rubrics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_evaluations_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: true
            referencedRelation: "user_descriptive_submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          base_price_inr: number
          created_at: string
          currency: string
          description: string | null
          display_order: number
          duration_days: number
          feature_flags: NonNullable<Json>
          id: string
          is_active: boolean
          name: string
          plan_code: string
          tax_rate_pct: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_price_inr: number
          created_at?: string
          currency?: string
          description?: string | null
          display_order?: number
          duration_days: number
          feature_flags?: NonNullable<Json>
          id?: string
          is_active?: boolean
          name: string
          plan_code: string
          tax_rate_pct?: number
          updated_at?: string
        }
        Update: {
          base_price_inr?: number
          created_at?: string
          currency?: string
          description?: string | null
          display_order?: number
          duration_days?: number
          feature_flags?: NonNullable<Json>
          id?: string
          is_active?: boolean
          name?: string
          plan_code?: string
          tax_rate_pct?: number
          updated_at?: string
        }
        Relationships: []
      }
      subtopics: {
        Row: {
          created_at: string
          description: string | null
          display_order: number
          id: string
          is_active: boolean
          name: string
          slug: string
          topic_id: string
          topic_id_node_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name: string
          slug: string
          topic_id: string
          topic_id_node_type?: never
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          topic_id?: string
          topic_id_node_type?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subtopics_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      support_tickets: {
        Row: {
          category: string
          created_at: string
          id: string
          message: string
          ref: string
          resolved_at: string | null
          staff_reply: string | null
          status: string
          subject: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          id?: string
          message: string
          ref: string
          resolved_at?: string | null
          staff_reply?: string | null
          status?: string
          subject: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          message?: string
          ref?: string
          resolved_at?: string | null
          staff_reply?: string | null
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      syllabus_intake_batches: {
        Row: {
          action: string
          created_at: string
          created_by: string | null
          created_by_email: string
          created_node_ids: string[]
          id: string
          item_ids: string[]
          seq: number
          session_id: string
          undone_at: string | null
          undone_by: string | null
          undone_by_email: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          created_by?: string | null
          created_by_email: string
          created_node_ids?: string[]
          id?: string
          item_ids: string[]
          seq?: never
          session_id: string
          undone_at?: string | null
          undone_by?: string | null
          undone_by_email?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          created_by?: string | null
          created_by_email?: string
          created_node_ids?: string[]
          id?: string
          item_ids?: string[]
          seq?: never
          session_id?: string
          undone_at?: string | null
          undone_by?: string | null
          undone_by_email?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_intake_batches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "syllabus_intake_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      syllabus_intake_items: {
        Row: {
          aliases: string[]
          avg_questions: number | null
          candidates: NonNullable<Json>
          decided_at: string | null
          decided_by: string | null
          decided_by_email: string | null
          decided_in_batch: string | null
          decision: string | null
          decision_node_id: string | null
          duration_minutes: number | null
          extra_headings: string[]
          id: string
          item_key: string
          level: string
          marks: number | null
          match_status: string
          matched_node_id: string | null
          negative_marking: string | null
          origin: string | null
          outline: string[] | null
          outline_action: string | null
          parent_item_id: string | null
          position: number
          questions: number | null
          raw_name: string
          raw_name_hi: string | null
          session_id: string
          uncertain: boolean
          uncertain_reason: string | null
          weightage_tier: string | null
        }
        ComputedFields: never
        Insert: {
          aliases?: string[]
          avg_questions?: number | null
          candidates?: NonNullable<Json>
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decided_in_batch?: string | null
          decision?: string | null
          decision_node_id?: string | null
          duration_minutes?: number | null
          extra_headings?: string[]
          id?: string
          item_key: string
          level: string
          marks?: number | null
          match_status: string
          matched_node_id?: string | null
          negative_marking?: string | null
          origin?: string | null
          outline?: string[] | null
          outline_action?: string | null
          parent_item_id?: string | null
          position: number
          questions?: number | null
          raw_name: string
          raw_name_hi?: string | null
          session_id: string
          uncertain?: boolean
          uncertain_reason?: string | null
          weightage_tier?: string | null
        }
        Update: {
          aliases?: string[]
          avg_questions?: number | null
          candidates?: NonNullable<Json>
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decided_in_batch?: string | null
          decision?: string | null
          decision_node_id?: string | null
          duration_minutes?: number | null
          extra_headings?: string[]
          id?: string
          item_key?: string
          level?: string
          marks?: number | null
          match_status?: string
          matched_node_id?: string | null
          negative_marking?: string | null
          origin?: string | null
          outline?: string[] | null
          outline_action?: string | null
          parent_item_id?: string | null
          position?: number
          questions?: number | null
          raw_name?: string
          raw_name_hi?: string | null
          session_id?: string
          uncertain?: boolean
          uncertain_reason?: string | null
          weightage_tier?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_intake_items_decided_in_batch_fkey"
            columns: ["decided_in_batch"]
            isOneToOne: false
            referencedRelation: "syllabus_intake_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_items_decision_node_id_fkey"
            columns: ["decision_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_items_matched_node_id_fkey"
            columns: ["matched_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_items_parent_item_id_fkey"
            columns: ["parent_item_id"]
            isOneToOne: false
            referencedRelation: "syllabus_intake_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_items_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "syllabus_intake_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      syllabus_intake_sessions: {
        Row: {
          as_of_date: string | null
          based_on: string | null
          contract_version: number
          created_at: string
          created_by: string | null
          created_by_email: string
          exam_cycle_id: string | null
          exam_id: string
          id: string
          imported_version_id: string | null
          payload: NonNullable<Json>
          payload_sha256: string
          source_url: string | null
          status: string
          subject_node_id: string | null
          target_paper_node_id: string | null
          target_version_id: string | null
          tier: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          as_of_date?: string | null
          based_on?: string | null
          contract_version?: number
          created_at?: string
          created_by?: string | null
          created_by_email: string
          exam_cycle_id?: string | null
          exam_id: string
          id?: string
          imported_version_id?: string | null
          payload: NonNullable<Json>
          payload_sha256: string
          source_url?: string | null
          status?: string
          subject_node_id?: string | null
          target_paper_node_id?: string | null
          target_version_id?: string | null
          tier?: string | null
          updated_at?: string
        }
        Update: {
          as_of_date?: string | null
          based_on?: string | null
          contract_version?: number
          created_at?: string
          created_by?: string | null
          created_by_email?: string
          exam_cycle_id?: string | null
          exam_id?: string
          id?: string
          imported_version_id?: string | null
          payload?: NonNullable<Json>
          payload_sha256?: string
          source_url?: string | null
          status?: string
          subject_node_id?: string | null
          target_paper_node_id?: string | null
          target_version_id?: string | null
          tier?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_intake_sessions_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_sessions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_sessions_imported_version_id_fkey"
            columns: ["imported_version_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_sessions_subject_node_id_fkey"
            columns: ["subject_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_sessions_target_paper_node_id_fkey"
            columns: ["target_paper_node_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_intake_sessions_target_version_id_fkey"
            columns: ["target_version_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      syllabus_map_items: {
        Row: {
          aliases: string[]
          avg_questions: number | null
          candidates: NonNullable<Json>
          decided_at: string | null
          decided_by: string | null
          decided_by_email: string | null
          decision: string | null
          decision_node_id: string | null
          id: string
          item_key: string
          kind: string
          level: string | null
          match_status: string
          matched_node_id: string | null
          origin: string | null
          outline: string[] | null
          outline_action: string | null
          outline_conflict: boolean
          parent_item_id: string | null
          parent_node_id: string | null
          position: number
          raw_name: string | null
          raw_name_hi: string | null
          ref_path: string | null
          section_key: string | null
          session_id: string
          weightage_tier: string | null
        }
        ComputedFields: never
        Insert: {
          aliases?: string[]
          avg_questions?: number | null
          candidates?: NonNullable<Json>
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decision?: string | null
          decision_node_id?: string | null
          id?: string
          item_key: string
          kind: string
          level?: string | null
          match_status: string
          matched_node_id?: string | null
          origin?: string | null
          outline?: string[] | null
          outline_action?: string | null
          outline_conflict?: boolean
          parent_item_id?: string | null
          parent_node_id?: string | null
          position: number
          raw_name?: string | null
          raw_name_hi?: string | null
          ref_path?: string | null
          section_key?: string | null
          session_id: string
          weightage_tier?: string | null
        }
        Update: {
          aliases?: string[]
          avg_questions?: number | null
          candidates?: NonNullable<Json>
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decision?: string | null
          decision_node_id?: string | null
          id?: string
          item_key?: string
          kind?: string
          level?: string | null
          match_status?: string
          matched_node_id?: string | null
          origin?: string | null
          outline?: string[] | null
          outline_action?: string | null
          outline_conflict?: boolean
          parent_item_id?: string | null
          parent_node_id?: string | null
          position?: number
          raw_name?: string | null
          raw_name_hi?: string | null
          ref_path?: string | null
          section_key?: string | null
          session_id?: string
          weightage_tier?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_map_items_decision_node_id_fkey"
            columns: ["decision_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_items_matched_node_id_fkey"
            columns: ["matched_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_items_parent_item_id_fkey"
            columns: ["parent_item_id"]
            isOneToOne: false
            referencedRelation: "syllabus_map_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_items_parent_node_id_fkey"
            columns: ["parent_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_items_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "syllabus_map_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      syllabus_map_sessions: {
        Row: {
          contract: string
          contract_version: number
          created_at: string
          created_by: string | null
          created_by_email: string
          exam_cycle_id: string | null
          exam_id: string | null
          id: string
          imported_version_id: string | null
          payload: NonNullable<Json>
          payload_sha256: string
          result: Json | null
          status: string
          subject_node_id: string | null
          tier: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contract: string
          contract_version: number
          created_at?: string
          created_by?: string | null
          created_by_email: string
          exam_cycle_id?: string | null
          exam_id?: string | null
          id?: string
          imported_version_id?: string | null
          payload: NonNullable<Json>
          payload_sha256: string
          result?: Json | null
          status?: string
          subject_node_id?: string | null
          tier?: string | null
          updated_at?: string
        }
        Update: {
          contract?: string
          contract_version?: number
          created_at?: string
          created_by?: string | null
          created_by_email?: string
          exam_cycle_id?: string | null
          exam_id?: string | null
          id?: string
          imported_version_id?: string | null
          payload?: NonNullable<Json>
          payload_sha256?: string
          result?: Json | null
          status?: string
          subject_node_id?: string | null
          tier?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_map_sessions_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_sessions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_sessions_imported_version_id_fkey"
            columns: ["imported_version_id"]
            isOneToOne: false
            referencedRelation: "exam_syllabus_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "syllabus_map_sessions_subject_node_id_fkey"
            columns: ["subject_node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      taxonomy_fk_flip_log: {
        Row: {
          column_name: string
          expected_node_type: string
          flipped_at: string
          id: string
          new_constraint: string
          old_constraint: string
          old_definition: string
          old_target: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          column_name: string
          expected_node_type: string
          flipped_at?: string
          id?: string
          new_constraint: string
          old_constraint: string
          old_definition: string
          old_target: string
          table_name: string
        }
        Update: {
          column_name?: string
          expected_node_type?: string
          flipped_at?: string
          id?: string
          new_constraint?: string
          old_constraint?: string
          old_definition?: string
          old_target?: string
          table_name?: string
        }
        Relationships: []
      }
      taxonomy_node_aliases: {
        Row: {
          alias: string
          created_at: string
          created_by: string | null
          id: string
          language: string
          node_id: string
          normalized_alias: string
          source: string
        }
        ComputedFields: never
        Insert: {
          alias: string
          created_at?: string
          created_by?: string | null
          id?: string
          language?: string
          node_id: string
          normalized_alias: string
          source?: string
        }
        Update: {
          alias?: string
          created_at?: string
          created_by?: string | null
          id?: string
          language?: string
          node_id?: string
          normalized_alias?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "taxonomy_node_aliases_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      taxonomy_node_outlines: {
        Row: {
          items: string[]
          node_id: string
          node_type: string
          source: string
          updated_at: string
          updated_by: string | null
          updated_by_email: string
        }
        ComputedFields: never
        Insert: {
          items: string[]
          node_id: string
          node_type: string
          source: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email: string
        }
        Update: {
          items?: string[]
          node_id?: string
          node_type?: string
          source?: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "taxonomy_node_outlines_node_fkey"
            columns: ["node_id", "node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      team_members: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          role_id: string
          user_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "team_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      team_owner: {
        Row: {
          set_at: string
          singleton: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          set_at?: string
          singleton?: boolean
          user_id: string
        }
        Update: {
          set_at?: string
          singleton?: boolean
          user_id?: string
        }
        Relationships: []
      }
      team_role_permissions: {
        Row: {
          granted_at: string
          granted_by: string | null
          permission_key: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          permission_key: string
          role_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          permission_key?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_role_permissions_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permission_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "team_role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "team_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      team_roles: {
        Row: {
          archived_at: string | null
          builtin: boolean
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          key: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          builtin?: boolean
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          key: string
          name: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          builtin?: boolean
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          key?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      test_attempts: {
        Row: {
          access_tier: string | null
          chosen_section_ids: string[] | null
          client_ip: string | null
          created_at: string
          id: string
          is_practice: boolean
          last_activity_at: string
          last_question_order: number | null
          mock_test_id: string
          started_at: string
          status: string
          submitted_at: string | null
          time_taken_seconds: number
          updated_at: string
          user_id: string
          visited_orders: number[] | null
        }
        ComputedFields: never
        Insert: {
          access_tier?: string | null
          chosen_section_ids?: string[] | null
          client_ip?: string | null
          created_at?: string
          id?: string
          is_practice?: boolean
          last_activity_at?: string
          last_question_order?: number | null
          mock_test_id: string
          started_at?: string
          status?: string
          submitted_at?: string | null
          time_taken_seconds?: number
          updated_at?: string
          user_id: string
          visited_orders?: number[] | null
        }
        Update: {
          access_tier?: string | null
          chosen_section_ids?: string[] | null
          client_ip?: string | null
          created_at?: string
          id?: string
          is_practice?: boolean
          last_activity_at?: string
          last_question_order?: number | null
          mock_test_id?: string
          started_at?: string
          status?: string
          submitted_at?: string | null
          time_taken_seconds?: number
          updated_at?: string
          user_id?: string
          visited_orders?: number[] | null
        }
        Relationships: [
          {
            foreignKeyName: "test_attempts_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
        ]
      }
      test_results: {
        Row: {
          accuracy_percentage: number
          attempt_id: string
          attempted_count: number
          correct_count: number
          created_at: string
          evaluated_at: string
          id: string
          incorrect_count: number
          max_score: number
          mock_test_id: string
          percentile: number | null
          rank: number | null
          time_spent_seconds: number
          total_questions: number
          total_score: number
          unanswered_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy_percentage: number
          attempt_id: string
          attempted_count: number
          correct_count: number
          created_at?: string
          evaluated_at?: string
          id?: string
          incorrect_count: number
          max_score: number
          mock_test_id: string
          percentile?: number | null
          rank?: number | null
          time_spent_seconds: number
          total_questions: number
          total_score: number
          unanswered_count: number
          user_id: string
        }
        Update: {
          accuracy_percentage?: number
          attempt_id?: string
          attempted_count?: number
          correct_count?: number
          created_at?: string
          evaluated_at?: string
          id?: string
          incorrect_count?: number
          max_score?: number
          mock_test_id?: string
          percentile?: number | null
          rank?: number | null
          time_spent_seconds?: number
          total_questions?: number
          total_score?: number
          unanswered_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "test_results_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: true
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "test_results_mock_test_id_fkey"
            columns: ["mock_test_id"]
            isOneToOne: false
            referencedRelation: "mock_tests"
            referencedColumns: ["id"]
          },
        ]
      }
      test_series: {
        Row: {
          created_at: string
          display_order: number
          exam_id: string
          id: string
          is_active: boolean
          is_premium: boolean
          metadata: NonNullable<Json>
          series_type: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_order?: number
          exam_id: string
          id?: string
          is_active?: boolean
          is_premium?: boolean
          metadata?: NonNullable<Json>
          series_type?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_order?: number
          exam_id?: string
          id?: string
          is_active?: boolean
          is_premium?: boolean
          metadata?: NonNullable<Json>
          series_type?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "test_series_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      topic_relationships: {
        Row: {
          created_at: string
          from_topic_id: string
          from_topic_id_node_type: string | null
          id: string
          is_active: boolean
          notes: string | null
          relationship_type: string
          strength: string
          to_topic_id: string
          to_topic_id_node_type: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          from_topic_id: string
          from_topic_id_node_type?: never
          id?: string
          is_active?: boolean
          notes?: string | null
          relationship_type: string
          strength?: string
          to_topic_id: string
          to_topic_id_node_type?: never
        }
        Update: {
          created_at?: string
          from_topic_id?: string
          from_topic_id_node_type?: never
          id?: string
          is_active?: boolean
          notes?: string | null
          relationship_type?: string
          strength?: string
          to_topic_id?: string
          to_topic_id_node_type?: never
        }
        Relationships: [
          {
            foreignKeyName: "topic_relationships_from_topic_id_node_fkey"
            columns: ["from_topic_id", "from_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "topic_relationships_to_topic_id_node_fkey"
            columns: ["to_topic_id", "to_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      topic_test_starts: {
        Row: {
          created_at: string
          id: string
          ist_date: string
          topic_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          ist_date: string
          topic_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          ist_date?: string
          topic_id?: string
          user_id?: string
        }
        Relationships: []
      }
      topics: {
        Row: {
          created_at: string
          description: string | null
          display_order: number
          id: string
          importance_level: string
          is_active: boolean
          name: string
          slug: string
          subject_id: string
          subject_id_node_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          importance_level?: string
          is_active?: boolean
          name: string
          slug: string
          subject_id: string
          subject_id_node_type?: never
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          importance_level?: string
          is_active?: boolean
          name?: string
          slug?: string
          subject_id?: string
          subject_id_node_type?: never
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "topics_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      user_badges: {
        Row: {
          badge_id: string
          coins_awarded: number
          earned_at: string
          id: string
          source_event_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          badge_id: string
          coins_awarded?: number
          earned_at?: string
          id?: string
          source_event_id?: string | null
          user_id: string
        }
        Update: {
          badge_id?: string
          coins_awarded?: number
          earned_at?: string
          id?: string
          source_event_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_badges_badge_id_fkey"
            columns: ["badge_id"]
            isOneToOne: false
            referencedRelation: "badges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_badges_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "gamification_events"
            referencedColumns: ["id"]
          },
        ]
      }
      user_battle_stats: {
        Row: {
          average_latency_ms: number
          created_at: string
          current_win_streak: number
          draws: number
          elo_rating: number
          highest_win_streak: number
          last_battle_at: string | null
          losses: number
          total_battles: number
          total_correct_answers: number
          updated_at: string
          user_id: string
          wins: number
        }
        ComputedFields: never
        Insert: {
          average_latency_ms?: number
          created_at?: string
          current_win_streak?: number
          draws?: number
          elo_rating?: number
          highest_win_streak?: number
          last_battle_at?: string | null
          losses?: number
          total_battles?: number
          total_correct_answers?: number
          updated_at?: string
          user_id: string
          wins?: number
        }
        Update: {
          average_latency_ms?: number
          created_at?: string
          current_win_streak?: number
          draws?: number
          elo_rating?: number
          highest_win_streak?: number
          last_battle_at?: string | null
          losses?: number
          total_battles?: number
          total_correct_answers?: number
          updated_at?: string
          user_id?: string
          wins?: number
        }
        Relationships: []
      }
      user_bookmark_folders: {
        Row: {
          color_hex: string
          created_at: string
          display_order: number
          icon_name: string | null
          id: string
          name: string
          slug: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          color_hex?: string
          created_at?: string
          display_order?: number
          icon_name?: string | null
          id?: string
          name: string
          slug: string
          updated_at?: string
          user_id: string
        }
        Update: {
          color_hex?: string
          created_at?: string
          display_order?: number
          icon_name?: string | null
          id?: string
          name?: string
          slug?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_course_progress: {
        Row: {
          completed_at: string | null
          completed_lessons: number
          course_id: string
          created_at: string
          id: string
          is_completed: boolean
          last_accessed_at: string
          last_lesson_id: string | null
          progress_pct: number
          total_lessons: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          completed_lessons?: number
          course_id: string
          created_at?: string
          id?: string
          is_completed?: boolean
          last_accessed_at?: string
          last_lesson_id?: string | null
          progress_pct?: number
          total_lessons?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          completed_lessons?: number
          course_id?: string
          created_at?: string
          id?: string
          is_completed?: boolean
          last_accessed_at?: string
          last_lesson_id?: string | null
          progress_pct?: number
          total_lessons?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_course_progress_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_course_progress_last_lesson_id_fkey"
            columns: ["last_lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
        ]
      }
      user_deck_progress: {
        Row: {
          created_at: string
          deck_id: string
          id: string
          is_favorite: boolean
          last_reviewed_at: string | null
          mastery_percentage: number
          total_cards_learning: number
          total_cards_mastered: number
          total_cards_new: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deck_id: string
          id?: string
          is_favorite?: boolean
          last_reviewed_at?: string | null
          mastery_percentage?: number
          total_cards_learning?: number
          total_cards_mastered?: number
          total_cards_new?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          deck_id?: string
          id?: string
          is_favorite?: boolean
          last_reviewed_at?: string | null
          mastery_percentage?: number
          total_cards_learning?: number
          total_cards_mastered?: number
          total_cards_new?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_deck_progress_deck_id_fkey"
            columns: ["deck_id"]
            isOneToOne: false
            referencedRelation: "flashcard_decks"
            referencedColumns: ["id"]
          },
        ]
      }
      user_descriptive_submissions: {
        Row: {
          answer_text: string | null
          assignment_id: string | null
          attachment_page_count: number | null
          attachment_url: string | null
          attempt_number: number
          batch_id: string | null
          created_at: string
          id: string
          institute_id: string | null
          question_id: string
          rubric_id: string | null
          status: string
          submission_type: string
          submitted_at: string
          time_spent_seconds: number | null
          updated_at: string
          user_id: string
          word_count: number
        }
        ComputedFields: never
        Insert: {
          answer_text?: string | null
          assignment_id?: string | null
          attachment_page_count?: number | null
          attachment_url?: string | null
          attempt_number?: number
          batch_id?: string | null
          created_at?: string
          id?: string
          institute_id?: string | null
          question_id: string
          rubric_id?: string | null
          status?: string
          submission_type?: string
          submitted_at?: string
          time_spent_seconds?: number | null
          updated_at?: string
          user_id: string
          word_count?: number
        }
        Update: {
          answer_text?: string | null
          assignment_id?: string | null
          attachment_page_count?: number | null
          attachment_url?: string | null
          attempt_number?: number
          batch_id?: string | null
          created_at?: string
          id?: string
          institute_id?: string | null
          question_id?: string
          rubric_id?: string | null
          status?: string
          submission_type?: string
          submitted_at?: string
          time_spent_seconds?: number | null
          updated_at?: string
          user_id?: string
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_descriptive_submissions_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "batch_curriculum_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_descriptive_submissions_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "institute_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_descriptive_submissions_institute_id_fkey"
            columns: ["institute_id"]
            isOneToOne: false
            referencedRelation: "institutes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_descriptive_submissions_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "descriptive_questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_descriptive_submissions_rubric_id_fkey"
            columns: ["rubric_id"]
            isOneToOne: false
            referencedRelation: "evaluation_rubrics"
            referencedColumns: ["id"]
          },
        ]
      }
      user_diagnostic_results: {
        Row: {
          accuracy_pct: number
          attempt_id: string
          baseline_readiness_pct: number
          completed_at: string
          diagnostic_assessment_id: string
          id: string
          overall_score: number
          strong_topic_ids: string[]
          user_id: string
          weak_topic_ids: string[]
        }
        ComputedFields: never
        Insert: {
          accuracy_pct: number
          attempt_id: string
          baseline_readiness_pct?: number
          completed_at?: string
          diagnostic_assessment_id: string
          id?: string
          overall_score: number
          strong_topic_ids?: string[]
          user_id: string
          weak_topic_ids?: string[]
        }
        Update: {
          accuracy_pct?: number
          attempt_id?: string
          baseline_readiness_pct?: number
          completed_at?: string
          diagnostic_assessment_id?: string
          id?: string
          overall_score?: number
          strong_topic_ids?: string[]
          user_id?: string
          weak_topic_ids?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "user_diagnostic_results_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: true
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_diagnostic_results_diagnostic_assessment_id_fkey"
            columns: ["diagnostic_assessment_id"]
            isOneToOne: false
            referencedRelation: "diagnostic_assessments"
            referencedColumns: ["id"]
          },
        ]
      }
      user_entitlements: {
        Row: {
          course_id: string | null
          created_at: string
          custom_limits: NonNullable<Json>
          end_cap: string | null
          end_rule: string | null
          entitlement_type: string
          exam_cycle_id: string | null
          exam_id: string | null
          expires_at: string | null
          founding: boolean
          granted_by: string | null
          id: string
          is_active: boolean
          order_id: string | null
          plan_id: string | null
          pro_plan_version_id: string | null
          revoked_at: string | null
          source: string
          starts_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          course_id?: string | null
          created_at?: string
          custom_limits?: NonNullable<Json>
          end_cap?: string | null
          end_rule?: string | null
          entitlement_type: string
          exam_cycle_id?: string | null
          exam_id?: string | null
          expires_at?: string | null
          founding?: boolean
          granted_by?: string | null
          id?: string
          is_active?: boolean
          order_id?: string | null
          plan_id?: string | null
          pro_plan_version_id?: string | null
          revoked_at?: string | null
          source?: string
          starts_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          course_id?: string | null
          created_at?: string
          custom_limits?: NonNullable<Json>
          end_cap?: string | null
          end_rule?: string | null
          entitlement_type?: string
          exam_cycle_id?: string | null
          exam_id?: string | null
          expires_at?: string | null
          founding?: boolean
          granted_by?: string | null
          id?: string
          is_active?: boolean
          order_id?: string | null
          plan_id?: string | null
          pro_plan_version_id?: string | null
          revoked_at?: string | null
          source?: string
          starts_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_entitlements_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_entitlements_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_entitlements_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_entitlements_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_entitlements_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_entitlements_pro_plan_version_id_fkey"
            columns: ["pro_plan_version_id"]
            isOneToOne: false
            referencedRelation: "pro_plan_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      user_exam_goals: {
        Row: {
          created_at: string
          daily_study_minutes: number
          exam_cycle_id: string
          exam_id: string
          id: string
          is_active: boolean
          priority_rank: number
          target_score: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          daily_study_minutes?: number
          exam_cycle_id: string
          exam_id: string
          id?: string
          is_active?: boolean
          priority_rank?: number
          target_score?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_study_minutes?: number
          exam_cycle_id?: string
          exam_id?: string
          id?: string
          is_active?: boolean
          priority_rank?: number
          target_score?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_exam_goals_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_exam_goals_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      user_exam_readiness: {
        Row: {
          algorithm_version: string
          created_at: string
          exam_cycle_id: string
          exam_id: string
          id: string
          last_evaluated_at: string
          mock_benchmark_pct: number
          readiness_index: number
          retention_freshness_pct: number
          syllabus_coverage_pct: number
          updated_at: string
          user_id: string
          weighted_mastery_pct: number
        }
        ComputedFields: never
        Insert: {
          algorithm_version?: string
          created_at?: string
          exam_cycle_id: string
          exam_id: string
          id?: string
          last_evaluated_at?: string
          mock_benchmark_pct?: number
          readiness_index?: number
          retention_freshness_pct?: number
          syllabus_coverage_pct?: number
          updated_at?: string
          user_id: string
          weighted_mastery_pct?: number
        }
        Update: {
          algorithm_version?: string
          created_at?: string
          exam_cycle_id?: string
          exam_id?: string
          id?: string
          last_evaluated_at?: string
          mock_benchmark_pct?: number
          readiness_index?: number
          retention_freshness_pct?: number
          syllabus_coverage_pct?: number
          updated_at?: string
          user_id?: string
          weighted_mastery_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_exam_readiness_exam_cycle_id_fkey"
            columns: ["exam_cycle_id"]
            isOneToOne: false
            referencedRelation: "exam_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_exam_readiness_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      user_flashcard_reviews: {
        Row: {
          card_id: string
          consecutive_correct: number
          created_at: string
          deck_id: string
          ease_factor: number
          id: string
          interval_days: number
          last_rating: number | null
          last_reviewed_at: string
          next_review_due_at: string
          repetition_level: number
          total_reviews: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          card_id: string
          consecutive_correct?: number
          created_at?: string
          deck_id: string
          ease_factor?: number
          id?: string
          interval_days?: number
          last_rating?: number | null
          last_reviewed_at?: string
          next_review_due_at?: string
          repetition_level?: number
          total_reviews?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          card_id?: string
          consecutive_correct?: number
          created_at?: string
          deck_id?: string
          ease_factor?: number
          id?: string
          interval_days?: number
          last_rating?: number | null
          last_reviewed_at?: string
          next_review_due_at?: string
          repetition_level?: number
          total_reviews?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_flashcard_reviews_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "flashcards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_flashcard_reviews_deck_id_fkey"
            columns: ["deck_id"]
            isOneToOne: false
            referencedRelation: "flashcard_decks"
            referencedColumns: ["id"]
          },
        ]
      }
      user_lesson_completions: {
        Row: {
          completed_at: string | null
          course_id: string
          created_at: string
          id: string
          is_completed: boolean
          last_interaction_at: string
          lesson_id: string
          max_watched_seconds: number
          playback_position_seconds: number
          session_attempt_count: number
          updated_at: string
          user_id: string
          verified_seconds_spent: number
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          course_id: string
          created_at?: string
          id?: string
          is_completed?: boolean
          last_interaction_at?: string
          lesson_id: string
          max_watched_seconds?: number
          playback_position_seconds?: number
          session_attempt_count?: number
          updated_at?: string
          user_id: string
          verified_seconds_spent?: number
        }
        Update: {
          completed_at?: string | null
          course_id?: string
          created_at?: string
          id?: string
          is_completed?: boolean
          last_interaction_at?: string
          lesson_id?: string
          max_watched_seconds?: number
          playback_position_seconds?: number
          session_attempt_count?: number
          updated_at?: string
          user_id?: string
          verified_seconds_spent?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_lesson_completions_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_lesson_completions_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
        ]
      }
      user_lesson_notes: {
        Row: {
          created_at: string
          id: string
          lesson_id: string
          note_md: string
          timestamp_seconds: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lesson_id: string
          note_md: string
          timestamp_seconds?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          lesson_id?: string
          note_md?: string
          timestamp_seconds?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_lesson_notes_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "course_lessons"
            referencedColumns: ["id"]
          },
        ]
      }
      user_lesson_progress: {
        Row: {
          completed_at: string | null
          document_id: string
          language: string
          last_block_id: string | null
          node_id: string | null
          started_at: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          document_id: string
          language: string
          last_block_id?: string | null
          node_id?: string | null
          started_at?: string
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          document_id?: string
          language?: string
          last_block_id?: string | null
          node_id?: string | null
          started_at?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_lesson_progress_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "learning_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_lesson_progress_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      user_mastery_history: {
        Row: {
          algorithm_version: string
          canonical_topic_id: string
          canonical_topic_id_node_type: string | null
          confidence_factor: number
          coverage_factor: number
          created_at: string
          id: string
          mastery_score: number
          recency_factor: number
          snapshot_date: string
          total_exposure_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          algorithm_version?: string
          canonical_topic_id: string
          canonical_topic_id_node_type?: never
          confidence_factor: number
          coverage_factor: number
          created_at?: string
          id?: string
          mastery_score: number
          recency_factor: number
          snapshot_date?: string
          total_exposure_count: number
          user_id: string
        }
        Update: {
          algorithm_version?: string
          canonical_topic_id?: string
          canonical_topic_id_node_type?: never
          confidence_factor?: number
          coverage_factor?: number
          created_at?: string
          id?: string
          mastery_score?: number
          recency_factor?: number
          snapshot_date?: string
          total_exposure_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_mastery_history_canonical_topic_id_node_fkey"
            columns: ["canonical_topic_id", "canonical_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      user_mistake_drills: {
        Row: {
          cognitive_type_id: string | null
          coins_awarded: number
          completed_at: string | null
          correct_count: number
          created_at: string
          id: string
          mistakes_resolved_count: number
          questions_data: NonNullable<Json>
          started_at: string
          status: string
          topic_id: string | null
          topic_id_node_type: string | null
          total_questions: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cognitive_type_id?: string | null
          coins_awarded?: number
          completed_at?: string | null
          correct_count?: number
          created_at?: string
          id?: string
          mistakes_resolved_count?: number
          questions_data?: NonNullable<Json>
          started_at?: string
          status?: string
          topic_id?: string | null
          topic_id_node_type?: never
          total_questions: number
          updated_at?: string
          user_id: string
        }
        Update: {
          cognitive_type_id?: string | null
          coins_awarded?: number
          completed_at?: string | null
          correct_count?: number
          created_at?: string
          id?: string
          mistakes_resolved_count?: number
          questions_data?: NonNullable<Json>
          started_at?: string
          status?: string
          topic_id?: string | null
          topic_id_node_type?: never
          total_questions?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_mistake_drills_cognitive_type_id_fkey"
            columns: ["cognitive_type_id"]
            isOneToOne: false
            referencedRelation: "mistake_cognitive_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_drills_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      user_mistake_occurrences: {
        Row: {
          attempt_answer_id: string | null
          heuristic_confidence_pct: number
          id: string
          inferred_cognitive_type_id: string
          occurred_at: string
          occurrence_status: string
          question_id: string
          question_version_id: string | null
          response_time_seconds: number | null
          revocation_reason: string | null
          revoked_at: string | null
          selected_option_id: string | null
          source_context: string
          source_reference_id: string | null
          user_id: string
          vault_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_answer_id?: string | null
          heuristic_confidence_pct?: number
          id?: string
          inferred_cognitive_type_id?: string
          occurred_at?: string
          occurrence_status?: string
          question_id: string
          question_version_id?: string | null
          response_time_seconds?: number | null
          revocation_reason?: string | null
          revoked_at?: string | null
          selected_option_id?: string | null
          source_context: string
          source_reference_id?: string | null
          user_id: string
          vault_id: string
        }
        Update: {
          attempt_answer_id?: string | null
          heuristic_confidence_pct?: number
          id?: string
          inferred_cognitive_type_id?: string
          occurred_at?: string
          occurrence_status?: string
          question_id?: string
          question_version_id?: string | null
          response_time_seconds?: number | null
          revocation_reason?: string | null
          revoked_at?: string | null
          selected_option_id?: string | null
          source_context?: string
          source_reference_id?: string | null
          user_id?: string
          vault_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_mistake_occurrences_inferred_cognitive_type_id_fkey"
            columns: ["inferred_cognitive_type_id"]
            isOneToOne: false
            referencedRelation: "mistake_cognitive_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_occurrences_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_occurrences_question_version_id_fkey"
            columns: ["question_version_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_occurrences_selected_option_id_fkey"
            columns: ["selected_option_id"]
            isOneToOne: false
            referencedRelation: "question_options"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_occurrences_vault_id_fkey"
            columns: ["vault_id"]
            isOneToOne: false
            referencedRelation: "user_mistake_vault"
            referencedColumns: ["id"]
          },
        ]
      }
      user_mistake_vault: {
        Row: {
          consecutive_correct_in_remediation: number
          created_at: string
          first_mistake_at: string
          id: string
          last_mistake_at: string
          last_practiced_at: string | null
          lifecycle_status: string
          mastered_at: string | null
          ml_consecutive_correct_days: number
          ml_due_at: string
          ml_interval_days: number
          ml_lapses: number
          ml_last_advance_on: string | null
          ml_last_result: string | null
          ml_last_reviewed_at: string | null
          ml_source: string
          ml_state: string
          primary_cognitive_type_id: string
          question_id: string
          subject_id: string | null
          subject_id_node_type: string | null
          topic_id: string | null
          topic_id_node_type: string | null
          total_mistakes_count: number
          updated_at: string
          user_custom_notes: string | null
          user_id: string
          user_override_cognitive_type_id: string | null
        }
        ComputedFields: never
        Insert: {
          consecutive_correct_in_remediation?: number
          created_at?: string
          first_mistake_at?: string
          id?: string
          last_mistake_at?: string
          last_practiced_at?: string | null
          lifecycle_status?: string
          mastered_at?: string | null
          ml_consecutive_correct_days?: number
          ml_due_at?: string
          ml_interval_days?: number
          ml_lapses?: number
          ml_last_advance_on?: string | null
          ml_last_result?: string | null
          ml_last_reviewed_at?: string | null
          ml_source?: string
          ml_state?: string
          primary_cognitive_type_id?: string
          question_id: string
          subject_id?: string | null
          subject_id_node_type?: never
          topic_id?: string | null
          topic_id_node_type?: never
          total_mistakes_count?: number
          updated_at?: string
          user_custom_notes?: string | null
          user_id: string
          user_override_cognitive_type_id?: string | null
        }
        Update: {
          consecutive_correct_in_remediation?: number
          created_at?: string
          first_mistake_at?: string
          id?: string
          last_mistake_at?: string
          last_practiced_at?: string | null
          lifecycle_status?: string
          mastered_at?: string | null
          ml_consecutive_correct_days?: number
          ml_due_at?: string
          ml_interval_days?: number
          ml_lapses?: number
          ml_last_advance_on?: string | null
          ml_last_result?: string | null
          ml_last_reviewed_at?: string | null
          ml_source?: string
          ml_state?: string
          primary_cognitive_type_id?: string
          question_id?: string
          subject_id?: string | null
          subject_id_node_type?: never
          topic_id?: string | null
          topic_id_node_type?: never
          total_mistakes_count?: number
          updated_at?: string
          user_custom_notes?: string | null
          user_id?: string
          user_override_cognitive_type_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_mistake_vault_primary_cognitive_type_id_fkey"
            columns: ["primary_cognitive_type_id"]
            isOneToOne: false
            referencedRelation: "mistake_cognitive_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_vault_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_mistake_vault_subject_id_node_fkey"
            columns: ["subject_id", "subject_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "user_mistake_vault_topic_id_node_fkey"
            columns: ["topic_id", "topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
          {
            foreignKeyName: "user_mistake_vault_user_override_cognitive_type_id_fkey"
            columns: ["user_override_cognitive_type_id"]
            isOneToOne: false
            referencedRelation: "mistake_cognitive_types"
            referencedColumns: ["id"]
          },
        ]
      }
      user_notification_preferences: {
        Row: {
          academic_reminders_enabled: boolean
          created_at: string
          email_enabled: boolean
          exam_alerts_enabled: boolean
          gamification_alerts_enabled: boolean
          id: string
          in_app_enabled: boolean
          marketing_enabled: boolean
          push_enabled: boolean
          quiet_hours_end_time: string
          quiet_hours_start_time: string
          updated_at: string
          user_id: string
          whatsapp_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          academic_reminders_enabled?: boolean
          created_at?: string
          email_enabled?: boolean
          exam_alerts_enabled?: boolean
          gamification_alerts_enabled?: boolean
          id?: string
          in_app_enabled?: boolean
          marketing_enabled?: boolean
          push_enabled?: boolean
          quiet_hours_end_time?: string
          quiet_hours_start_time?: string
          updated_at?: string
          user_id: string
          whatsapp_enabled?: boolean
        }
        Update: {
          academic_reminders_enabled?: boolean
          created_at?: string
          email_enabled?: boolean
          exam_alerts_enabled?: boolean
          gamification_alerts_enabled?: boolean
          id?: string
          in_app_enabled?: boolean
          marketing_enabled?: boolean
          push_enabled?: boolean
          quiet_hours_end_time?: string
          quiet_hours_start_time?: string
          updated_at?: string
          user_id?: string
          whatsapp_enabled?: boolean
        }
        Relationships: []
      }
      user_notifications: {
        Row: {
          action_url: string | null
          body: string
          category: string
          created_at: string
          expires_at: string | null
          id: string
          idempotency_key: string | null
          is_read: boolean
          metadata_json: NonNullable<Json>
          priority: string
          read_at: string | null
          template_id: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action_url?: string | null
          body: string
          category: string
          created_at?: string
          expires_at?: string | null
          id?: string
          idempotency_key?: string | null
          is_read?: boolean
          metadata_json?: NonNullable<Json>
          priority?: string
          read_at?: string | null
          template_id?: string | null
          title: string
          user_id: string
        }
        Update: {
          action_url?: string | null
          body?: string
          category?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          idempotency_key?: string | null
          is_read?: boolean
          metadata_json?: NonNullable<Json>
          priority?: string
          read_at?: string | null
          template_id?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_notifications_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "notification_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      user_onboarding: {
        Row: {
          attempt_band: string | null
          completed_at: string | null
          created_at: string
          daily_minutes: number | null
          exam_date: string | null
          exam_slugs: string[] | null
          own_exam_dates: NonNullable<Json>
          skipped_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_band?: string | null
          completed_at?: string | null
          created_at?: string
          daily_minutes?: number | null
          exam_date?: string | null
          exam_slugs?: string[] | null
          own_exam_dates?: NonNullable<Json>
          skipped_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attempt_band?: string | null
          completed_at?: string | null
          created_at?: string
          daily_minutes?: number | null
          exam_date?: string | null
          exam_slugs?: string[] | null
          own_exam_dates?: NonNullable<Json>
          skipped_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_profiles: {
        Row: {
          adult_confirmed_at: string | null
          avatar_choice: string | null
          avatar_url: string | null
          created_at: string
          full_name: string | null
          home_state: string | null
          id: string
          is_active: boolean
          language_preference: string
          leaderboard_opt_in: boolean
          phone: string | null
          profile_public: boolean
          qualification: string | null
          updated_at: string
          username: string | null
          username_changed_at: string | null
          username_must_change: boolean
        }
        ComputedFields: never
        Insert: {
          adult_confirmed_at?: string | null
          avatar_choice?: string | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          home_state?: string | null
          id: string
          is_active?: boolean
          language_preference?: string
          leaderboard_opt_in?: boolean
          phone?: string | null
          profile_public?: boolean
          qualification?: string | null
          updated_at?: string
          username?: string | null
          username_changed_at?: string | null
          username_must_change?: boolean
        }
        Update: {
          adult_confirmed_at?: string | null
          avatar_choice?: string | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          home_state?: string | null
          id?: string
          is_active?: boolean
          language_preference?: string
          leaderboard_opt_in?: boolean
          phone?: string | null
          profile_public?: boolean
          qualification?: string | null
          updated_at?: string
          username?: string | null
          username_changed_at?: string | null
          username_must_change?: boolean
        }
        Relationships: []
      }
      user_question_bookmarks: {
        Row: {
          created_at: string
          folder_id: string | null
          id: string
          personal_note: string | null
          question_id: string
          question_version_id: string
          source_attempt_id: string | null
          tags_json: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          folder_id?: string | null
          id?: string
          personal_note?: string | null
          question_id: string
          question_version_id: string
          source_attempt_id?: string | null
          tags_json?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          folder_id?: string | null
          id?: string
          personal_note?: string | null
          question_id?: string
          question_version_id?: string
          source_attempt_id?: string | null
          tags_json?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_uqb_question_version_pair"
            columns: ["question_version_id", "question_id"]
            isOneToOne: false
            referencedRelation: "question_versions"
            referencedColumns: ["id", "question_id"]
          },
          {
            foreignKeyName: "user_question_bookmarks_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "user_bookmark_folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_question_bookmarks_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_question_bookmarks_source_attempt_id_fkey"
            columns: ["source_attempt_id"]
            isOneToOne: false
            referencedRelation: "test_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      user_search_history: {
        Row: {
          clicked_entity_type: string | null
          clicked_source_id: string | null
          id: string
          query_text: string
          result_count: number
          searched_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          clicked_entity_type?: string | null
          clicked_source_id?: string | null
          id?: string
          query_text: string
          result_count?: number
          searched_at?: string
          user_id: string
        }
        Update: {
          clicked_entity_type?: string | null
          clicked_source_id?: string | null
          id?: string
          query_text?: string
          result_count?: number
          searched_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_streaks: {
        Row: {
          created_at: string
          current_streak: number
          freezes_consumed_count: number
          is_frozen: boolean
          last_freeze_used_date: string | null
          last_qualifying_date: string | null
          longest_streak: number
          timezone: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_streak?: number
          freezes_consumed_count?: number
          is_frozen?: boolean
          last_freeze_used_date?: string | null
          last_qualifying_date?: string | null
          longest_streak?: number
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_streak?: number
          freezes_consumed_count?: number
          is_frozen?: boolean
          last_freeze_used_date?: string | null
          last_qualifying_date?: string | null
          longest_streak?: number
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_study_plans: {
        Row: {
          allocated_minutes: number
          completed_minutes: number
          created_at: string
          id: string
          is_auto_generated: boolean
          notes: string | null
          plan_date: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_minutes?: number
          completed_minutes?: number
          created_at?: string
          id?: string
          is_auto_generated?: boolean
          notes?: string | null
          plan_date: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          allocated_minutes?: number
          completed_minutes?: number
          created_at?: string
          id?: string
          is_auto_generated?: boolean
          notes?: string | null
          plan_date?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_topic_mastery: {
        Row: {
          algorithm_version: string
          canonical_topic_id: string
          canonical_topic_id_node_type: string | null
          confidence_factor: number
          coverage_factor: number
          created_at: string
          id: string
          last_practiced_at: string | null
          last_recalculated_at: string
          mastery_score: number
          memory_stability_days: number
          recency_factor: number
          total_correct_count: number
          total_exposure_count: number
          total_incorrect_count: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          algorithm_version?: string
          canonical_topic_id: string
          canonical_topic_id_node_type?: never
          confidence_factor?: number
          coverage_factor?: number
          created_at?: string
          id?: string
          last_practiced_at?: string | null
          last_recalculated_at?: string
          mastery_score?: number
          memory_stability_days?: number
          recency_factor?: number
          total_correct_count?: number
          total_exposure_count?: number
          total_incorrect_count?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          algorithm_version?: string
          canonical_topic_id?: string
          canonical_topic_id_node_type?: never
          confidence_factor?: number
          coverage_factor?: number
          created_at?: string
          id?: string
          last_practiced_at?: string | null
          last_recalculated_at?: string
          mastery_score?: number
          memory_stability_days?: number
          recency_factor?: number
          total_correct_count?: number
          total_exposure_count?: number
          total_incorrect_count?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_topic_mastery_canonical_topic_id_node_fkey"
            columns: ["canonical_topic_id", "canonical_topic_id_node_type"]
            isOneToOne: false
            referencedRelation: "canonical_taxonomy_nodes"
            referencedColumns: ["id", "node_type"]
          },
        ]
      }
      username_blocklist: {
        Row: {
          kind: string
          term: string
        }
        ComputedFields: never
        Insert: {
          kind: string
          term: string
        }
        Update: {
          kind?: string
          term?: string
        }
        Relationships: []
      }
      username_history: {
        Row: {
          actor_id: string | null
          id: number
          kind: string
          reason: string | null
          released_at: string | null
          set_at: string
          user_id: string
          username: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          id?: never
          kind: string
          reason?: string | null
          released_at?: string | null
          set_at?: string
          user_id: string
          username: string
        }
        Update: {
          actor_id?: string | null
          id?: never
          kind?: string
          reason?: string | null
          released_at?: string | null
          set_at?: string
          user_id?: string
          username?: string
        }
        Relationships: []
      }
      username_reports: {
        Row: {
          created_at: string
          id: number
          note: string | null
          reason: string
          reported_user_id: string
          reported_username: string
          reporter_id: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          note?: string | null
          reason: string
          reported_user_id: string
          reported_username: string
          reporter_id: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: never
          note?: string | null
          reason?: string
          reported_user_id?: string
          reported_username?: string
          reporter_id?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: []
      }
      visitor_feedback: {
        Row: {
          comment: string | null
          created_at: string
          device_hash: string
          id: string
          ip_hash: string
          liked: string | null
          rating: number
          ref: string | null
          source: string
          user_id: string | null
          visitor_role: string
          would_use: string
        }
        ComputedFields: never
        Insert: {
          comment?: string | null
          created_at?: string
          device_hash: string
          id?: string
          ip_hash: string
          liked?: string | null
          rating: number
          ref?: string | null
          source: string
          user_id?: string | null
          visitor_role: string
          would_use: string
        }
        Update: {
          comment?: string | null
          created_at?: string
          device_hash?: string
          id?: string
          ip_hash?: string
          liked?: string | null
          rating?: number
          ref?: string | null
          source?: string
          user_id?: string | null
          visitor_role?: string
          would_use?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      fn_access_allowed: {
        Args: { p_key: string; p_kind: string }
        Returns: boolean
      }
      fn_access_allowed_many: {
        Args: { p_keys: string[]; p_kind: string }
        Returns: {
          allowed: boolean
          item_key: string
          tier: string
        }[]
      }
      fn_access_policy_clear: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_key: string
          p_kind: string
        }
        Returns: Json
      }
      fn_access_policy_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_key: string
          p_kind: string
          p_tier: string
        }
        Returns: Json
      }
      fn_access_tier: {
        Args: { p_key: string; p_kind: string }
        Returns: string
      }
      fn_account_deletion__blocker: { Args: { p_uid: string }; Returns: string }
      fn_account_deletion__fresh_signin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      fn_account_deletion__redact_payload: { Args: { p: Json }; Returns: Json }
      fn_account_deletion_status: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_admin_force_rename: {
        Args: { p_actor_id: string; p_reason: string; p_user_id: string }
        Returns: Json
      }
      fn_admin_mfa_required: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      fn_admin_user_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          auth_qa: number
          auth_real: number
          auth_total: number
          profiles_qa: number
          profiles_real: number
          profiles_total: number
        }[]
      }
      fn_answer_blocked: {
        Args: { p_question_id: string; p_uid: string }
        Returns: string
      }
      fn_attach_gateway_order: {
        Args: {
          p_gateway_order_id: string
          p_order_id: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_attempt_answer_writable: {
        Args: { p_attempt_id: string; p_mock_question_id: string }
        Returns: boolean
      }
      fn_award_gamification_reward: {
        Args: {
          p_calculated_coins: number
          p_event_type: string
          p_idempotency_key: string
          p_metadata?: Json
          p_reason_code?: string
          p_source_id: string
          p_source_type: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_batch_faculty_access_self: {
        Args: { p_batch_id: string }
        Returns: boolean
      }
      fn_batch_member_self: {
        Args: { p_batch_id: string; p_roles?: string[] }
        Returns: boolean
      }
      fn_can_evaluate_submission: {
        Args: { p_submission_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_can_evaluate_submission_self: {
        Args: { p_submission_id: string }
        Returns: boolean
      }
      fn_category_delete: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_confirm_slug: string
          p_id: string
        }
        Returns: Json
      }
      fn_category_icon_remove: {
        Args: { p_actor_email: string; p_actor_id: string; p_id: string }
        Returns: Json
      }
      fn_category_icon_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alt: string
          p_id: string
          p_sha256: string
        }
        Returns: Json
      }
      fn_category_save: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_display_order: number
          p_id: string
          p_is_active: boolean
          p_name: string
          p_short_desc: string
          p_slug: string
        }
        Returns: Json
      }
      fn_check_practice_answer: {
        Args: {
          p_mode: string
          p_question_version_id: string
          p_selected_option_key: string
          p_set_id: string
          p_time_taken_ms: number
        }
        Returns: Json
      }
      fn_claim_reward_item: {
        Args: {
          p_idempotency_key: string
          p_reward_id: string
          p_shipping_address?: string
          p_shipping_city?: string
          p_shipping_name?: string
          p_shipping_phone?: string
          p_shipping_pincode?: string
          p_shipping_state?: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_clear_user_search_history: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_complete_course_lesson: {
        Args: { p_lesson_id: string }
        Returns: Json
      }
      fn_complete_deck_review_session: {
        Args: { p_deck_id: string }
        Returns: Json
      }
      fn_complete_diagnostic_assessment: {
        Args: { p_attempt_id: string }
        Returns: Json
      }
      fn_confirm_age: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_create_batch_assignment: {
        Args: {
          p_assignment_type: string
          p_batch_id: string
          p_content_id: string
          p_due_at?: string
          p_instructions_md?: string
          p_title: string
        }
        Returns: Json
      }
      fn_create_discussion_thread: {
        Args: {
          p_context_id: string
          p_context_type: string
          p_initial_content: string
          p_title: string
        }
        Returns: Json
      }
      fn_create_pro_order: {
        Args: {
          p_exam_cycle_id?: string
          p_expected_amount_paise?: number
          p_gateway_mode?: string
          p_idempotency_key: string
          p_plan_code: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_create_question_revision: {
        Args: { p_actor: string; p_payload: Json; p_question_id: string }
        Returns: Json
      }
      fn_create_support_ticket: {
        Args: { p_category: string; p_message: string; p_subject: string }
        Returns: Json
      }
      fn_delete_exam_controlled: {
        Args: {
          p_actor_email?: string
          p_actor_id?: string
          p_exam_id: string
          p_reason?: string
          p_slug: string
        }
        Returns: Json
      }
      fn_edit_discussion_message: {
        Args: { p_content_markdown: string; p_message_id: string }
        Returns: Json
      }
      fn_enroll_batch_student: {
        Args: { p_batch_id: string; p_role?: string; p_student_user_id: string }
        Returns: Json
      }
      fn_erase_next_account: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_evaluate_descriptive_submission: {
        Args: {
          p_evaluator_type?: string
          p_model_comparison?: string
          p_rubric_scores: Json
          p_strengths?: string
          p_submission_id: string
          p_suggestions?: string
          p_total_score: number
          p_weaknesses?: string
        }
        Returns: Json
      }
      fn_exam_course_launch_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_coverage: Json
          p_exam_cycle_id: string
          p_exam_id: string
          p_status: string
        }
        Returns: Json
      }
      fn_exam_course_outline: {
        Args: {
          p_exam_cycle_id?: string
          p_exam_id: string
          p_language?: string
        }
        Returns: Json
      }
      fn_exam_cycle_save: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_exam_id: string
          p_id: string
          p_values: Json
        }
        Returns: Json
      }
      fn_exam_doc_approve: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_document_id: string
          p_version_id: string
        }
        Returns: Json
      }
      fn_exam_doc_review_check_set: {
        Args: {
          p_actor_id: string
          p_checked: boolean
          p_point_ids: string[]
          p_version_id: string
          p_via_bulk?: boolean
        }
        Returns: Json
      }
      fn_exam_note_publish: {
        Args: { p_actor_email: string; p_actor_id: string; p_id: string }
        Returns: Json
      }
      fn_exam_note_save_draft: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_blocks: Json
          p_exam_id: string
          p_language: string
          p_meta: Json
          p_node_id: string
        }
        Returns: Json
      }
      fn_exam_pattern_intake_create: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_cycle_id: string
          p_exam_id: string
          p_payload: Json
        }
        Returns: Json
      }
      fn_exam_syllabus_read_model: {
        Args: { p_exam_cycle_id?: string; p_exam_id: string }
        Returns: Json
      }
      fn_finalize_battle_room: { Args: { p_room_id: string }; Returns: Json }
      fn_find_or_create_battle_room:
        | {
            Args: { p_is_private?: boolean; p_topic_id?: string }
            Returns: Json
          }
        | {
            Args: {
              p_access_tier?: string
              p_is_private?: boolean
              p_topic_id?: string
            }
            Returns: Json
          }
      fn_flag_discussion_content: {
        Args: {
          p_details?: string
          p_reason: string
          p_target_id: string
          p_target_type: string
        }
        Returns: Json
      }
      fn_founding_status: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_free_limited: { Args: { p_user: string }; Returns: boolean }
      fn_fulfil_pro_order: {
        Args: {
          p_amount_paise: number
          p_currency: string
          p_gateway_mode?: string
          p_gateway_order_id: string
          p_payment_id: string
          p_source: string
        }
        Returns: Json
      }
      fn_generate_custom_practice_session: {
        Args: {
          p_manual_question_ids?: string[]
          p_question_count?: number
          p_session_mode: string
          p_title: string
          p_topic_ids?: string[]
        }
        Returns: Json
      }
      fn_generate_daily_recommendations: {
        Args: { p_date?: string; p_engine_version?: string; p_user_id?: string }
        Returns: Json
      }
      fn_generate_mistake_drill: {
        Args: {
          p_cognitive_type_id?: string
          p_topic_id?: string
          p_vault_ids: string[]
        }
        Returns: Json
      }
      fn_get_active_battle_round: { Args: { p_room_id: string }; Returns: Json }
      fn_get_batch_assignment_progress: {
        Args: { p_assignment_id: string }
        Returns: Json
      }
      fn_get_my_onboarding: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_grant_library_pro: {
        Args: { p_admin_id: string; p_user_id: string; p_valid_until: string }
        Returns: Json
      }
      fn_has_batch_faculty_access: {
        Args: { p_batch_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_has_permission: { Args: { p_key: string }; Returns: boolean }
      fn_has_pro: { Args: { p_user_id: string }; Returns: boolean }
      fn_has_pro_self: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_import_passage_set: {
        Args: { p_actor: string; p_set: Json }
        Returns: Json
      }
      fn_import_question_drafts: {
        Args: { p_actor: string; p_batch: Json }
        Returns: Json
      }
      fn_institute_member_self: {
        Args: { p_institute_id: string; p_roles?: string[] }
        Returns: boolean
      }
      fn_internal_category_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      fn_is_batch_member: {
        Args: { p_batch_id: string; p_roles?: string[]; p_user_id: string }
        Returns: boolean
      }
      fn_is_battle_participant: {
        Args: { p_room_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_is_institute_member: {
        Args: { p_institute_id: string; p_roles?: string[]; p_user_id: string }
        Returns: boolean
      }
      fn_is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_is_team: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_join_battle_by_code: { Args: { p_room_code: string }; Returns: Json }
      fn_jwt_is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_jwt_is_admin_or_staff: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      fn_lesson__answer_key: { Args: { p_block: Json }; Returns: string }
      fn_lesson__award_coins: {
        Args: {
          p_all_correct: boolean
          p_document_id: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_lesson__keys: {
        Args: { allowed: string[]; o: Json; p: string }
        Returns: Json
      }
      fn_lesson__latex_problem: { Args: { s: string }; Returns: string }
      fn_lesson__len: { Args: { p: Json }; Returns: number }
      fn_lesson__numbers: { Args: { p_block: Json }; Returns: string[] }
      fn_lesson__oneof: {
        Args: {
          allowed: string[]
          k: string
          o: Json
          p: string
          required: boolean
        }
        Returns: Json
      }
      fn_lesson__reading_minutes: { Args: { p_blocks: Json }; Returns: number }
      fn_lesson__str: {
        Args: {
          k: string
          latex?: boolean
          max_len: number
          o: Json
          p: string
          required: boolean
        }
        Returns: Json
      }
      fn_lesson__strlist: {
        Args: {
          item_max: number
          k: string
          latex?: boolean
          max_n: number
          min_n: number
          o: Json
          p: string
          required: boolean
        }
        Returns: Json
      }
      fn_lesson__text_problem: { Args: { s: string }; Returns: string }
      fn_lesson_audit: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_new: Json
          p_target_id: string
        }
        Returns: undefined
      }
      fn_lesson_blocks_errors: {
        Args: { p_blocks: Json; p_meta: Json }
        Returns: Json
      }
      fn_lesson_complete: {
        Args: { p_document_id: string; p_language: string }
        Returns: Json
      }
      fn_lesson_create_node_document: {
        Args: {
          p_access_level: string
          p_actor_email: string
          p_actor_id: string
          p_node_id: string
        }
        Returns: Json
      }
      fn_lesson_parity_errors: {
        Args: { p_en: Json; p_hi: Json }
        Returns: Json
      }
      fn_lesson_progress_save: {
        Args: {
          p_document_id: string
          p_language: string
          p_last_block_id?: string
          p_status: string
        }
        Returns: Json
      }
      fn_lesson_publish: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_version_id: string
        }
        Returns: Json
      }
      fn_lesson_quick_check_answer: {
        Args: {
          p_block_id: string
          p_document_id: string
          p_language: string
          p_option_id: string
        }
        Returns: Json
      }
      fn_lesson_save_draft: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_author_type: string
          p_blocks: Json
          p_document_id: string
          p_language: string
          p_meta: Json
        }
        Returns: Json
      }
      fn_live_course_document_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      fn_log_user_search: {
        Args: {
          p_clicked_entity_type?: string
          p_clicked_source_id?: string
          p_is_zero_result?: boolean
          p_latency_ms?: number
          p_query: string
          p_result_count?: number
        }
        Returns: Json
      }
      fn_logo_remove: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_id: string
          p_kind: string
        }
        Returns: Json
      }
      fn_logo_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alt: string
          p_id: string
          p_kind: string
          p_sha256: string
        }
        Returns: Json
      }
      fn_mark_accepted_answer: {
        Args: { p_message_id: string; p_thread_id: string }
        Returns: Json
      }
      fn_mark_notification_as_read: {
        Args: { p_notification_id: string }
        Returns: Json
      }
      fn_mark_pro_order_failed: {
        Args: { p_gateway_order_id: string }
        Returns: Json
      }
      fn_memory_lock_add: { Args: { p_question_id: string }; Returns: Json }
      fn_memory_lock_answer: {
        Args: {
          p_question_version_id: string
          p_selected_option_key: string
          p_session_id: string
          p_time_taken_ms: number
        }
        Returns: Json
      }
      fn_memory_lock_servable_ids: {
        Args: { p_question_ids: string[]; p_uid: string }
        Returns: string[]
      }
      fn_ml_day_start: { Args: { p_day: string }; Returns: string }
      fn_ml_ist_today: { Args: Record<PropertyKey, never>; Returns: string }
      fn_ml_next_step: { Args: { p_interval: number }; Returns: number }
      fn_mock_attempt_decision: {
        Args: { p_at?: string; p_mock: string; p_user: string }
        Returns: string
      }
      fn_mock_attempt_decisions: {
        Args: { p_mocks: string[]; p_user: string }
        Returns: {
          decision: string
          mock_id: string
        }[]
      }
      fn_mock_build: {
        Args: { p_mock_test_id: string; p_plan: Json }
        Returns: Json
      }
      fn_mock_build_state: { Args: { p_mock_test_id: string }; Returns: Json }
      fn_mock_eligible_counts: {
        Args: { p_mock_test_id: string; p_subject_ids: string[] }
        Returns: {
          eligible: number
          in_medium: number
          subject_id: string
        }[]
      }
      fn_mock_in_full_series: {
        Args: { p_mock_test_id: string }
        Returns: boolean
      }
      fn_mock_medium_fits: {
        Args: { p_language: string; p_medium: string; p_subject_id: string }
        Returns: boolean
      }
      fn_mock_publish: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_mock_test_id: string
          p_plan: Json
        }
        Returns: Json
      }
      fn_mock_question_used_elsewhere: {
        Args: {
          p_exam_id: string
          p_medium: string
          p_mock_test_id: string
          p_question_id: string
        }
        Returns: boolean
      }
      fn_mock_section_counts: {
        Args: { p_exam_id: string; p_subject_ids: string[] }
        Returns: {
          eligible: number
          in_bank: number
          subject_id: string
        }[]
      }
      fn_mock_section_pick: {
        Args: {
          p_exam_id: string
          p_max_sets: number
          p_medium: string
          p_mock_test_id: string
          p_required: number
          p_subject_id: string
        }
        Returns: {
          pos: number
          question_version_id: string
        }[]
      }
      fn_mock_sets_whole: { Args: { p_mock_test_id: string }; Returns: boolean }
      fn_mock_test_published: {
        Args: { p_mock_test_id: string }
        Returns: boolean
      }
      fn_moderate_flagged_content: {
        Args: {
          p_flag_id: string
          p_moderator_note?: string
          p_resolution_action: string
        }
        Returns: Json
      }
      fn_my_access: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_my_sessions: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_otp_attempt: {
        Args: { p_action: string; p_key: string }
        Returns: string
      }
      fn_outline_lines_valid: { Args: { p_items: string[] }; Returns: boolean }
      fn_override_mistake_cognitive_type: {
        Args: { p_user_override_type_id: string; p_vault_id: string }
        Returns: Json
      }
      fn_pattern_section_set_choice_group: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_choice_group: string
          p_section_id: string
        }
        Returns: Json
      }
      fn_payment_job_lease: {
        Args: { p_holder: string; p_job: string; p_seconds: number }
        Returns: boolean
      }
      fn_paywall_set: {
        Args: { p_actor_email: string; p_actor_id: string; p_enabled: boolean }
        Returns: Json
      }
      fn_post_discussion_message: {
        Args: {
          p_content_markdown: string
          p_parent_message_id?: string
          p_thread_id: string
        }
        Returns: Json
      }
      fn_pro_exam_pass_end: { Args: { p_exam_end: string }; Returns: string }
      fn_pro_quote: {
        Args: {
          p_exam_cycle_id?: string
          p_gateway_mode?: string
          p_plan_code: string
        }
        Returns: Json
      }
      fn_pro_quote_for: {
        Args: {
          p_exam_cycle_id?: string
          p_gateway_mode?: string
          p_plan_code: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_pro_refund_approve: {
        Args: {
          p_admin_email: string
          p_admin_id: string
          p_note: string
          p_payment_id: string
          p_reason: string
        }
        Returns: Json
      }
      fn_pro_refund_eligibility: { Args: { p_order_id: string }; Returns: Json }
      fn_pro_sellable_cycles: {
        Args: { p_include_qa?: boolean }
        Returns: {
          cycle_year: number
          dates_tentative: boolean
          exam_cycle_id: string
          exam_id: string
          exam_slug: string
          exam_title: string
          exam_window_end: string
        }[]
      }
      fn_prompt_template_activate: {
        Args: { p_actor_email: string; p_actor_id: string; p_id: string }
        Returns: Json
      }
      fn_prompt_template_audit: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_new: Json
          p_target_id: string
        }
        Returns: undefined
      }
      fn_prompt_template_problems: {
        Args: { p_body: string; p_type: string }
        Returns: string[]
      }
      fn_prompt_template_save_draft: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_body: string
          p_notes: string
          p_type: string
        }
        Returns: Json
      }
      fn_public_ca_daily_mock_id: { Args: { p_date: string }; Returns: string }
      fn_public_exam_mocks: {
        Args: { p_exam_id: string }
        Returns: {
          duration_minutes: number
          id: string
          is_free: boolean
          medium: string
          test_type: string
          title: string
          total_marks: number
          total_questions: number
        }[]
      }
      fn_public_hindi_question_count: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_public_identities: {
        Args: { p_ids: string[] }
        Returns: {
          id: string
          is_team: boolean
          label: string
        }[]
      }
      fn_public_mock_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          exam_id: string
          published_mocks: number
        }[]
      }
      fn_public_mock_shape: {
        Args: { p_mock_test_id: string }
        Returns: {
          duration_minutes: number
          total_marks: number
          total_questions: number
        }[]
      }
      fn_publish_exam_announcement: {
        Args: {
          p_announcement_type: string
          p_exam_cycle_id: string
          p_exam_id: string
          p_priority?: string
          p_source_url?: string
          p_summary: string
          p_title: string
        }
        Returns: Json
      }
      fn_publish_passage_set: {
        Args: { p_actor: string; p_passage_version_id: string }
        Returns: Json
      }
      fn_publish_question_version: {
        Args: { p_actor: string; p_version_id: string }
        Returns: Json
      }
      fn_qa_fixture_purge_questions: {
        Args: { p_question_ids: string[]; p_reason: string }
        Returns: Json
      }
      fn_qa_fixture_question_purgeable: {
        Args: { p_question_id: string }
        Returns: boolean
      }
      fn_qf_assert_item_shape: {
        Args: { p_item: Json; p_label: string }
        Returns: undefined
      }
      fn_qf_assert_version_publishable: {
        Args: { p_version_id: string }
        Returns: undefined
      }
      fn_qf_find_exact_duplicates: {
        Args: {
          p_exclude_question_id?: string
          p_stems: string[]
          p_topic_id: string
        }
        Returns: Json
      }
      fn_qf_passage_item_duplicate: {
        Args: {
          p_checksum: string
          p_exclude_question_id: string
          p_item: Json
          p_topic_id: string
        }
        Returns: string
      }
      fn_qf_passage_member_servable: {
        Args: { p_version_id: string }
        Returns: boolean
      }
      fn_qf_passage_question_checksum: {
        Args: { p_passage: string; p_stem: string }
        Returns: string
      }
      fn_qf_passage_set_whole: {
        Args: { p_passage_version_id: string }
        Returns: undefined
      }
      fn_qf_version_is_servable: {
        Args: { p_version_id: string }
        Returns: boolean
      }
      fn_qf_version_key_problem: {
        Args: { p_version_id: string }
        Returns: string
      }
      fn_question_encountered: {
        Args: { p_question_id: string; p_uid: string }
        Returns: boolean
      }
      fn_question_stem_checksum: { Args: { p_stem: string }; Returns: string }
      fn_question_student_visible: {
        Args: { p_question_id: string }
        Returns: boolean
      }
      fn_question_subtopic_apply: {
        Args: { p_actor_email: string; p_actor_id: string; p_items: Json }
        Returns: Json
      }
      fn_question_subtopic_fits: {
        Args: { p_question_id: string; p_subtopic_id: string }
        Returns: boolean
      }
      fn_recompute_mistake_profile: {
        Args: { p_question_id: string; p_user_id: string }
        Returns: Json
      }
      fn_reconcile_search_indexes: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_record_mistake_occurrence: {
        Args: {
          p_attempt_answer_id?: string
          p_cognitive_type_id?: string
          p_confidence_pct?: number
          p_question_id: string
          p_question_version_id?: string
          p_response_time_seconds?: number
          p_selected_option_id?: string
          p_source_context: string
          p_source_reference_id?: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_record_proctor_event: {
        Args: {
          p_attempt_id: string
          p_client_seq: number
          p_event_type: string
        }
        Returns: Json
      }
      fn_record_qualifying_streak_activity: {
        Args: {
          p_action_type: string
          p_duration_seconds?: number
          p_source_id: string
          p_timezone?: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_refund_pro_payment: {
        Args: {
          p_gateway_mode?: string
          p_gateway_refund_id: string
          p_payment_id: string
          p_refund_amount_paise: number
        }
        Returns: Json
      }
      fn_report_question: {
        Args: {
          p_note: string
          p_question_id: string
          p_question_version_id: string
          p_reason: string
        }
        Returns: Json
      }
      fn_request_account_deletion: {
        Args: { p_survey?: Json; p_understood: boolean }
        Returns: Json
      }
      fn_reserved_question_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      fn_resolve_errata_report: {
        Args: {
          p_bounty_coins?: number
          p_report_id: string
          p_resolution_notes?: string
          p_resolution_status: string
        }
        Returns: Json
      }
      fn_resolve_quota_key: { Args: { p_test_type: string }; Returns: string }
      fn_restore_account: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_reverse_reward_claim: {
        Args: { p_admin_id: string; p_claim_id: string; p_reason?: string }
        Returns: Json
      }
      fn_revoke_library_pro: {
        Args: { p_admin_id: string; p_entitlement_id: string }
        Returns: Json
      }
      fn_revoke_mistakes_by_errata: {
        Args: {
          p_actor_id?: string
          p_corrected_option_id: string
          p_question_version_id: string
          p_reason: string
        }
        Returns: Json
      }
      fn_save_onboarding: {
        Args: {
          p_exam_slugs?: string[]
          p_home_state?: string
          p_language: string
          p_qualification?: string
          p_remove_exam_ids?: string[]
        }
        Returns: Json
      }
      fn_save_passage_set: {
        Args: { p_actor: string; p_passage_version_id: string; p_payload: Json }
        Returns: Json
      }
      fn_save_study_plan: {
        Args: { p_daily_minutes?: number; p_own_exam_dates?: Json }
        Returns: Json
      }
      fn_selection_stages_discard_draft: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_exam_cycle_id: string
          p_exam_id: string
        }
        Returns: Json
      }
      fn_selection_stages_publish: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_exam_cycle_id: string
          p_exam_id: string
        }
        Returns: Json
      }
      fn_selection_stages_save_draft: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_as_of: string
          p_exam_cycle_id: string
          p_exam_id: string
          p_source_url: string
          p_stages: Json
        }
        Returns: Json
      }
      fn_send_user_notification: {
        Args: {
          p_action_url?: string
          p_body?: string
          p_category?: string
          p_idempotency_key?: string
          p_metadata?: Json
          p_priority?: string
          p_template_code?: string
          p_title?: string
          p_user_id: string
          p_variables?: Json
        }
        Returns: Json
      }
      fn_servable_node_lessons: {
        Args: Record<PropertyKey, never>
        Returns: {
          canonical_slug: string
          chapter_position: number
          document_id: string
          hi_current: boolean
          node_id: string
          node_type: string
          published_at: string
          topic_id: string
        }[]
      }
      fn_set_free_limits_enabled: {
        Args: { p_enabled: boolean }
        Returns: Json
      }
      fn_set_leaderboard_opt_in: { Args: { p_opt_in: boolean }; Returns: Json }
      fn_set_profile_visibility: {
        Args: { p_confirm_adult: boolean; p_public: boolean }
        Returns: Json
      }
      fn_set_username: { Args: { p_username: string }; Returns: Json }
      fn_sign_out_session: { Args: { p_session_id: string }; Returns: Json }
      fn_site_gallery_add: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alt: string
          p_height: number
          p_people_basis: string
          p_sha256: string
          p_width: number
        }
        Returns: Json
      }
      fn_site_gallery_move: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_id: string
          p_position: number
        }
        Returns: Json
      }
      fn_site_gallery_remove: {
        Args: { p_actor_email: string; p_actor_id: string; p_id: string }
        Returns: Json
      }
      fn_site_gallery_update: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alt: string
          p_id: string
          p_people_basis: string
        }
        Returns: Json
      }
      fn_site_media_remove: {
        Args: { p_actor_email: string; p_actor_id: string; p_key: string }
        Returns: Json
      }
      fn_site_media_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alt: string
          p_height: number
          p_key: string
          p_sha256: string
          p_width: number
        }
        Returns: Json
      }
      fn_start_custom_practice_session: {
        Args: { p_session_id: string }
        Returns: Json
      }
      fn_start_topic_test: {
        Args: { p_topic: string; p_user: string }
        Returns: Json
      }
      fn_submit_battle_round_answer: {
        Args: {
          p_room_id: string
          p_round_number: number
          p_selected_option_id: string
        }
        Returns: Json
      }
      fn_submit_descriptive_answer: {
        Args: {
          p_answer_text?: string
          p_assignment_id?: string
          p_attachment_url?: string
          p_batch_id?: string
          p_question_id: string
          p_submission_type?: string
        }
        Returns: Json
      }
      fn_submit_flashcard_review: {
        Args: { p_card_id: string; p_rating: number }
        Returns: Json
      }
      fn_submit_mistake_drill: {
        Args: { p_answers: Json; p_drill_id: string }
        Returns: Json
      }
      fn_syllabus__assert_role: {
        Args: { p_admin_only: boolean }
        Returns: undefined
      }
      fn_syllabus__audit: {
        Args: {
          p_action: string
          p_entity: string
          p_new: Json
          p_old: Json
          p_target: string
        }
        Returns: undefined
      }
      fn_syllabus__create_version: {
        Args: {
          p_exam_cycle_id: string
          p_exam_id: string
          p_metadata: Json
          p_payload_hash: string
          p_source_kind: string
          p_supersedes: string
          p_version_tag: string
        }
        Returns: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          is_active: boolean
          metadata: NonNullable<Json>
          published_at: string | null
          published_by: string | null
          raw_payload_hash: string | null
          source_document_id: string | null
          source_kind: string
          status: string
          supersedes_version_id: string | null
          tier: string | null
          updated_at: string
          version_number: number
          version_tag: string
        }
        SetofOptions: {
          from: "*"
          to: "exam_syllabus_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_syllabus__import_check_node: {
        Args: { p_index: number; p_level: string; p_obj: Json; p_path: string }
        Returns: string
      }
      fn_syllabus__import_count: {
        Args: { p_key: string; p_obj: Json; p_path: string }
        Returns: number
      }
      fn_syllabus__import_fail: {
        Args: { p_code: string; p_message: string; p_path: string }
        Returns: undefined
      }
      fn_syllabus__import_is_plain: {
        Args: { p_text: string }
        Returns: boolean
      }
      fn_syllabus__import_list: {
        Args: { p_key: string; p_obj: Json; p_path: string }
        Returns: Json
      }
      fn_syllabus__import_text: {
        Args: {
          p_key: string
          p_max: number
          p_obj: Json
          p_path: string
          p_required: boolean
        }
        Returns: string
      }
      fn_syllabus__insert_node: {
        Args: {
          p_description: string
          p_kind: string
          p_mandatory: boolean
          p_max: number
          p_min: number
          p_order: number
          p_parent: string
          p_slug: string
          p_tier: string
          p_title: string
          p_version_id: string
        }
        Returns: string
      }
      fn_syllabus__lock_version: {
        Args: { p_version_id: string }
        Returns: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          is_active: boolean
          metadata: NonNullable<Json>
          published_at: string | null
          published_by: string | null
          raw_payload_hash: string | null
          source_document_id: string | null
          source_kind: string
          status: string
          supersedes_version_id: string | null
          tier: string | null
          updated_at: string
          version_number: number
          version_tag: string
        }
        SetofOptions: {
          from: "*"
          to: "exam_syllabus_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_syllabus__repointed_draft: {
        Args: {
          p_actor_id: string
          p_source: string
          p_target: string
          p_version_id: string
        }
        Returns: string
      }
      fn_syllabus__require_draft: {
        Args: { p_version_id: string }
        Returns: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          exam_cycle_id: string | null
          exam_id: string
          id: string
          is_active: boolean
          metadata: NonNullable<Json>
          published_at: string | null
          published_by: string | null
          raw_payload_hash: string | null
          source_document_id: string | null
          source_kind: string
          status: string
          supersedes_version_id: string | null
          tier: string | null
          updated_at: string
          version_number: number
          version_tag: string
        }
        SetofOptions: {
          from: "*"
          to: "exam_syllabus_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_syllabus__slugify: { Args: { p_text: string }; Returns: string }
      fn_syllabus__validate: { Args: { p_version_id: string }; Returns: Json }
      fn_syllabus_archive_version: {
        Args: { p_version_id: string }
        Returns: Json
      }
      fn_syllabus_create_draft: {
        Args: {
          p_exam_cycle_id?: string
          p_exam_id: string
          p_from_version_id?: string
          p_version_tag?: string
        }
        Returns: Json
      }
      fn_syllabus_delete_node: { Args: { p_node_id: string }; Returns: Json }
      fn_syllabus_exam_draft_open: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_exam_cycle_id: string
          p_exam_id: string
          p_papers: Json
          p_tier: string
        }
        Returns: Json
      }
      fn_syllabus_exam_intake_create: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_items: Json
          p_paper_node_id: string
          p_payload: Json
          p_subject_node_id: string
          p_version_id: string
        }
        Returns: string
      }
      fn_syllabus_exam_intake_import: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
        }
        Returns: Json
      }
      fn_syllabus_exam_intake_set_outline_action: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_item_id: string
        }
        Returns: Json
      }
      fn_syllabus_exam_intake_summary: {
        Args: { p_session_id: string }
        Returns: Json
      }
      fn_syllabus_import_draft: {
        Args: { p_exam_id: string; p_payload: Json }
        Returns: Json
      }
      fn_syllabus_intake__approve_node: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_item: Omit<
            Database["public"]["Tables"]["syllabus_intake_items"]["Row"],
            Database["public"]["Tables"]["syllabus_intake_items"]["ComputedFields"]
          >
          p_scope: string
        }
        Returns: Record<string, unknown>
      }
      fn_syllabus_intake_audit: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_entity: string
          p_new: Json
          p_target_id: string
        }
        Returns: undefined
      }
      fn_syllabus_intake_bulk: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_item_ids: string[]
          p_session_id: string
        }
        Returns: Json
      }
      fn_syllabus_intake_bulk_undo: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
        }
        Returns: Json
      }
      fn_syllabus_intake_create: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_as_of: string
          p_exam_cycle_id: string
          p_exam_id: string
          p_items: Json
          p_payload: Json
          p_source_url: string
          p_tier: string
        }
        Returns: string
      }
      fn_syllabus_intake_decide: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_decision: string
          p_item_id: string
          p_node_id: string
        }
        Returns: Json
      }
      fn_syllabus_intake_discard: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
        }
        Returns: undefined
      }
      fn_syllabus_intake_import: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
          p_source_check?: string
          p_version_tag: string
        }
        Returns: Json
      }
      fn_syllabus_map__audit: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_entity: string
          p_new: Json
          p_target_id: string
        }
        Returns: undefined
      }
      fn_syllabus_map__node_ok: {
        Args: { p_level: string; p_node_id: string; p_subject_id: string }
        Returns: boolean
      }
      fn_syllabus_map__outline_conflict: {
        Args: { p_node_id: string; p_outline: string[] }
        Returns: boolean
      }
      fn_syllabus_map_create: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_contract: string
          p_exam_cycle_id: string
          p_exam_id: string
          p_items: Json
          p_payload: Json
          p_payload_sha256: string
          p_subject_node_id: string
          p_tier: string
        }
        Returns: Json
      }
      fn_syllabus_map_decide: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_decision: string
          p_item_id: string
          p_node_id: string
        }
        Returns: Json
      }
      fn_syllabus_map_discard: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
        }
        Returns: Json
      }
      fn_syllabus_map_import: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_session_id: string
          p_version_tag: string
        }
        Returns: Json
      }
      fn_syllabus_map_set_outline_action: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_item_id: string
        }
        Returns: Json
      }
      fn_syllabus_map_set_weightage: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_avg_questions: number
          p_item_id: string
          p_tier: string
        }
        Returns: Json
      }
      fn_syllabus_move_node: {
        Args: {
          p_display_order?: number
          p_new_parent_id: string
          p_node_id: string
        }
        Returns: Json
      }
      fn_syllabus_publish: {
        Args: { p_confirm?: string; p_version_id: string }
        Returns: Json
      }
      fn_syllabus_seed_cgl_pattern_skeleton: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_syllabus_seed_legacy_gd_draft: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_syllabus_set_unit_mappings: {
        Args: { p_node_id: string; p_topic_ids: string[]; p_weights?: number[] }
        Returns: Json
      }
      fn_syllabus_upsert_node: {
        Args: { p_node: Json; p_version_id: string }
        Returns: Json
      }
      fn_syllabus_validate: { Args: { p_version_id: string }; Returns: Json }
      fn_taxonomy_add_alias: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_alias: string
          p_language: string
          p_node_id: string
          p_source: string
        }
        Returns: string
      }
      fn_taxonomy_alias_name_conflict: {
        Args: { p_exclude_node: string; p_normalized: string }
        Returns: string
      }
      fn_taxonomy_audit: {
        Args: {
          p_action: string
          p_actor_email: string
          p_actor_id: string
          p_new: Json
          p_old: Json
          p_reason: string
          p_target_id: string
        }
        Returns: undefined
      }
      fn_taxonomy_lock_scope: {
        Args: { p_parent_id: string }
        Returns: undefined
      }
      fn_taxonomy_merge_nodes: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_reason: string
          p_source_id: string
          p_target_id: string
        }
        Returns: Json
      }
      fn_taxonomy_move_node: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_new_parent_id: string
          p_node_id: string
          p_reason?: string
        }
        Returns: Json
      }
      fn_taxonomy_node_used_by: { Args: { p_node_id: string }; Returns: Json }
      fn_taxonomy_normalize: { Args: { p_text: string }; Returns: string }
      fn_taxonomy_outline_set: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_items: string[]
          p_node_id: string
          p_source: string
        }
        Returns: Json
      }
      fn_taxonomy_remove_alias: {
        Args: { p_actor_email: string; p_actor_id: string; p_alias_id: string }
        Returns: undefined
      }
      fn_taxonomy_scope_conflict: {
        Args: {
          p_exclude_node: string
          p_normalized: string
          p_parent_id: string
        }
        Returns: string
      }
      fn_taxonomy_subtree_ids: {
        Args: { p_node_id: string }
        Returns: string[]
      }
      fn_taxonomy_topic_of: { Args: { p_node_id: string }; Returns: string }
      fn_team__audit: {
        Args: {
          p_action: string
          p_entity: string
          p_new: Json
          p_old: Json
          p_target: string
        }
        Returns: undefined
      }
      fn_team__mfa_ok: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_team__role_snapshot: { Args: { p_role_id: string }; Returns: Json }
      fn_team_find_account: { Args: { p_email: string }; Returns: Json }
      fn_team_member_set: {
        Args: { p_role_ids: string[]; p_user_id: string }
        Returns: Json
      }
      fn_team_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      fn_team_role_archive: {
        Args: { p_archived: boolean; p_role_id: string }
        Returns: Json
      }
      fn_team_role_save: {
        Args: {
          p_description: string
          p_key: string
          p_name: string
          p_permissions: string[]
          p_role_id: string
        }
        Returns: Json
      }
      fn_team_roles_of: {
        Args: { p_user_ids: string[] }
        Returns: {
          is_owner: boolean
          role_keys: string[]
          user_id: string
        }[]
      }
      fn_topic_status: { Args: { p_topic_ids: string[] }; Returns: Json }
      fn_transition_passage_set: {
        Args: {
          p_actor: string
          p_checklist?: Json
          p_notes?: string
          p_passage_version_id: string
          p_to: string
        }
        Returns: Json
      }
      fn_transition_question_version: {
        Args: {
          p_actor: string
          p_checklist?: Json
          p_notes?: string
          p_to: string
          p_version_id: string
        }
        Returns: Json
      }
      fn_universal_search: {
        Args: {
          p_access_tier?: string
          p_entity_types?: string[]
          p_exam_id?: string
          p_limit?: number
          p_offset?: number
          p_query: string
          p_topic_id?: string
        }
        Returns: Json
      }
      fn_update_daily_recommendation_status: {
        Args: { p_recommendation_id: string; p_status: string }
        Returns: Json
      }
      fn_update_lesson_playback_position: {
        Args: {
          p_elapsed_real_seconds?: number
          p_lesson_id: string
          p_position_seconds: number
        }
        Returns: Json
      }
      fn_update_question_draft: {
        Args: { p_actor: string; p_payload: Json; p_version_id: string }
        Returns: Json
      }
      fn_update_spaced_repetition_review: {
        Args: {
          p_quality?: number
          p_question_id?: string
          p_topic_id?: string
          p_user_id: string
        }
        Returns: Json
      }
      fn_username_auto_pick: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      fn_username_report: {
        Args: {
          p_note?: string
          p_reason: string
          p_reporter_id: string
          p_username: string
        }
        Returns: Json
      }
      fn_username_report_close: {
        Args: { p_actor_id: string; p_note: string; p_report_id: number }
        Returns: Json
      }
      fn_username_rule_check: { Args: { p_name: string }; Returns: string }
      fn_verify_faculty_answer: {
        Args: { p_is_verified: boolean; p_message_id: string }
        Returns: Json
      }
      fn_vote_discussion_message: {
        Args: { p_message_id: string; p_vote_action: string }
        Returns: Json
      }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
    }
    Enums: {
      proctor_event_type:
        | "tab_hidden"
        | "tab_visible"
        | "fullscreen_exit"
        | "fullscreen_enter"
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
    Enums: {
      proctor_event_type: [
        "tab_hidden",
        "tab_visible",
        "fullscreen_exit",
        "fullscreen_enter",
      ],
    },
  },
} as const
