/**
 * LANDING-2 §5 public feature pages (/features/mistake-vault; /features/memory-lock only while MEMORY_LOCK_ENABLED is
 * on). Copy describes what the product does today — no numbers, no claims a signed-out visitor cannot check later.
 * Visitors get "Start free" (or "Explore exams" while sign-up is closed); a signed-in student gets the real feature
 * (the pre-paint data-auth hint picks the link — the page stays cached).
 */
export type FeatureSlug = "mistake-vault" | "memory-lock";

export interface FeaturePageCopy {
  slug: FeatureSlug;
  /** the real, signed-in route */
  appHref: string;
  metaTitle: string;
  metaDescription: string;
  name: string;
  titleA: string;
  titleB: string;
  lead: string;
  benefitsHeading: string;
  benefits: ReadonlyArray<{ title: string; text: string }>;
  exampleLabel: string;
  example: { heading: string; rows: ReadonlyArray<{ topic: string; note: string; tag: string }> };
  open: string;
}

export const FEATURE_PAGES: Record<FeatureSlug, FeaturePageCopy> = {
  "mistake-vault": {
    slug: "mistake-vault",
    appHref: "/mistakes",
    metaTitle: "Mistake Vault — every wrong answer, saved for revision",
    metaDescription: "Mistake Vault keeps every question you get wrong in Courage Library mocks and practice, shows why you missed it and what to revise next. Free.",
    name: "Mistake Vault",
    titleA: "Mistake Vault.",
    titleB: "Every wrong answer, kept for revision.",
    lead: "Questions you get wrong in mock tests and practice are saved automatically, so revision starts from your own mistakes, not from a guess.",
    benefitsHeading: "What it does for you",
    benefits: [
      { title: "Saved automatically", text: "Every wrong answer from a mock or practice session lands in your vault, with the correct answer and the explanation." },
      { title: "See why you missed it", text: "Each mistake is sorted by the reason behind it, so you can spot the pattern across topics and subjects." },
      { title: "Revise what matters", text: "A revision plan points you to the topics to focus on, and you can drill your own mistakes until they stick." },
    ],
    exampleLabel: "Example",
    example: {
      heading: "Your vault",
      rows: [
        { topic: "Percentage", note: "Successive discount", tag: "Repeated" },
        { topic: "Error spotting", note: "Subject–verb agreement", tag: "Revisiting" },
        { topic: "Time & work", note: "Pipes and cisterns", tag: "Mastered" },
      ],
    },
    open: "Open Mistake Vault",
  },
  "memory-lock": {
    slug: "memory-lock",
    appHref: "/memory-lock",
    metaTitle: "Memory Lock — spaced revision, right on time",
    metaDescription: "Memory Lock brings back the questions you got wrong on a schedule — 1, 3, 7, 14 and 30 days — until you answer them right. Free on Courage Library.",
    name: "Memory Lock",
    titleA: "Memory Lock.",
    titleB: "Spaced revision, right on time.",
    lead: "Questions you got wrong come back on a schedule until you answer them right on different days — so what you learn stays learned.",
    benefitsHeading: "What it does for you",
    benefits: [
      { title: "Added for you", text: "Wrong answers from practice and mock tests are added automatically — nothing to set up." },
      { title: "Right on time", text: "Each question returns after 1, 3, 7, 14 and 30 days, so you revise just before you would forget." },
      { title: "Locked for good", text: "A question is locked once you answer it right on at least two different days and its next review is a week or more away." },
    ],
    exampleLabel: "Example",
    example: {
      heading: "Due today",
      rows: [
        { topic: "Number system", note: "Back after 3 days", tag: "Due" },
        { topic: "Synonyms", note: "Back after 7 days", tag: "Due" },
        { topic: "Indian polity", note: "Answered right twice", tag: "Locked" },
      ],
    },
    open: "Open Memory Lock",
  },
};
