import "server-only";
import { cache } from "react";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { checkoutState } from "@/config/payments";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { createRazorpayApi } from "./razorpay-core";
import { randomUUID } from "node:crypto";
import type { ProDeps, ProOrderRow, ReconcileDeps, ReconcileOrderRow } from "./pro-flows";
import type { ExamCycleOption, FoundingView, PriceReason, ProAccountView, ProPlanView, ProQuoteView } from "./pro-types";

/**
 * F9-B server wiring (service role; never imported by client components). Secrets are read from server env here and
 * passed to the pure core; they are never logged or sent to the browser (only RAZORPAY_KEY_ID reaches checkout).
 * hasPro() is THE server-side Pro check (backed by fn_has_pro); no client value is trusted.
 */

const log: ProDeps["log"] = (e) => reportWriteFailure({ fn: `pro.${e.fn}`, table: "payment_orders", op: "rpc", code: e.code, ids: e.ids });

/** null when checkout is closed (flags off, keys missing, live key not approved, refund policy not published). */
export function getProDeps(): ProDeps | null {
  const state = checkoutState();
  if (!state.open) return null;
  const admin = createAdminServerSupabaseClient();
  return {
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args as never);
      return { data, error: error ? { code: error.code } : null };
    },
    getOrderByGatewayId: async (gatewayOrderId) => {
      const { data, error } = await admin
        .from("payment_orders")
        .select("id, user_id, gateway_order_id, amount_paise, currency, status")
        .eq("gateway_order_id", gatewayOrderId)
        .eq("order_type", "PRO_PLAN")
        .maybeSingle();
      if (error) log({ fn: "getOrderByGatewayId", op: "select", code: error.code, ids: { gateway_order_id: gatewayOrderId } });
      return data && data.gateway_order_id && data.amount_paise ? (data as ProOrderRow) : null;
    },
    claimWebhookEvent: async ({ eventId, type, payload }) => {
      const { error } = await admin
        .from("payment_webhook_events")
        .insert({ gateway: "RAZORPAY", gateway_event_id: eventId, event_type: type.slice(0, 60), raw_payload: payload as never, signature_verified: true, processing_status: "PENDING" });
      if (!error) return "NEW";
      if (error.code !== "23505") {
        log({ fn: "claimWebhookEvent", op: "insert", code: error.code, ids: { event_id: eventId } });
        return "RETRY";
      }
      const { data } = await admin.from("payment_webhook_events").select("processing_status").eq("gateway", "RAZORPAY").eq("gateway_event_id", eventId).maybeSingle();
      return data?.processing_status === "PROCESSED" || data?.processing_status === "IGNORED" ? "DONE" : "RETRY";
    },
    finishWebhookEvent: async (eventId, status, code) => {
      const { error } = await admin
        .from("payment_webhook_events")
        .update({ processing_status: status, processing_error: code ?? null, processed_at: new Date().toISOString() })
        .eq("gateway", "RAZORPAY")
        .eq("gateway_event_id", eventId);
      if (error) log({ fn: "finishWebhookEvent", op: "update", code: error.code, ids: { event_id: eventId } });
    },
    api: createRazorpayApi({ keyId: state.keyId, keySecret: process.env.RAZORPAY_KEY_SECRET ?? "", fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) }),
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
    log,
    mode: state.mode, // PAY-1 B4: orders carry the key mode; fulfil refuses another mode
    // PAY-1 B5: the receipt / refund confirmation e-mails (at most once; the e-mail job catches up anything missed)
    afterFulfil: async (r) => {
      if (!r.order_id || !r.user_id) return;
      const { sendProEmailNow } = await import("@/lib/email/pro-email-server");
      await sendProEmailNow({ kind: "PRO_RECEIPT", key: `receipt:${r.order_id}`, userId: r.user_id, mode: state.mode });
    },
    afterRefund: async (refundId) => {
      const { sendRefundEmailNow } = await import("@/lib/email/pro-email-server");
      await sendRefundEmailNow(refundId);
    },
  };
}


/** THE server-side Pro check. Fails closed (false) on any error. */
export const hasPro = cache(async (userId: string | null | undefined): Promise<boolean> => {
  if (!userId) return false;
  const { data, error } = await createAdminServerSupabaseClient().rpc("fn_has_pro", { p_user_id: userId });
  if (error) {
    log({ fn: "hasPro", op: "fn_has_pro", code: error.code, ids: { user_id: userId } });
    return false;
  }
  return data === true;
});

// PAY-1 B3 (owner decision 5 / D11): the free usage limits (free_practice_daily / free_memory_lock_active /
// free_daily_mock) are retired — they were read but never enforced; Free vs Pro is the central check only.
export interface AppSettings {
  gstRegistered: boolean;
  foundingLimit: number;
}

/** Documented defaults (migration 113), used only if the settings row cannot be read. */
export const APP_SETTINGS_DEFAULTS: AppSettings = { gstRegistered: false, foundingLimit: 1000 };

export const getAppSettings = cache(async (): Promise<AppSettings> => {
  const { data, error } = await createAdminServerSupabaseClient()
    .from("app_settings")
    .select("gst_registered, founding_limit")
    .maybeSingle();
  if (error || !data) {
    if (error) log({ fn: "getAppSettings", op: "select", code: error.code, ids: {} });
    return APP_SETTINGS_DEFAULTS;
  }
  return {
    gstRegistered: data.gst_registered,
    foundingLimit: data.founding_limit,
  };
});

/** The signed-in user's Pro state (server read; service role, the user id comes from the server session only). */
export async function getProAccount(userId: string | null): Promise<ProAccountView> {
  const account: ProAccountView = { signedIn: !!userId, adultConfirmed: false, currentEnd: null, unlimited: false, foundingBuyer: false };
  if (!userId) return account;
  const admin = createAdminServerSupabaseClient();
  const [profileRes, entRes] = await Promise.all([
    admin.from("user_profiles").select("adult_confirmed_at").eq("id", userId).maybeSingle(),
    admin
      .from("user_entitlements")
      .select("expires_at, founding, starts_at")
      .eq("user_id", userId)
      .eq("is_active", true)
      .is("revoked_at", null)
      .in("entitlement_type", ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"]),
  ]);
  account.adultConfirmed = !!profileRes.data?.adult_confirmed_at;
  const now = Date.now();
  for (const e of entRes.data ?? []) {
    if (e.founding) account.foundingBuyer = true;
    if (e.expires_at === null) account.unlimited = true;
    else if (new Date(e.expires_at).getTime() > now && (!account.currentEnd || e.expires_at > account.currentEnd)) account.currentEnd = e.expires_at;
  }
  return account;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const reasonOf = (v: unknown): PriceReason => (v === "FOUNDING" || v === "LOCKED" ? v : "LIST");

/** PAY-1 P1: the key mode prices are quoted in (a closed checkout shows live prices). */
export function quoteMode(): "test" | "live" {
  const s = checkoutState();
  return s.open ? s.mode : "live";
}

/** fn_pro_quote jsonb → the confirm-step view (null when the quote failed outright). */
export function toQuoteView(raw: unknown, label: string): ProQuoteView | null {
  const q = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!q || q.success !== true) return null;
  const amount = num(q.amount_paise);
  const list = num(q.list_price_paise);
  if (amount === null || list === null || typeof q.plan_code !== "string") return null;
  return {
    planCode: q.plan_code,
    label,
    amountPaise: amount,
    listPricePaise: list,
    priceReason: reasonOf(q.price_reason),
    sellable: q.sellable === true,
    code: str(q.code),
    startsAt: str(q.starts_at),
    endsAt: str(q.ends_at),
    examCycleId: str(q.exam_cycle_id),
    examTitle: str(q.exam_title),
    examWindowEnd: str(q.exam_window_end),
    datesTentative: typeof q.dates_tentative === "boolean" ? q.dates_tentative : null,
  };
}

/**
 * PAY-1 P1 (182): the pricing page. Every price comes from fn_pro_quote_for — the SAME function fn_create_pro_order
 * charges by — so the card, the confirm step and the order can never disagree. Service role; userId from the session.
 */
export async function getProPricing(userId: string | null): Promise<{ plans: ProPlanView[]; account: ProAccountView; founding: FoundingView; cycles: ExamCycleOption[] }> {
  const admin = createAdminServerSupabaseClient();
  const mode = quoteMode();
  const [plansRes, foundingRes, cyclesRes, account] = await Promise.all([
    admin
      .from("pro_plan_versions")
      .select("plan_code, label, badge, price_paise, founding_price_paise, duration_months, billing, end_rule, display_order")
      .eq("active", true)
      .order("display_order"),
    admin.rpc("fn_founding_status"),
    admin.rpc("fn_pro_sellable_cycles", { p_include_qa: mode === "test" }),
    getProAccount(userId),
  ]);
  const rows = plansRes.data ?? [];
  const quotes = await Promise.all(
    rows.map((p) => admin.rpc("fn_pro_quote_for", { p_user_id: userId as string, p_plan_code: p.plan_code, p_gateway_mode: mode })),
  );
  const plans: ProPlanView[] = rows.map((p, i) => {
    const q = (quotes[i].data && typeof quotes[i].data === "object" ? quotes[i].data : {}) as Record<string, unknown>;
    const ok = !quotes[i].error && q.success === true;
    return {
      planCode: p.plan_code,
      label: p.label,
      badge: p.badge,
      // a failed quote shows the list price and is not sellable (fail closed: never a lower price than SQL would charge)
      pricePaise: ok ? (num(q.amount_paise) ?? p.price_paise) : p.price_paise,
      listPricePaise: p.price_paise,
      foundingPricePaise: p.founding_price_paise,
      priceReason: ok ? reasonOf(q.price_reason) : "LIST",
      durationMonths: p.duration_months,
      billing: p.billing === "SUBSCRIPTION" ? "SUBSCRIPTION" : "ONE_TIME",
      endRule: p.end_rule === "EXAM_DATE" ? "EXAM_DATE" : "MONTHS",
      sellable: ok && q.sellable === true,
      code: ok ? str(q.code) : "QUOTE_UNAVAILABLE",
      startsAt: ok ? str(q.starts_at) : null,
      endsAt: ok ? str(q.ends_at) : null,
    };
  });
  const f = (foundingRes.data && typeof foundingRes.data === "object" ? foundingRes.data : {}) as Record<string, unknown>;
  const limit = num(f.limit) ?? 0;
  const founding: FoundingView = { limit, taken: Math.min(num(f.taken) ?? 0, limit), open: !foundingRes.error && f.open === true };
  const cycles: ExamCycleOption[] = (cyclesRes.data ?? []).map((c) => ({
    cycleId: c.exam_cycle_id,
    examTitle: c.exam_title,
    cycleYear: c.cycle_year,
    examWindowEnd: c.exam_window_end ?? null,
    datesTentative: !!c.dates_tentative,
  }));
  return { plans, account, founding, cycles };
}

/** Pro ending within 7 days (dashboard banner, R11: plain facts, no urgency words). Paid / library only; never open-ended. */
export async function getProEndingSoon(userId: string | null): Promise<{ endsAt: string; daysLeft: number } | null> {
  if (!userId) return null;
  const account = await getProAccount(userId);
  if (account.unlimited || !account.currentEnd) return null;
  const daysLeft = Math.ceil((new Date(account.currentEnd).getTime() - Date.now()) / 86400e3);
  return daysLeft <= 7 && daysLeft >= 0 ? { endsAt: account.currentEnd, daysLeft } : null;
}

/**
 * PAY-1 B5: a user's OVERALL Pro end — renewals stack (a new entitlement starts at the old end), so reminders and
 * e-mails use the latest end of every active paid / granted Pro. unlimited = open-ended library Pro (never reminded).
 */
export async function getProEnd(userId: string): Promise<{ endsAt: string | null; unlimited: boolean }> {
  const { data, error } = await createAdminServerSupabaseClient()
    .from("user_entitlements")
    .select("expires_at")
    .eq("user_id", userId)
    .eq("is_active", true)
    .is("revoked_at", null)
    .in("entitlement_type", ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"]);
  if (error) throw new Error(`PRO_END_READ ${error.code ?? ""}`);
  let endsAt: string | null = null;
  const now = Date.now();
  for (const e of data ?? []) {
    if (e.expires_at === null) return { endsAt: null, unlimited: true };
    if (new Date(e.expires_at).getTime() > now && (!endsAt || new Date(e.expires_at) > new Date(endsAt))) endsAt = e.expires_at;
  }
  return { endsAt, unlimited: false };
}

/**
 * PAY-1 B5 reminders: users whose OVERALL Pro end is in (from, to]. A user with a later end (renewed) or open-ended Pro is
 * not listed. mode = the key mode of the order behind that end (a granted pass = live).
 */
export async function listProEnds(from: Date, to: Date, limit: number): Promise<Array<{ userId: string; endsAt: string; mode: "test" | "live" }>> {
  const admin = createAdminServerSupabaseClient();
  const { data: soon, error } = await admin
    .from("user_entitlements")
    .select("user_id")
    .eq("is_active", true)
    .is("revoked_at", null)
    .in("entitlement_type", ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"])
    .gt("expires_at", from.toISOString())
    .lte("expires_at", to.toISOString())
    .limit(limit);
  if (error) throw new Error(`PRO_ENDS_READ ${error.code ?? ""}`);
  const users = [...new Set((soon ?? []).map((e) => e.user_id))];
  if (!users.length) return [];
  const { data: all, error: e2 } = await admin
    .from("user_entitlements")
    .select("user_id, expires_at, order_id")
    .in("user_id", users)
    .eq("is_active", true)
    .is("revoked_at", null)
    .in("entitlement_type", ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"]);
  if (e2) throw new Error(`PRO_ENDS_READ ${e2.code ?? ""}`);
  const best = new Map<string, { endsAt: string | null; orderId: string | null }>();
  for (const e of all ?? []) {
    const cur = best.get(e.user_id);
    if (cur && cur.endsAt === null) continue; // open-ended wins
    if (e.expires_at === null) best.set(e.user_id, { endsAt: null, orderId: null });
    else if (!cur || new Date(e.expires_at) > new Date(cur.endsAt as string)) best.set(e.user_id, { endsAt: e.expires_at, orderId: e.order_id });
  }
  const picked = [...best.entries()].filter(([, v]) => v.endsAt && new Date(v.endsAt) > from && new Date(v.endsAt) <= to);
  const orderIds = picked.map(([, v]) => v.orderId).filter((x): x is string => !!x);
  const modes = new Map<string, string>();
  if (orderIds.length) {
    const { data: orders } = await admin.from("payment_orders").select("id, gateway_mode").in("id", orderIds);
    for (const o of orders ?? []) modes.set(o.id, o.gateway_mode);
  }
  return picked.map(([userId, v]) => ({ userId, endsAt: v.endsAt as string, mode: v.orderId && modes.get(v.orderId) === "test" ? "test" : "live" }));
}

const RECONCILE_JOB = "pro_reconcile";

/**
 * PAY-1 B4: the reconciliation job's wiring (POST /api/cron/reconcile; owner R1–R4). null while checkout is closed — the
 * job is then a no-op. Reads with the service-role client (the payment tables are service-role only).
 */
export function getReconcileDeps(): ReconcileDeps | null {
  const base = getProDeps();
  if (!base) return null;
  const admin = createAdminServerSupabaseClient();
  return {
    ...base,
    acquireLease: async (holder, seconds) => {
      const { data, error } = await admin.rpc("fn_payment_job_lease", { p_job: RECONCILE_JOB, p_holder: holder, p_seconds: seconds });
      if (error) log({ fn: "acquireLease", op: "fn_payment_job_lease", code: error.code, ids: {} });
      return !error && data === true;
    },
    releaseLease: async (holder) => {
      const { error } = await admin.rpc("fn_payment_job_lease", { p_job: RECONCILE_JOB, p_holder: holder, p_seconds: 0 });
      if (error) log({ fn: "releaseLease", op: "fn_payment_job_lease", code: error.code, ids: {} });
    },
    listCandidates: async ({ mode, olderThan, since, limit }) => {
      const { data, error } = await admin
        .from("payment_orders")
        .select("id, user_id, gateway_order_id, amount_paise, currency, status, created_at")
        .eq("order_type", "PRO_PLAN")
        .eq("gateway_mode", mode)
        .in("status", ["PENDING", "FAILED"])
        .not("gateway_order_id", "is", null)
        .lt("created_at", olderThan.toISOString())
        .gte("created_at", since.toISOString())
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) {
        log({ fn: "listCandidates", op: "select", code: error.code, ids: {} });
        return [];
      }
      return (data ?? []).filter((o) => o.gateway_order_id && o.amount_paise) as ReconcileOrderRow[];
    },
    listRefundReplays: async ({ since, limit }) => {
      const { data, error } = await admin
        .from("payment_webhook_events")
        .select("gateway_event_id, raw_payload")
        .eq("gateway", "RAZORPAY")
        .eq("event_type", "refund.processed")
        .eq("processing_status", "FAILED")
        .eq("processing_error", "PAYMENT_NOT_FOUND")
        .gte("received_at", since.toISOString())
        .order("received_at", { ascending: true })
        .limit(limit);
      if (error) {
        log({ fn: "listRefundReplays", op: "select", code: error.code, ids: {} });
        return [];
      }
      return (data ?? []).map((e) => ({ eventId: e.gateway_event_id, payload: e.raw_payload }));
    },
    now: () => new Date(),
    newHolder: () => randomUUID(),
  };
}
