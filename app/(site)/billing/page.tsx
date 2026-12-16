import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { BillingService } from "@/services/billing.service";
import { Container } from "@/components/ui/legacy/container";
import { Card } from "@/components/ui/legacy/card";
import { Badge } from "@/components/ui/legacy/badge";
import { Button } from "@/components/ui/legacy/button";
import { CreditCard, Zap, ArrowRight } from "lucide-react";
import { isProEnabled } from "@/config/payments";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { formatDateShort, formatInr } from "@/lib/format";

export const revalidate = 0;

export default async function BillingPage() {
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath("/billing"));
  // F9-B: own Pro payment receipts (RLS: own rows only); flag off → not queried
  const receipts = isProEnabled()
    ? ((
        await (await createServerSupabaseClient())
          .from("payment_receipts")
          .select("receipt_number, plan_code, period_start, period_end, amount_paise, gateway_payment_id, business_name, created_at, transaction_id")
          .order("created_at", { ascending: false })
          .limit(50)
      ).data ?? [])
    : [];
  // PAY-1 B6 (F8 a): refunds of the user's own payments (RLS: own transactions only)
  const txIds = receipts.map((r) => r.transaction_id).filter((x): x is string => !!x);
  const refunds = new Map<string, { paise: number; full: boolean }>();
  if (txIds.length) {
    const { data: txns } = await (await createServerSupabaseClient()).from("payment_transactions").select("id, refund_amount, status").in("id", txIds);
    for (const t of txns ?? []) if (Number(t.refund_amount ?? 0) > 0) refunds.set(t.id, { paise: Math.round(Number(t.refund_amount) * 100), full: t.status === "REFUNDED" });
  }
  // PAY-1 B1: Pro status from F9 (hasPro + the entitlement end); the legacy GST-invoice list is retired
  const [subStatus, orders] = await Promise.all([BillingService.getUserSubscriptionStatus(), BillingService.getUserPaymentOrders()]);

  return (
    <div className="py-10 bg-slate-50/50 min-h-[calc(100vh-4rem)]">
      <Container className="space-y-8 max-w-4xl">
        {/* Header Banner */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-lg space-y-3">
          <Badge variant="indigo" className="bg-white/20 text-white border-white/20">
            Billing
          </Badge>
          <h1 className="text-2xl sm:text-4xl font-black tracking-tight flex items-center gap-3">
            <CreditCard className="w-8 h-8 text-indigo-400" />
            Subscriptions & Billing Management
          </h1>
          <p className="text-indigo-100 text-sm max-w-xl">
            Your Pro plan, its end date, payment receipts and past payment orders.
          </p>
        </div>

        {/* Current Active Plan Card */}
        <Card className="p-6 space-y-4 border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="space-y-1">
              <span className="text-xs font-bold text-slate-400 font-mono">CURRENT PLAN</span>
              <h2 className="text-xl font-black text-slate-900">
                {subStatus.isPro ? "Courage Library PRO Access Pass" : "Free Student Tier"}
              </h2>
            </div>

            <Badge variant={subStatus.isPro ? "success" : "outline"} className="text-xs font-bold">
              {subStatus.status}
            </Badge>
          </div>

          {subStatus.isPro ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-emerald-600 fill-emerald-600" />
                {subStatus.validUntil ? <>Pro until {formatDateShort(subStatus.validUntil)}</> : <>Pro (no end date)</>}
              </span>
              <Link href="/pricing">
                <Button size="sm" variant="outline" className="text-xs font-bold border-emerald-300">
                  Renew / Extend
                </Button>
              </Link>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-600 flex items-center justify-between">
              <span>Upgrade to PRO to unlock full mock tests, mistake remediation, and flashcards.</span>
              <Link href="/pricing">
                <Button size="sm" variant="default" className="bg-primary-700 hover:bg-primary-800 text-white font-bold text-xs">
                  Upgrade to PRO <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Button>
              </Link>
            </div>
          )}
        </Card>

        {/* Payment Orders History */}
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-slate-600" /> Payment Order History ({orders.length})
          </h2>

          {orders.length === 0 ? (
            <Card className="p-8 text-center text-slate-400">
              <p className="text-xs">No payment orders placed yet.</p>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {orders.map((ord) => (
                <Card key={ord.id} className="p-4 flex items-center justify-between text-xs border-slate-200">
                  <div className="space-y-0.5">
                    <span className="font-bold text-slate-900">{ord.planName || ord.orderType}</span>
                    <span className="text-slate-400 block font-mono text-[11px]">
                      {new Date(ord.createdAt).toLocaleDateString()} • Gateway: {ord.gateway}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-slate-900">₹{ord.totalPayableAmount}</span>
                    <Badge variant={ord.status === "PAID" ? "success" : "warning"} className="text-[10px]">
                      {ord.status}
                    </Badge>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
        {receipts.length > 0 && (
          <Card className="p-6 space-y-3 border-slate-200 bg-white" data-pro-receipts="">
            <h2 className="text-lg font-black text-slate-900">Payment receipts</h2>
            <p className="text-xs text-slate-500">One-time Pro payments. No GST is charged.</p>
            <ul className="divide-y divide-slate-100">
              {receipts.map((r) => (
                <li key={r.receipt_number} className="py-3 text-sm text-slate-700 flex flex-wrap justify-between gap-2">
                  <span className="font-mono">{r.receipt_number}</span>
                  <span>
                    {r.plan_code} · {formatDateShort(r.period_start)} – {formatDateShort(r.period_end)}
                  </span>
                  <span className="font-semibold">
                    {formatInr(r.amount_paise / 100)}
                    {r.transaction_id && refunds.has(r.transaction_id) && (
                      <Badge variant="outline" className="text-[10px] ml-2" data-receipt-refunded="">
                        {refunds.get(r.transaction_id)!.full ? "Refunded" : "Partly refunded"} {formatInr(refunds.get(r.transaction_id)!.paise / 100)}
                      </Badge>
                    )}
                  </span>
                  <span className="w-full text-xs text-slate-500">
                    Paid {formatDateShort(r.created_at)} to {r.business_name} · payment {r.gateway_payment_id}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Container>
    </div>
  );
}
