/**
 * F2 topic practice (decision #79) — every user-facing string. English UI only (R9, #82). Feedback is about the task
 * and the next step, never about the person (R3). No numbers here: counts come from the database or the set itself.
 */
/**
 * UI-3 (approved mockup tab "Practice · choose", owner D7): the chooser page's own strings — suggested by open mistakes
 * only (no accuracy, no rail yet). A separate export, not a PRACTICE_COPY key: the session player and the report button
 * (client) import PRACTICE_COPY whole, so a key here would ship with every answer screen (ROUTE-JS-BUDGET).
 */
export const PRACTICE_CHOOSER_COPY = {
  lead: (exam: string) => `${exam} · pick a topic or let us choose`,
  suggested: "Suggested for you",
  openMistakes: (n: number) => (n === 1 ? "1 open mistake" : `${n} open mistakes`),
  howMany: "How many questions",
  browse: "Or browse by subject",
  subjectMeta: (topics: number, questions: string) => `${topics} topic${topics === 1 ? "" : "s"} · ${questions} questions`,
  start: (n: number, topic: string) => `Start ${n} questions · ${topic}`,
};

/*
 * UI-3 (ROUTE-JS-BUDGET): the parts a client screen needs are separate exports — the report button (on every answer
 * screen, the exam console included) imports only PRACTICE_REPORT_COPY, the practice player only its own parts — so the
 * page-only strings below never ship as JS. PRACTICE_COPY (server pages, the API, tests) keeps its whole shape.
 */
export const PRACTICE_RUNNER_COPY = {
  progress: (n: number, total: number) => `Question ${n} of ${total}`,
  /** REVIEW-STUDENT-FIXPACK F18: the running score beside the question number */
  scoreSoFar: (n: number) => `${n} correct`,
  check: "Check answer",
  checking: "Checking…",
  next: "Next question",
  finish: "See results",
  correct: "Correct",
  incorrect: "Not correct",
  unanswered: "Choose an option first.",
  noExplanation: "No explanation is published for this question yet.",
  language: "Question language",
  english: "English",
  hindi: "Hindi",
  errors: {
    RATE_LIMITED: "That was a lot of answers in a short time. Please wait a minute, then continue.",
    NOT_FOUND: "This question is no longer available. Skip to the next one.",
    NOT_SIGNED_IN: "Your session ended. Please sign in again.",
    // PAY-1 B2b (D2 + E1 = b)
    IN_OPEN_ATTEMPT: "This question is in a mock test you have not finished. Finish the test to see the answer.",
    RESERVED_FOR_MOCK: "This question belongs to a Pro mock test. Skip to the next one.",
    FAILED: "Could not check this answer right now. Please try again.",
  } as Record<string, string>,
} as const;

export const PRACTICE_END_COPY = {
  allTopics: "Choose another topic",
  empty: "There are not enough published questions for this choice yet.",
} as const;

/** UI-3 (approved mockup, owner D1–D10, 1 Jan 2027): the shared answer player's words in practice */
export const PRACTICE_PLAYER_COPY = {
  skip: "Skip",
  savedToVault: "saved to your Mistake Vault",
  valueLabel: (total: number) => `of ${total} right`,
  meta: (title: string) => `Practice · ${title}`,
  vaultCount: (n: number) => (n === 1 ? "1 question saved to your Mistake Vault." : `${n} questions saved to your Mistake Vault.`),
  mistakes: "Your mistakes",
  picked: (mine: string, key: string) => `Picked ${mine} · correct ${key}`,
  skipped: (key: string) => `Skipped · correct ${key}`,
  notAnswered: "Not answered",
  review: "Review",
  more: (n: number) => `${n} more`,
  done: "Done",
} as const;

export const PRACTICE_REPORT_COPY = {
  open: "Report this question",
  title: "Report this question",
  reasonLabel: "What is wrong?",
  reasons: {
    WRONG_ANSWER_KEY: "The answer key is wrong",
    TYPO_OR_UNCLEAR: "Typo or unclear wording",
    TRANSLATION_ERROR: "Translation error",
    OTHER: "Something else",
  },
  noteLabel: "Details (optional)",
  noteHint: (max: number) => `Up to ${max} characters.`,
  submit: "Send report",
  sending: "Sending…",
  cancel: "Cancel",
  results: {
    REPORTED: "Thank you. We will review this question.",
    ALREADY_REPORTED: "You have already reported this question. We will review it.",
    RATE_LIMITED: "You have sent many reports today. Please try again tomorrow.",
    NOTE_TOO_LONG: "Please shorten the details.",
    NOT_SIGNED_IN: "Please sign in to report a question.",
    INVALID_INPUT: "Please choose what is wrong.",
    NOT_FOUND: "This question could not be found.",
    FAILED: "Could not send the report right now. Please try again.",
  } as Record<string, string>,
} as const;

export const PRACTICE_COPY = {
  meta: { title: "Practice", description: "Practice one topic at a time with instant answers and explanations." },
  title: "Practice",
  lead: "Pick a topic and answer a short set of questions. You see the answer and the explanation after each one.",
  signIn: "Sign in to practice",
  signInLead: "Your answers are saved so you can see what to revisit.",
  examLabel: "Exam",
  yourExams: "Your exams",
  otherExams: "Other exams",
  noExams: "No exam has practice questions yet.",
  sectionsTitle: "Choose a topic",
  questionCount: (n: string) => `${n} question${n === "1" ? "" : "s"}`,
  noTopics: "No practice questions are published for this section yet.",
  setSize: "Questions per set",
  diagnostic: {
    cta: "Take a 10-question diagnostic",
    lead: "A mixed set across the exam's sections, to see where to start.",
    title: (exam: string) => `${exam} diagnostic`,
  },
  drills: {
    title: "Mistake drills",
    text: "Practice the questions you got wrong until you get them right.",
    cta: "Open Mistake drills",
  },
  runner: PRACTICE_RUNNER_COPY,
  end: PRACTICE_END_COPY,
  player: PRACTICE_PLAYER_COPY,
  report: PRACTICE_REPORT_COPY,
} as const;
