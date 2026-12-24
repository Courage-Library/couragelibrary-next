"use server";

import { getServerSession } from "@/lib/auth/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getProDeps, quoteMode, toQuoteView } from "@/lib/payments/pro-server";
import { createProOrder } from "@/lib/payments/pro-flows";
import { isOptionalCycleId, isProPlanCode } from "@/lib/payments/razorpay-core";
import { checkoutState } from "@/config/payments";
import type { ProQuoteView } from "@/lib/payments/pro-types";

export type CreateProOrderResult =
  | { ok: true; keyId: string; gatewayOrderId: string; amountPaise: number; currency: string; planCode: string }
  | { ok: false; code: string };

export type ProQuoteResult = { ok: true; quote: ProQuoteView } | { ok: false; code: string };

/**
 * F9-B: create a Pro order. Auth required; 18+, the price (founding seat / Yearly lock / list), the founding limit, the
 * Exam Pass dates, the rate limit and double-click idempotency are enforced by fn_create_pro_order (service role) — the
 * client sends only the plan code, its key, for an Exam Pass the exam cycle id, and the amount the student confirmed on
 * the confirm step (owner 21 Dec): a different fresh price → PRICE_CHANGED, nothing charged; the page re-confirms.
 */
export async function createProOrderAction(planCode: string, idempotencyKey: string, examCycleId: string | null, expectedAmountPaise: number): Promise<CreateProOrderResult> {
  const state = checkoutState();
  const deps = getProDeps();
  if (!state.open || !deps) return { ok: false, code: state.open ? "PAYMENTS_UNAVAILABLE" : state.reason };
  const session = await getServerSession();
  if (session.state !== "user") return { ok: false, code: session.state === "error" ? "SESSION_UNAVAILABLE" : "UNAUTHENTICATED" };
  const r = await createProOrder({ userId: session.user.id, email: session.user.email ?? null, planCode, idempotencyKey, examCycleId, expectedAmountPaise }, deps);
  if (!r.ok) return { ok: false, code: r.code };
  return { ok: true, keyId: state.keyId, gatewayOrderId: r.gatewayOrderId, amountPaise: r.amountPaise, currency: r.currency, planCode: r.planCode };
}

/**
 * PAY-1 P1 (owner change A): the confirm step's quote — plan, amount, price reason, start and end dates. Runs as the
 * signed-in student (their own session client → fn_pro_quote, which uses auth.uid() only): no user id is ever sent.
 */
export async function quoteProPlanAction(planCode: string, examCycleId: string | null = null): Promise<ProQuoteResult> {
  if (!isProPlanCode(planCode) || !isOptionalCycleId(examCycleId)) return { ok: false, code: "INVALID_INPUT" };
  const session = await getServerSession();
  if (session.state !== "user") return { ok: false, code: session.state === "error" ? "SESSION_UNAVAILABLE" : "UNAUTHENTICATED" };
  const supabase = await createServerSupabaseClient();
  const [q, p] = await Promise.all([
    supabase.rpc("fn_pro_quote", { p_plan_code: planCode, p_exam_cycle_id: examCycleId ?? undefined, p_gateway_mode: quoteMode() }),
    supabase.from("pro_plan_versions").select("label").eq("plan_code", planCode).eq("active", true).maybeSingle(),
  ]);
  if (q.error) return { ok: false, code: "QUOTE_UNAVAILABLE" };
  const quote = toQuoteView(q.data, p.data?.label ?? planCode);
  if (!quote) {
    const code = q.data && typeof q.data === "object" ? (q.data as Record<string, unknown>).code : null;
    return { ok: false, code: typeof code === "string" ? code : "QUOTE_UNAVAILABLE" };
  }
  return { ok: true, quote };
}
