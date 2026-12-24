/**
 * PAY-1 P1 (owner, 21 Dec 2026; pricing-page mockup no. 127 approved; Q5 / Q6 / Q7): the ONE place for the pricing page's
 * words and the Free-tier numbers. Prices are NOT here: they come from the database (pro_plan_versions + fn_pro_quote).
 * Q6: these Free limits are what the page promises; ENFORCING them is a launch condition (P7 gate), not part of P1.
 * Pure; safe on the client.
 */

/** Q6: the Free tier, as numbers (the table and the Free card read these). */
export const FREE_LIMITS = Object.freeze({
  /** full mock series: how many mocks of each exam's series a free account may take */
  seriesMocks: 1,
  topicTestsPerDay: 3,
  /** mistake drills: the latest N mistakes */
  latestMistakes: 20,
});

export type FreeVsProRow = { label: string; free: string | true | null; pro: string | true };

/** "Free and Pro, side by side" (true = a tick, null = not included). */
export const FREE_VS_PRO: readonly FreeVsProRow[] = Object.freeze([
  { label: "Daily Mock", free: true, pro: true },
  { label: "Full mock series", free: `${FREE_LIMITS.seriesMocks} mock`, pro: "All" },
  { label: "Practice re-attempts (unranked)", free: null, pro: true },
  { label: "Score and position", free: true, pro: true },
  { label: "Percentile, time per question, topper comparison", free: null, pro: true },
  { label: "Mistake drills", free: `Latest ${FREE_LIMITS.latestMistakes}`, pro: "Unlimited" },
  { label: "Topic tests", free: `${FREE_LIMITS.topicTestsPerDay} a day`, pro: "Unlimited" },
  { label: "Lessons", free: "All free", pro: "All free" },
  { label: "Exams covered", free: "All", pro: "All" },
]);

export const FREE_CARD_FEATURES: readonly string[] = Object.freeze([
  "Daily Mock",
  `Topic tests, ${FREE_LIMITS.topicTestsPerDay} a day`,
  "Your score and position",
  `Drill your latest ${FREE_LIMITS.latestMistakes} mistakes`,
  "All lessons",
]);

/** Card copy per plan code (the price, the struck list price and the sellable state come from the server). */
export const PLAN_CARD: Readonly<Record<string, { pill: string; period: string | null; note: string; features: readonly string[]; cta: string; highlight?: boolean }>> =
  Object.freeze({
    PRO_MONTHLY: {
      pill: "Monthly",
      period: "month",
      note: "UPI AutoPay. Cancel anytime in 2 taps.",
      features: ["Everything in Free", "Full mock series", "Percentile and topper comparison", "Unlimited mistake drills"],
      cta: "Choose Monthly",
    },
    PRO_EXAM_PASS: {
      pill: "Best for one exam",
      period: null,
      note: "Until your exam date (max 6 months). Pick your exam at checkout.",
      features: ["Everything in Pro", "One payment, no AutoPay", "Extends free if your exam moves later"],
      cta: "Choose Exam Pass",
      highlight: true,
    },
    PRO_YEARLY: {
      pill: "Yearly",
      period: "year",
      note: "One payment, renew anytime.",
      features: ["Everything in Pro", "All exams for 12 months", "Keep this price if you renew within 30 days"],
      cta: "Choose Yearly",
    },
  });

/** Q1: Monthly is shown, not sold, until UPI AutoPay (P3). */
export const MONTHLY_NOT_OPEN_LABEL = "AutoPay opens soon";

/** Q7: the coupon field stays hidden until coupons exist (P2). */
export const SHOW_COUPON_FIELD = false;

/**
 * The line under the cards. "final prices" is a PLACEHOLDER until the CA answers the GST question (O8): change it here
 * only. The refund line matches the Refund policy (first payment, 7 days).
 */
export const PRICE_FINE_PRINT = "Prices shown are final prices. 7-day refund on your first payment. Payments by Razorpay.";

/** Words for the price reason on the confirm step (owner, 21 Dec 2026). */
export const PRICE_REASON_TEXT: Readonly<Record<"LIST" | "FOUNDING" | "LOCKED", string>> = Object.freeze({
  LIST: "Regular price",
  FOUNDING: "Founding member price",
  LOCKED: "Your Yearly price, kept because you renewed within 30 days",
});

export const FAQ: readonly { q: string; a: string }[] = Object.freeze([
  { q: "Does one Pro cover all exams?", a: "Yes. SSC, Railways, Defence, Police and every exam we add." },
  { q: "How do I cancel Monthly?", a: "Monthly opens with UPI AutoPay soon. You will cancel it from Billing, and Pro stays until the month you paid for ends." },
  { q: "What if my exam date changes?", a: "Exam Pass extends for free if your exam moves later (up to 6 months from purchase). It never gets shorter." },
  {
    q: "Refunds?",
    // Q5: the Refund policy's condition, word for word in meaning (content/legal/legal-pages.ts)
    a: "Within 7 days of your first payment, if you have attempted no more than 1 full mock test on Pro, request a refund from Billing.",
  },
]);
