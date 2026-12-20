import { createServerSupabaseClient } from "@/lib/supabase/server";

// DASHBOARD-READS-FIX (owner, 20 Dec 2026): the readiness, topic mastery and daily recommendation reads are gone. Each named
// columns that do not exist (42703), the tables are empty and nothing writes them; the two cards return with REC-1
// (docs/ops/BACKLOG.md), on the live columns, once a writer exists.

export interface DashboardData {
  user: {
    id: string;
    email?: string;
    fullName?: string;
  } | null;
  wallet: {
    current_balance: number;
    lifetime_earned: number;
  } | null;
  streak: {
    current_streak: number;
    longest_streak: number;
    freeze_active: boolean;
  } | null;
  recentActivity: Array<{
    id: string;
    event_type: string;
    resource_slug: string | null;
    time_spent_seconds: number;
    occurred_at: string;
  }>;
  /** Mistakes still to fix (UNRESOLVED / REVISITING) — the Mistake Vault card's badge; same count as the vault page. */
  mistakesCount: number;
  /** Every mistake ever recorded (any lifecycle status) — the next-step "Mistake Vault" item stays ticked once there is one. */
  mistakesEver: number;
  enrolledBatches: Array<{
    id: string;
    batch_name: string;
    institute_name: string;
    role: string;
  }>;
}

export class DashboardService {
  static async getStudentDashboardData(): Promise<DashboardData> {
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return {
        user: null,
        wallet: null,
        streak: null,
        recentActivity: [],
        mistakesCount: 0,
        mistakesEver: 0,
        enrolledBatches: [],
      };
    }

    const userId = user.id;

    // Parallel fetch from Phase 3A-3Q tables
    const [
      walletRes,
      streakRes,
      activityRes,
      activeMistakesRes,
      everMistakesRes,
      batchesRes,
    ] = await Promise.all([
      supabase.from("coin_wallets").select("current_balance, lifetime_earned").eq("user_id", userId).maybeSingle(),
      supabase.from("user_streaks").select("current_streak, longest_streak, is_frozen").eq("user_id", userId).maybeSingle(), // TYPES-1 B2 (Class B, B1 carry-over): column is is_frozen
      supabase.from("learning_activity_events").select("id, event_type, resource_slug, time_spent_seconds, occurred_at").eq("user_id", userId).order("occurred_at", { ascending: false }).limit(5),
      // Mistake Vault: total_mistakes_count >= 1 leaves out manual Memory Lock items (0 mistakes), as the vault page does
      supabase.from("user_mistake_vault").select("id", { count: "exact", head: true }).eq("user_id", userId).in("lifecycle_status", ["UNRESOLVED", "REVISITING"]).gte("total_mistakes_count", 1),
      supabase.from("user_mistake_vault").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("total_mistakes_count", 1),
      supabase.from("batch_memberships").select("id, role, institute_batches(name), institutes(name)").eq("user_id", userId).eq("status", "ACTIVE"),
    ]);

    const walletData = walletRes.data as { current_balance: number; lifetime_earned: number } | null;
    const streakData = streakRes.data;

    const enrolledBatches = (batchesRes.data || []).map((b) => ({
      id: b.id,
      batch_name: b.institute_batches?.name || "Batch",
      institute_name: b.institutes?.name || "Institute",
      role: b.role,
    }));

    const recentActivity = (activityRes.data || []).map((act) => ({
      id: act.id,
      event_type: act.event_type,
      resource_slug: act.resource_slug,
      time_spent_seconds: act.time_spent_seconds,
      occurred_at: act.occurred_at,
    }));

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.user_metadata?.full_name || user.email?.split("@")[0] || "Aspirant",
      },
      wallet: walletData ? {
        current_balance: walletData.current_balance,
        lifetime_earned: walletData.lifetime_earned,
      } : { current_balance: 0, lifetime_earned: 0 },
      streak: streakData ? {
        current_streak: streakData.current_streak,
        longest_streak: streakData.longest_streak,
        freeze_active: streakData.is_frozen,
      } : { current_streak: 0, longest_streak: 0, freeze_active: false },
      recentActivity,
      mistakesCount: activeMistakesRes.count || 0,
      mistakesEver: everMistakesRes.count || 0,
      enrolledBatches,
    };
  }
}
