/** F9-B view types shared by the server read model (pro-server.ts) and the pricing client. Types only. */

/** PAY-1 P1 (182): why the price is what it is — fn_pro_quote_for decides; the page and the order show the same reason. */
export type PriceReason = "LIST" | "FOUNDING" | "LOCKED";

export interface ProPlanView {
  planCode: string;
  label: string;
  badge: string | null;
  /** the caller's price now (the quote): founding / locked / list — exactly what the order would charge */
  pricePaise: number;
  /** the list price (struck through when pricePaise is lower) */
  listPricePaise: number;
  foundingPricePaise: number | null;
  priceReason: PriceReason;
  durationMonths: number;
  billing: "ONE_TIME" | "SUBSCRIPTION";
  endRule: "MONTHS" | "EXAM_DATE";
  /** the quote's sellable flag and code (PLAN_NOT_ON_SALE for Monthly until AutoPay, ALREADY_UNLIMITED, EXAM_REQUIRED …) */
  sellable: boolean;
  code: string | null;
  /** the period a payment now would buy (MONTHS plans; an Exam Pass needs its exam first) */
  startsAt: string | null;
  endsAt: string | null;
}

/** the founding bar: "X of 1,000 taken" (live seats only; never over the limit on screen) */
export interface FoundingView {
  limit: number;
  taken: number;
  open: boolean;
}

/** one exam a student can pick for an Exam Pass (fn_pro_sellable_cycles — the ONE sellable check, P7 plugs in there) */
export interface ExamCycleOption {
  cycleId: string;
  examTitle: string;
  cycleYear: number;
  examWindowEnd: string | null;
  datesTentative: boolean;
}

/** the confirm step: plan, amount, price reason, start and end dates (owner, 21 Dec 2026) */
export interface ProQuoteView {
  planCode: string;
  label: string;
  amountPaise: number;
  listPricePaise: number;
  priceReason: PriceReason;
  sellable: boolean;
  code: string | null;
  startsAt: string | null;
  endsAt: string | null;
  examCycleId: string | null;
  examTitle: string | null;
  examWindowEnd: string | null;
  datesTentative: boolean | null;
}

export interface ProAccountView {
  signedIn: boolean;
  adultConfirmed: boolean;
  /** latest end of the user's active paid / granted Pro (a new period starts here); null = none or open-ended */
  currentEnd: string | null;
  unlimited: boolean;
  foundingBuyer: boolean;
}
