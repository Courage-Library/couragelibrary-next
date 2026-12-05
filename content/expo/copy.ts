/**
 * EXPO-2 /expo story copy (docs/design/EXPO_V2_SPEC.md, owner-approved 4 Dec 2026; visual reference
 * docs/design/expo-v2-reference.html). English only. HONESTY (spec §0, owner Step 1 answers): every claim matches what is
 * live today, else it carries its label — "Example", "Coming soon", "Opens soon". Pilot numbers are from the earlier
 * system and always say "pilot". Data-driven lines (exam status, Hindi, Memory Lock, challenge length) are functions of
 * the server's facts, never fixed strings. Gated by scripts/test_expo2.cjs.
 */
export const EXPO_COPY = {
  title: "The Courage Story",
  description: "How Courage Library turns every mock into a lesson: a 10-scene story for AI NEXUS 2026.",
  brand: "Courage Library",
  storyLabel: "The Courage Story",
  sceneOf: (n: number, total: number) => `Scene ${n} of ${total}`,
  skip: "Skip",
  back: "Previous scene",
  forward: "Next scene",
  example: "Example",
  comingSoon: "Coming soon",

  s1: {
    eyebrow: "Every government-exam aspirant knows this",
    h2a: "Mock after mock.",
    h2b: "Still stuck?",
    cardsLabel: "Example scores",
    cards: [
      { name: "Mock 12", score: "112" },
      { name: "Mock 13", score: "115" },
      { name: "Mock 14", score: "113" },
    ],
    questions: ["Why did I lose marks?", "Which topic is weak?", "What should I study next?"],
    cta: "Show me another way",
  },
  s2: {
    eyebrow: "Courage Library",
    h2a: "Not just a score.",
    h2b: "A full loop.",
    nodes: ["Explore", "Learn", "Practice", "Mock", "Analyze", "Diagnose", "Master"],
    core: ["Learn smarter.", "Prepare", "independently."],
    sub: "Every step feeds the next, so each attempt makes you better.",
    cta: "See how it works",
  },
  s3: {
    tag: "Learn",
    h2a: "Learn a topic once.",
    h2b: "Use it in every exam.",
    lessonSmall: "Example lesson",
    lessonTitle: "Percentage",
    /** HINDI-CLAIM-1 (L-11 helper): "English + हिंदी" only with ≥ 10 published Hindi lessons */
    language: (hindiLive: boolean) => (hindiLive ? "English + हिंदी" : "English · हिंदी on the way"),
    live: "Live",
    sub: "One syllabus, shared by every exam. A student preparing for two exams never starts again.",
    cta: "Next: the real exam feel",
  },
  s4: {
    tag: "Mock tests",
    h2a: "Feels like",
    h2b: "exam day.",
    uiBar: "SSC CGL · Tier 1 · Section 2 of 4",
    watermark: "Courage Library · Candidate 0412 · Courage Library",
    toast: "Tab switch detected. Tab switches are counted.",
    feats: ["Server keeps the clock", "Answers autosave", "Full screen + tab watch", "Real pattern and marking"],
    cta: "Then what happens to mistakes?",
  },
  s5: {
    tag: "Try it · Example",
    h2a: "A wrong answer",
    h2b: "becomes a lesson.",
    question: "A price rises by 20%, then falls by 20%. What is the net change?",
    options: [
      { key: "a", label: "No change" },
      { key: "b", label: "4% loss" },
      { key: "c", label: "4% gain" },
      { key: "d", label: "2% loss" },
    ],
    correctKey: "b",
    vaultH: "Saved to your Mistake Vault",
    vaultP: "with the full explanation",
    learnH: "Learn: Successive Percentage Change",
    learnP: "Example lesson: the exact topic behind the question",
    rightH: "Correct.",
    explanation: "Net = 1.2 × 0.8 = 0.96, a 4% loss.",
    cta: "Next: never forget it",
  },
  s6: {
    tag: "Memory Lock",
    h2a: "We bring it back",
    h2b: "before you forget.",
    /** the real Memory Lock ladder starts 1 → 3 → 7 → 14 days (lib/memory-lock/scheduler.ts) */
    days: ["Day 1", "Day 3", "Day 7", "Day 14"],
    recall: "Your recall of this question",
    sub: "Mistakes come back as short revision at the right time, so they stay fixed.",
    cta: "Next: why students keep coming back",
  },
  s7: {
    tag: "Coins · Example · from our pilot",
    h2a: "Every effort",
    h2b: "earns something.",
    balance: 140,
    balanceLabel: "coins this week · example",
    /** decision #85: +20 for finishing a mock is decided; every other rule is an example */
    earn: [
      { label: "Finish a mock", value: "+20", example: false },
      { label: "Fix a mistake from your Vault", value: "+5", example: true },
      { label: "7-day streak", value: "+50", example: true },
    ],
    storeH: "Store opens soon",
    store: [
      { key: "shirt", label: "T-shirt", price: "1,500" },
      { key: "notebook", label: "Notebook", price: "600" },
      { key: "pack", label: "Mock pack", price: "900" },
    ],
    priceNote: "Example prices",
    cohortLine: "In our pilot, 127 of 161 students earned coins.",
    noCash: "Coins have no cash value.",
    cta: "Next: can you trust it?",
  },
  s8: {
    tag: "Built right",
    h2a: "AI helps.",
    h2b: "Humans decide.",
    aiH: "Responsible AI",
    aiP: "AI drafts lessons and questions. Nothing reaches a student until a person checks it.",
    pipe: ["AI draft", "Checks", "Human review", "Published"],
    bharatH: "Made for Bharat",
    bharatLang: (hindiLive: boolean) => (hindiLive ? "English and हिंदी learning." : "English today, हिंदी on the way."),
    bharatStory: "Started as a study library in Kanpur in August 2024.",
    featuredH: "Featured",
    cta: "Next: the goal",
  },
  s9: {
    tag: "The goal",
    h2a: "One platform.",
    h2b: "Every dream job.",
    big: "50+",
    goal: "Designed to scale to 50+ government exams.",
    cglLive: (live: boolean) => (live ? "SSC CGL is live today." : "SSC CGL opens soon."),
    /** owner 5 Dec 2026: the day planner is not built yet — always shown with the "Coming next" label */
    nextTag: "Coming next",
    next: "Courage Library plans your day — what to study, what you finished, what moves to tomorrow.",
    cta: "Your turn",
  },
  s10: {
    tag: "Your turn",
    /** the challenge heading, button and length show ONLY with EXPO_CHALLENGE_MOCK_ID set (owner 5 Dec 2026: dropped
     * for the expo; the code path stays for later). Without it scene 10 opens with h2aOpen / h2bOpen / open. */
    h2a: "Take today's",
    h2b: "SSC CGL challenge.",
    h2aOpen: "Now it's",
    h2bOpen: "your turn.",
    open: "Open couragelibrary.in on your phone and start learning.",
    /** from the challenge mock's own row — never a fixed length */
    length: (m: { questions: number; minutes: number; free: boolean } | null) =>
      m ? `${m.free ? "Free, " : ""}${m.questions} questions, ${m.minutes} min. Your result shows what to learn next.` : "Your result shows what to learn next.",
    start: "Start the challenge",
    qrAlt: "QR code: open this story on your phone",
    qrText: "Scan to try it on your phone",
    qrUrl: "couragelibrary.in/expo",
    feedbackH: "Tell us what you think",
    fallbackLink: "Give feedback",
    presenters: "Tell our presenters at the stand what you think.",
    share: "Share with a friend on WhatsApp",
    shareText: "I saw Courage Library at AI NEXUS 2026. Every mock becomes a lesson. Try it:",
    again: "Watch the story again",
  },
} as const;

export const EXPO_SCENES = 10;
