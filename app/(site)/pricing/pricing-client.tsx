"use client";

import React, { useRef, useState } from "react";
import { PRICING_META } from "@/content/public-pages";
import type { UserSubscriptionStatus } from "@/services/billing.service";
import { Container as DsContainer } from "@/components/ui/layout";
import { Badge as DsBadge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Radio } from "@/components/ui/radio";
import { PaymentConsentLine } from "@/components/legal/consent-lines";
import { PricingCard, type PricingFeature } from "@/components/ui/domain/pricing-card";
import { formatDateShort, formatInr } from "@/lib/format";
import { createProOrderAction, quoteProPlanAction } from "./actions";
import type { ExamCycleOption, FoundingView, ProAccountView, ProPlanView, ProQuoteView } from "@/lib/payments/pro-types";
import {
  FAQ,
  FREE_CARD_FEATURES,
  FREE_VS_PRO,
  MONTHLY_NOT_OPEN_LABEL,
  PLAN_CARD,
  PRICE_FINE_PRINT,
  PRICE_REASON_TEXT,
} from "@/config/pro-plans";

export type ProCheckoutView = { open: true; keyId: string } | { open: false; message: string };

export interface ProPricingProps {
  plans: ProPlanView[];
  account: ProAccountView;
  founding: FoundingView;
  cycles: ExamCycleOption[];
  checkout: ProCheckoutView;
  legal: { terms: string; refund: string; privacy: string };
}

interface PricingClientProps {
  subStatus: UserSubscriptionStatus;
  paymentsEnabled: boolean;
  /** F9-B: present only when PAYMENTS_ENABLED and PRO_ENABLED are both on (server flags). */
  pro: ProPricingProps | null;
}

export function PricingClient({ subStatus, paymentsEnabled, pro }: PricingClientProps) {
  // UX-2b.H (H-7): while payments are off, nothing may look purchasable.
  if (!paymentsEnabled) return <PaymentsOffView subStatus={subStatus} />;
  if (!pro) return <PaymentsOffView subStatus={subStatus} />;
  return <ProPricingView {...pro} />;
}

const ORDER_ERROR: Record<string, string> = {
  AGE_REQUIRED: "Please confirm that you are 18 or older before buying.",
  ALREADY_UNLIMITED: "You already have Pro with no end date. There is nothing to buy.",
  ALREADY_COVERED: "Your current Pro already lasts past this exam's end date, so an Exam Pass would add nothing.",
  EXAM_REQUIRED: "Please pick your exam first.",
  EXAM_NOT_SELLABLE: "This exam can't be chosen right now. Please pick another exam.",
  PLAN_NOT_ON_SALE: "This plan isn't open yet.",
  RATE_LIMITED: "Too many attempts in a short time. Please try again in 10 minutes.",
  PLAN_NOT_FOUND: "This plan is no longer available. Please reload the page.",
  IDEMPOTENCY_KEY_USED: "This attempt has expired. Please reload the page and try again.",
  ORDER_IN_PROGRESS: "Your previous attempt is still being set up. Please wait a moment and try again.",
  GATEWAY_UNAVAILABLE: "We couldn't reach the payment provider. You have not been charged. Please try again.",
  QUOTE_UNAVAILABLE: "We couldn't load the price just now. Please try again.",
  PRICE_CHANGED: "The price changed since you checked it. You have not been charged. Please check the new price and try again.",
  SIGN_IN_REQUIRED: "Please sign in to continue.",
  UNAUTHENTICATED: "Please sign in to continue.",
};
const GENERIC_ERROR = "Something went wrong. You have not been charged. Please try again.";
const VERIFY_PENDING =
  "We received your payment and are confirming it. Your Pro will appear within a few minutes; refresh this page to check. You will not be charged twice.";

type RazorpayResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayCtor = new (opts: Record<string, unknown>) => { open(): void };

function loadCheckoutScript(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error("checkout")));
    s.onerror = () => reject(new Error("checkout"));
    document.body.appendChild(s);
  });
}

const rupees = (paise: number) => formatInr(paise / 100);
const cycleLabel = (c: ExamCycleOption) =>
  `${c.examTitle} ${c.cycleYear} · ${c.examWindowEnd ? `exam ${formatDateShort(c.examWindowEnd)}${c.datesTentative ? " (tentative)" : ""}` : "exam date not announced"}`;

type Step = { kind: "plans" } | { kind: "pick"; planCode: string } | { kind: "confirm"; quote: ProQuoteView; changedFrom?: number };

/**
 * PAY-1 P1 payments-ON view (mockup no. 127, owner-approved 21 Dec 2026; Q1–Q8). Four cards: Free · Monthly (shown, not
 * sold: "AutoPay opens soon") · Exam Pass ("Best for one exam"; pick the exam, then confirm) · Yearly. The founding
 * bar is the live seat count. Every price is the server's quote (fn_pro_quote / fn_pro_quote_for) — the struck price is
 * the real list price and the confirm step shows plan, amount, price reason, start and end dates and the refund terms
 * BEFORE paying (R11 / R12: no countdown, no pre-ticked box). The browser gets only the public key id.
 */
function ProPricingView({ plans, account, founding, cycles, checkout, legal }: ProPricingProps) {
  const [step, setStep] = useState<Step>({ kind: "plans" });
  const [cycleId, setCycleId] = useState<string>("");
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ expiresAt: string | null; receipt: string | null; pending?: boolean } | null>(null);
  // one idempotency key per plan + exam for this page view: a double click returns the same open order
  const keys = useRef<Record<string, string>>({});
  const showFounding = founding.limit > 0 && plans.some((p) => p.foundingPricePaise !== null);

  /** changedFrom: the amount the student confirmed before the price changed (PRICE_CHANGED) — shown with the new one */
  async function confirm(planCode: string, examCycleId: string | null, changedFrom?: number) {
    setError(null);
    setQuoting(true);
    try {
      const r = await quoteProPlanAction(planCode, examCycleId);
      if (!r.ok) setError(ORDER_ERROR[r.code] ?? GENERIC_ERROR);
      else if (!r.quote.sellable) {
        setStep({ kind: "plans" });
        setError(ORDER_ERROR[r.quote.code ?? ""] ?? GENERIC_ERROR);
      } else setStep({ kind: "confirm", quote: r.quote, changedFrom });
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setQuoting(false);
    }
  }

  function choose(plan: ProPlanView) {
    setError(null);
    if (plan.endRule === "EXAM_DATE") {
      setStep({ kind: "pick", planCode: plan.planCode });
      return;
    }
    void confirm(plan.planCode, null);
  }

  async function pay(quote: ProQuoteView) {
    if (!checkout.open || busy) return;
    setBusy(true);
    setError(null);
    try {
      // the key covers the confirmed amount too: a re-confirmed new price is a new attempt, a double click the same one
      const k = `${quote.planCode}:${quote.examCycleId ?? ""}:${quote.amountPaise}`;
      keys.current[k] ??= crypto.randomUUID().replace(/-/g, "");
      const order = await createProOrderAction(quote.planCode, keys.current[k], quote.examCycleId, quote.amountPaise);
      if (!order.ok) {
        setBusy(false);
        // owner 21 Dec: the price changed between the confirm step and the order — nothing was charged; show the new
        // price and ask again (never charge more than the student confirmed)
        if (order.code === "PRICE_CHANGED") await confirm(quote.planCode, quote.examCycleId, quote.amountPaise);
        else setError(ORDER_ERROR[order.code] ?? GENERIC_ERROR);
        return;
      }
      const Razorpay = await loadCheckoutScript();
      const rzp = new Razorpay({
        key: order.keyId,
        order_id: order.gatewayOrderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: "Courage Library",
        description: quote.label,
        handler: async (resp: RazorpayResponse) => {
          try {
            const res = await fetch("/api/payments/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(resp) });
            const data = (await res.json().catch(() => null)) as { ok?: boolean; expiresAt?: string | null; receiptNumber?: string | null } | null;
            setDone(data?.ok ? { expiresAt: data.expiresAt ?? null, receipt: data.receiptNumber ?? null } : { expiresAt: null, receipt: null, pending: true });
          } catch {
            setDone({ expiresAt: null, receipt: null, pending: true });
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rzp.open();
    } catch {
      setError(GENERIC_ERROR);
      setBusy(false);
    }
  }

  /** what a plan card's button does for this visitor (the same gates the server enforces) */
  function cardAction(plan: ProPlanView): React.ReactNode {
    const card = PLAN_CARD[plan.planCode];
    const label = card?.cta ?? `Choose ${plan.label}`;
    if (plan.billing === "SUBSCRIPTION") {
      return (
        <Button variant="secondary" size="lg" fullWidth disabled data-pro-plan={plan.planCode}>
          {MONTHLY_NOT_OPEN_LABEL}
        </Button>
      );
    }
    if (account.unlimited || !checkout.open) {
      return (
        <Button variant={card?.highlight ? "primary" : "secondary"} size="lg" fullWidth disabled data-pro-plan={plan.planCode}>
          {label}
        </Button>
      );
    }
    if (!account.signedIn) {
      return (
        <ButtonLink href="/auth/login?next=/pricing" variant={card?.highlight ? "primary" : "secondary"} size="lg" fullWidth>
          {label}
        </ButtonLink>
      );
    }
    if (!account.adultConfirmed) {
      return (
        <ButtonLink href="/confirm-age?next=/pricing" variant={card?.highlight ? "primary" : "secondary"} size="lg" fullWidth>
          {label}
        </ButtonLink>
      );
    }
    return (
      <Button
        variant={card?.highlight ? "primary" : "secondary"}
        size="lg"
        fullWidth
        loading={quoting}
        disabled={busy || !!done}
        onClick={() => choose(plan)}
        data-pro-plan={plan.planCode}
      >
        {label}
      </Button>
    );
  }

  let panel: React.ReactNode = null;
  if (done) {
    panel = done.pending ? (
      <Alert tone="info">{VERIFY_PENDING}</Alert>
    ) : (
      <Alert tone="success" title="Payment received">
        {done.expiresAt ? `You're on Pro until ${formatDateShort(done.expiresAt)}.` : "Your Pro is active."}
        {done.receipt ? ` Receipt ${done.receipt} is in Billing.` : ""}
      </Alert>
    );
  } else if (step.kind === "pick") {
    panel = (
      <section aria-labelledby="pro-pick" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6" data-pro-pick="">
        <h2 id="pro-pick" className="text-h3 font-semibold text-fg">
          Pick your exam
        </h2>
        <p className="text-body-sm text-fg-secondary">Your Exam Pass lasts until 7 days after this exam (at most 6 months). If the exam moves later, it extends for free.</p>
        {cycles.length === 0 ? (
          <Alert tone="info">No exam can be chosen right now. Exams open here when their full mock series is ready.</Alert>
        ) : (
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Your exam</legend>
            {cycles.map((c) => (
              <Radio key={c.cycleId} tile name="pro-exam" value={c.cycleId} checked={cycleId === c.cycleId} onChange={() => setCycleId(c.cycleId)} label={cycleLabel(c)} />
            ))}
          </fieldset>
        )}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="secondary" size="lg" onClick={() => setStep({ kind: "plans" })}>
            Back
          </Button>
          <Button size="lg" loading={quoting} disabled={!cycleId} onClick={() => confirm(step.planCode, cycleId)}>
            Continue
          </Button>
        </div>
      </section>
    );
  } else if (step.kind === "confirm") {
    const q = step.quote;
    panel = (
      <section aria-labelledby="pro-confirm" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6" data-pro-confirm="">
        <h2 id="pro-confirm" className="text-h3 font-semibold text-fg">
          Check before you pay
        </h2>
        {step.changedFrom !== undefined && step.changedFrom !== q.amountPaise && (
          <Alert tone="warning" live data-pro-price-changed="">
            The price changed from {rupees(step.changedFrom)} to {rupees(q.amountPaise)} since you checked it. You have not been charged.
            Please check the details below and confirm again.
          </Alert>
        )}
        <dl className="flex flex-col gap-2 text-body-sm" data-pro-summary="">
          <Row label="Plan">
            {q.label}
            {q.examTitle ? ` · ${q.examTitle}` : ""}
          </Row>
          <Row label="Amount">
            <span className="font-semibold tabular-nums">{rupees(q.amountPaise)}</span>
            {q.listPricePaise > q.amountPaise && (
              <span className="ml-2 text-fg-secondary">
                <span className="sr-only">Regular price </span>
                <s>{rupees(q.listPricePaise)}</s>
              </span>
            )}
          </Row>
          <Row label="Price">{PRICE_REASON_TEXT[q.priceReason]}</Row>
          <Row label="Starts">{q.startsAt ? (account.currentEnd ? `${formatDateShort(q.startsAt)} (after your current Pro)` : `${formatDateShort(q.startsAt)} (today)`) : "—"}</Row>
          <Row label="Ends">
            {q.endsAt ? formatDateShort(q.endsAt) : "—"}
            {q.examTitle && q.datesTentative ? " (the exam date is tentative; a later date extends it)" : ""}
          </Row>
        </dl>
        <p className="text-body-sm text-fg-secondary">
          One-time payment. No auto-renew. No GST is charged.{" "}
          <a href={legal.refund} className="text-link underline">
            Refund terms
          </a>
        </p>
        {/* LEGAL-PAGES-1: the consent line comes BEFORE the pay button */}
        <PaymentConsentLine hrefs={legal}>Payments are processed by Razorpay.</PaymentConsentLine>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="secondary" size="lg" disabled={busy} onClick={() => setStep({ kind: "plans" })}>
            Back
          </Button>
          <Button size="lg" loading={busy} disabled={!checkout.open} onClick={() => pay(q)} data-pro-pay="">
            Pay {rupees(q.amountPaise)}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <DsContainer className="flex flex-col gap-10 py-8 lg:py-12">
      <header className="mx-auto flex max-w-2xl flex-col gap-2 text-center">
        <h1 className="text-h1 font-bold text-fg">One Pro. Every exam.</h1>
        <p className="text-body text-fg-secondary">
          Start free with Daily Mock. Go Pro for full mock series, every analysis and unlimited mistake drills, for all your exams.
        </p>
        {showFounding && (
          <div className="mx-auto mt-4 w-full max-w-xl rounded-card bg-warning-50 p-4 text-left text-warning-800" data-pro-founding="">
            <p className="font-semibold">
              {founding.open
                ? `Founding member prices: ${founding.taken.toLocaleString("en-IN")} of ${founding.limit.toLocaleString("en-IN")} taken`
                : `Founding member prices: all ${founding.limit.toLocaleString("en-IN")} taken`}
            </p>
            <p className="text-body-sm">Keep the founding price when you renew before your Pro ends or within 30 days after.</p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-warning-200" aria-hidden="true">
              <i className="block h-full bg-warning-600" style={{ width: `${founding.limit ? Math.min(100, (founding.taken / founding.limit) * 100) : 100}%` }} />
            </div>
          </div>
        )}
      </header>

      {account.unlimited && <Alert tone="success">You have Pro with no end date. There is nothing to buy.</Alert>}
      {!checkout.open && <Alert tone="info">{checkout.message}</Alert>}
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}

      {panel ? (
        <div className="mx-auto w-full max-w-xl">{panel}</div>
      ) : (
        <div className="grid w-full gap-4 sm:grid-cols-2 xl:grid-cols-4" data-pro-plans="">
          <PlanCard pill="Free" name="Free" price="₹0" was={null} note="Free forever" features={FREE_CARD_FEATURES}>
            <ButtonLink href="/mock-tests" variant="secondary" size="lg" fullWidth>
              Start free
            </ButtonLink>
          </PlanCard>
          {plans.map((p) => {
            const card = PLAN_CARD[p.planCode];
            return (
              <PlanCard
                key={p.planCode}
                pill={card?.pill ?? p.label}
                name={p.label}
                price={rupees(p.pricePaise)}
                period={card?.period ?? null}
                was={p.listPricePaise > p.pricePaise ? rupees(p.listPricePaise) : null}
                note={card?.note ?? ""}
                features={card?.features ?? []}
                highlight={!!card?.highlight}
              >
                {cardAction(p)}
              </PlanCard>
            );
          })}
        </div>
      )}

      {!panel && (
        <div className="flex flex-col items-center gap-3">
          {/* Q7: no coupon field until coupons exist (P2); SHOW_COUPON_FIELD is false */}
          <p className="text-center text-caption text-fg-secondary">{PRICE_FINE_PRINT}</p>
        </div>
      )}

      <section aria-labelledby="free-vs-pro" className="flex flex-col gap-4">
        <h2 id="free-vs-pro" className="text-h2 font-semibold text-fg">
          Free and Pro, side by side
        </h2>
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left text-caption text-fg-secondary">
                <th className="p-3 font-semibold">What you get</th>
                <th className="p-3 text-center font-semibold">Free</th>
                <th className="p-3 text-center font-semibold">Pro</th>
              </tr>
            </thead>
            <tbody>
              {FREE_VS_PRO.map((r) => (
                <tr key={r.label} className="border-b border-line last:border-0">
                  <td className="p-3 text-fg">{r.label}</td>
                  <Cell v={r.free} />
                  <Cell v={r.pro} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="pro-faq" className="flex flex-col gap-4">
        <h2 id="pro-faq" className="text-h2 font-semibold text-fg">
          Questions
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          {FAQ.map((f) => (
            <div key={f.q} className="rounded-card border border-line bg-surface p-4 text-body-sm">
              <p className="font-semibold text-fg">{f.q}</p>
              <p className="text-fg-secondary">{f.a}</p>
            </div>
          ))}
        </div>
      </section>
    </DsContainer>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-fg-secondary">{label}</dt>
      <dd className="text-right text-fg">{children}</dd>
    </div>
  );
}

function Cell({ v }: { v: string | true | null }) {
  if (v === true)
    return (
      <td className="p-3 text-center font-semibold text-success-800">
        <span aria-label="Included">✓</span>
      </td>
    );
  if (v === null)
    return (
      <td className="p-3 text-center text-fg-secondary">
        <span aria-label="Not included">—</span>
      </td>
    );
  return <td className="p-3 text-center text-fg">{v}</td>;
}

function PlanCard(props: {
  pill: string;
  name: string;
  price: string;
  period?: string | null;
  was: string | null;
  note: string;
  features: readonly string[];
  highlight?: boolean;
  children: React.ReactNode;
}) {
  const id = `plan-${props.name.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      className={`flex flex-col gap-2 rounded-card bg-surface p-6 ${props.highlight ? "border-2 border-primary-600 shadow-e2" : "border border-line"}`}
    >
      <DsBadge tone={props.highlight ? "primary" : "neutral"} className="self-start">
        {props.pill}
      </DsBadge>
      <h3 id={id} className="text-h3 font-semibold text-fg">
        {props.name}
      </h3>
      <p className="flex items-baseline gap-1">
        <span className="text-h1 font-bold tabular-nums text-fg">{props.price}</span>
        {props.period && <span className="text-body-sm text-fg-secondary">/ {props.period}</span>}
      </p>
      <p className="min-h-[1.5rem] text-body-sm text-fg-secondary">
        {props.was && (
          <>
            <span className="sr-only">Regular price </span>
            <s>{props.was}</s>
          </>
        )}
      </p>
      <p className="min-h-[2.75rem] text-body-sm text-fg-secondary">{props.note}</p>
      <ul className="mb-2 flex flex-1 flex-col gap-2 text-body-sm text-fg">
        {props.features.map((f) => (
          <li key={f} className="flex gap-2">
            <span aria-hidden="true" className="font-bold text-success-800">
              ✓
            </span>
            {f}
          </li>
        ))}
      </ul>
      {props.children}
    </section>
  );
}

// Features a free account can use today. Each one is live and verified (UX-2b.H report §2); dormant features
// (courses, battles, live tests, descriptive evaluation) are not listed while their flags are off.
const FREE_FEATURES: PricingFeature[] = [
  { label: "Mock tests with full answer review", included: true },
  { label: "Mistake Vault: revise and drill every question you got wrong", included: true },
  { label: "Exam guides: pattern, syllabus and eligibility", included: true },
];

/** Payments off: DESIGN_SYSTEM Pricing card "Opening soon" variant; no price, no checkout, no coupon, no badge. */
function PaymentsOffView({ subStatus }: { subStatus: UserSubscriptionStatus }) {
  return (
    <DsContainer className="flex flex-col gap-8 py-8 lg:py-12">
      <header className="mx-auto flex max-w-2xl flex-col gap-2 text-center">
        <h1 className="text-h1 font-bold text-fg">Plans and pricing</h1>
        <p className="text-body-lg font-semibold text-fg" data-pricing-headline="">{PRICING_META.headline}</p>
        <p className="text-body text-fg-secondary">
          Courage Library is free during early access. Pro is not open yet, and there is nothing to pay today.
        </p>
      </header>

      {subStatus.isPro && subStatus.validUntil && (
        <Alert tone="success" className="mx-auto w-full max-w-xl">
          You&apos;re on Pro until {formatDateShort(subStatus.validUntil)}.
        </Alert>
      )}

      <div className="mx-auto grid w-full max-w-4xl gap-6 md:grid-cols-2">
        <PricingCard
          name="Free"
          priceInr={0}
          period={null}
          features={FREE_FEATURES}
          ctaHref="/mock-tests"
          ctaLabel="Take a free mock test"
        />

        <section aria-labelledby="plan-pro" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="plan-pro" className="text-h3 font-semibold text-fg">
              Pro
            </h3>
            <DsBadge tone="neutral">Opening soon</DsBadge>
          </div>
          <p className="text-h3 font-semibold text-fg">Pricing announced soon</p>
          <p className="text-body-sm text-fg-secondary">
            Pro is not open yet. What it includes and what it costs will be announced here before it opens.
          </p>
          <span
            className="mt-auto inline-flex h-11 w-full items-center justify-center rounded-control border border-line-control bg-surface text-body font-medium text-fg-secondary"
            aria-disabled="true"
          >
            Opening soon
          </span>
        </section>
      </div>
    </DsContainer>
  );
}
