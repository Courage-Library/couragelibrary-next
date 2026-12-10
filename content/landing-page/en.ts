import { LANDING_FACTS } from "./facts";
import type { LandingCopy } from "./types";

/**
 * LANDING-1 English copy — LANDING_V1_SPEC.md §5 with the owner's amendments of 2026-11-21 (hero sub, search
 * placeholder, "Choose your exam" lead, step 1, Free list items 1 / 3 / 5, pain answers 1 / 2, step 4, FAQ 1 / 2).
 * "Learn" (nav) and "Lessons" (footer) are left out until a Learn index exists (owner L4).
 */
export const LANDING_EN: LandingCopy = {
  lang: "en",
  meta: {
    // OG-IMAGE-1 (owner, 2026-12-10): keep "free", drop "mock tests" (title, meta description and the /hi share text)
    title: "Courage Library — Free government exam preparation",
    // no Hindi claim here (owner round 3: Hindi claims only behind published Hindi content; metadata is static)
    description: "Free government exam preparation: lessons, practice and a Mistake Vault that turns every wrong answer into revision.",
  },
  skip: "Skip to content",
  nav: { exams: "Exams", currentAffairs: "Current Affairs", mockTests: "Mock Tests", label: "Main" },
  langSwitch: { label: "Language", en: "EN", hi: "हिंदी" },
  signIn: "Sign in",
  startFree: "Start free",
  dashboard: "Go to dashboard",
  menu: { open: "Menu" },
  hero: {
    badge: "Free for every aspirant · Hindi & English",
    h1Strong: "Find your weak topics.",
    h1Mid: " Fix them. ",
    h1Grey: "Score better next attempt.",
    sub: "Free lessons, practice and mock tests for government exams, in Hindi and English. After every attempt you see which topics cost you marks, and what to do next.",
    explore: "Explore exams",
    tryCta: "Try a question",
    example: {
      label: "Example",
      title: "Result",
      sub: "Sample mock",
      score: "82.5",
      outOf: "/ 200",
      delta: "+11 vs last mock",
      weakTitle: "Your weak topics",
      weak: [
        { name: "Number System", detail: "2 / 8 correct", pct: 25 },
        { name: "Average", detail: "1 / 4 correct", pct: 25 },
        { name: "Syllogism", detail: "2 / 5 correct", pct: 40 },
      ],
      q: "Q 52 · Number System",
      wrongOpt: "B · 26",
      rightOpt: "C · 28",
      yourAnswer: "Your answer",
      correct: "Correct",
      learn: "Learn: Number System",
      roleKicker: "Your goal",
      roleTitle: "The post you are preparing for",
      floatTitle: "Mistakes saved",
      floatText: "Revise them in Mistake Vault",
    },
  },
  numbers: { label: "Courage Library in numbers", questions: "practice questions", fullMocks: "full mocks", free: "₹0", freeLabel: "to start" },
  tryQ: {
    tag: "No sign-up needed",
    h2: "Try one question.",
    h2b: "See how we teach.",
    text: "Answer a real SSC CGL question. You see the right answer, a clear explanation and the topic it belongs to at once — the same thing you get after every mock.",
    exam: "SSC CGL",
    subjects: { "quantitative-aptitude": "Quant", reasoning: "Reasoning", "general-intelligence-reasoning": "Reasoning", english: "English", "english-language": "English", "general-awareness": "GA", "general-studies": "GA" },
    optionsLabel: "Choose an answer",
    correct: "Correct",
    yourAnswer: "Your answer",
    right: "Right answer.",
    wrong: "Not quite.",
    explanation: "Explanation",
    learn: "Learn",
    next: "Next question",
  },
  liveExams: {
    one: "{LIVE_EXAMS} is live now. More exams are coming next, added step by step from each official syllabus.",
    many: "{LIVE_EXAMS} are live now. More exams are coming next, added step by step from each official syllabus.",
    none: "Exams are being added step by step, starting with SSC.",
    and: "and",
  },
  hindiPending: {
    badge: "Free for every aspirant",
    sub: "Free lessons, practice and mock tests for government exams. After every attempt you see which topics cost you marks, and what to do next.",
    faq: { q: "Is it available in Hindi?", a: "This website is available in Hindi today; use the हिंदी button at the top. Hindi lessons and questions are being added." },
    promise: { title: "Hindi on the way", text: "The site is in Hindi today. Hindi lessons and questions are being added." },
  },
  // OG-IMAGE-1 (owner, 2026-12-10): "mock tests" in the hero only while the public mock count is > 0
  noMocks: {
    sub: "Free lessons, practice and a Mistake Vault for government exams, in Hindi and English. After every attempt you see which topics cost you marks, and what to do next.",
    hindiPendingSub: "Free lessons, practice and a Mistake Vault for government exams. After every attempt you see which topics cost you marks, and what to do next.",
  },
  currentAffairsPending: {
    planItem: "Daily current affairs",
    faq: { q: "Is it really free?", a: "Yes. Lessons, daily practice, free daily mocks and your result with weak topics are free. Pro is optional." },
  },
  mocksPending: { planItem: "Free mock tests in the exam pattern" },
  exams: {
    h2: "Choose",
    h2b: "your exam",
    lead: "Start with the exam you are preparing for. More exams are being added from each official syllabus.",
    allName: "All exams",
    allText: "See the full list →",
    comingSoon: "Coming soon",
    liveSuffix: "live",
    moreComing: "more coming",
    live: "Live",
    lessons: "lessons",
    fullMocks: "full mocks",
    start: "Start {EXAM} free",
    comingNext: "Coming next",
    tagsLabel: "Syllabus, lessons and exam guides",
    tags: { syllabus: "Syllabus", pattern: "Exam pattern", cutoffs: "Previous cut-offs" },
  },
  pain: {
    h2: "Scoring low",
    h2b: "and don't know why?",
    lead: "Most aspirants work hard. What's missing is knowing exactly what to fix.",
    items: [
      {
        quote: "“I keep making the same mistakes.”",
        answer: "Every wrong answer is saved for revision, with an explanation and a link to that topic's lesson wherever one is available.",
        snippet: { title: "Mistake Vault", text: "Saved with the explanation and the topic" },
      },
      {
        quote: "“I don't know which topic is weak.”",
        answer: "Each mock shows your score section by section and names the topics where you keep losing marks.",
        snippet: { title: "Weak topics", text: "Average" },
      },
      {
        quote: "“I study a lot, but my marks don't rise.”",
        answer: "After every attempt you get a short list of what to learn and practice next. Nothing extra.",
        snippet: { title: "Your next steps", text: "Learn the topic · Practice it · Revise mistakes" },
      },
    ],
  },
  how: {
    h2: "How you prepare",
    h2b: "with Courage Library",
    lead: "Six steps you repeat until every topic is strong.",
    again: "Back to step 1",
    steps: [
      { title: "Learn", text: "Clear lessons, topic by topic" },
      { title: "Practice", text: "Topic questions with full solutions" },
      { title: "Mock", text: "Full tests in the real exam pattern" },
      { title: "Weak topics", text: "See where your marks were lost" },
      { title: "Fix", text: "Revisit the lesson, practice again" },
      { title: "Improve", text: "Track your score, attempt by attempt" },
    ],
  },
  plans: {
    h2: "Start free.",
    h2b: "Stay free.",
    lead: "Everything you need to begin is free. Pro is optional, for when you want more.",
    free: {
      title: "Free.",
      titleB: "Really.",
      tag: "For everyone",
      sub: "No card needed. Sign up and start.",
      list: ["Topic-wise lessons for every live exam", "Daily practice questions with solutions", "Daily current affairs", "Free mock tests in the exam pattern", "Section-wise result with your weak topics"],
    },
    pro: {
      title: "Pro",
      tag: "Optional",
      soonTag: "Pro · opens soon",
      sub: "Full mock series, advanced analysis and mistake drills.",
      list: ["Full mock test series", "Advanced analysis of every attempt", "Mistake drills and revision"],
      note: "Free features stay free.",
    },
  },
  library: {
    eyebrow: "A real library behind it",
    h2: "Built inside a real study library",
    h2b: "in Kanpur.",
    text: `Since ${LANDING_FACTS.founded.en}, Courage Library has given aspirants a quiet place to prepare. This platform takes the same focus online, for students who study on their own.`,
    photosLabel: "Photos of the library",
  },
  promises: {
    h2: "Our promises to you",
    lead: "What we will never do, and what we will always do.",
    items: [
      { title: "No fake toppers", text: "We never show invented selection numbers or fake results. Ever." },
      { title: "Checked answers", text: "Every question has a “Report a problem” button, and we fix what you report." },
      { title: "Clear refund policy", text: "Simple rules, written in plain words, before you pay anything." },
      { title: "Hindi and English", text: "Learn in the language you think in. Switch any time." },
    ],
  },
  faq: {
    h2: "Questions aspirants ask",
    items: [
      // the answer is built from the live exams at render (liveExams above); this text is never shown
      { q: "Which exams are covered?", a: "{LIVE_EXAMS_ANSWER}" },
      { q: "Is it really free?", a: "Yes. Lessons, daily practice, current affairs, free daily mocks and your result with weak topics are free. Pro is optional." },
      { q: "Can I study in Hindi?", a: "Yes. Switch between Hindi and English at any time with the button at the top." },
      { q: "Do I need an app?", a: "No. It works in the browser on any phone or computer." },
      { q: "What if I pay for Pro and change my mind?", a: "Our refund policy explains exactly when and how you get your money back, in simple words." },
      { q: "Who runs Courage Library?", a: `Courage Library is an MSME-registered study library in Kanpur, running since ${LANDING_FACTS.founded.en}.` },
    ],
  },
  final: { h2: "Your next attempt", h2b: " starts today.", text: "Take a free mock and see exactly what to fix." },

};
