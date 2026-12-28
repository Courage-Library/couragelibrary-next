"use client";

import React from "react";
import { AdminQuestionManager } from "@/components/admin/admin-question-manager";
import { AddQuestionsShell } from "@/components/admin/questions/question-ui";
import { TypeQuestionForm } from "@/components/admin/questions/type-question-form";
import { GenerateQuestions } from "@/components/admin/questions/generate-questions";
import { ReviewQueue } from "@/components/admin/questions/review-queue";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";
import { classifyRow, toCsv, type RecentImport } from "@/lib/admin/bulk-check";
import { checksAt } from "@/lib/admin/import-rows";
import type { BulkImportQuestionRecord } from "@/app/(site)/admin/actions";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import type { AdminCategoryItem, AdminQuestionHierarchyItem, AdminQuestionSummaryKPIs, AdminQuestionTaxonomy, AdminSectionItem } from "@/services/admin.service";
import type { QuestionGateId, QuestionGateReport, QuestionImportResult, QuestionItemGateReport, QuestionPassageSetDetail, QuestionReviewQueueItem, QuestionVersionDetail } from "@/types/question-factory";

/** ADMIN-UX-11 screenshot fixture data — every id, title and question below is invented (no people, no real rows). */
export type FixtureScreen = "bank" | "panel" | "type" | "generate" | "bulk1" | "bulk2" | "bulk3" | "bulk4" | "bulk5" | "bulk6" | "bulk7" | "bulk8" | "bulk9" | "bulk10" | "bulk11" | "bulk12" | "bulk13" | "bulk14" | "bulk15" | "review" | "review-panel" | "review-set" | "review-set-panel" | "review-slow" | "review-skeleton" | "review-staff" | "review-staff-panel";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const EXAMS = [
  { id: id(1), title: "SSC CGL", slug: "ssc-cgl", category: "SSC", requireSubtopic: true, isActive: true, categoryId: id(91), categoryName: "SSC", categoryOrder: 1, isInternal: false },
  { id: id(2), title: "SSC GD Constable", slug: "ssc-gd", category: "SSC", requireSubtopic: false, isActive: true, categoryId: id(91), categoryName: "SSC", categoryOrder: 1, isInternal: false },
  { id: id(3), title: "IBPS PO", slug: "ibps-po", category: "BANK", requireSubtopic: false, isActive: false, categoryId: id(92), categoryName: "Banking", categoryOrder: 2, isInternal: false },
];
const PICKER: PickerExam[] = EXAMS.map((e) => ({ id: e.id, title: e.title, isActive: e.isActive, categoryId: e.categoryId, categoryName: e.categoryName, categoryOrder: e.categoryOrder, slug: e.slug }));
const SUBJECTS = [
  { id: id(11), name: "Quantitative Aptitude", slug: "quant" },
  { id: id(12), name: "Reasoning", slug: "reasoning" },
];
const TOPICS = [
  { id: id(21), subjectId: id(11), name: "Percentage", slug: "percentage" },
  { id: id(22), subjectId: id(11), name: "Profit and Loss", slug: "profit-loss" },
  { id: id(23), subjectId: id(12), name: "Number Series", slug: "number-series" },
];
const SUBTOPICS = [
  { id: id(31), topicId: id(21), name: "Successive percentage change" },
  { id: id(32), topicId: id(21), name: "Percentage of a number" },
  { id: id(33), topicId: id(22), name: "Discount" },
  { id: id(34), topicId: id(23), name: "Missing term" },
];
const TAXONOMY: AdminQuestionTaxonomy = {
  exams: EXAMS,
  patterns: [{ id: id(41), examId: id(1), name: "Tier 1", tierName: "Tier 1" }],
  subjects: SUBJECTS,
  topics: TOPICS,
  mockTests: [{ id: id(51), title: "CGL Full Mock 3", slug: "cgl-mock-3" }],
  subtopics: SUBTOPICS,
};
const FTAX: FactoryTaxonomy = {
  subjects: SUBJECTS.map((s) => ({ id: s.id, name: s.name })),
  topics: TOPICS.map((t) => ({ id: t.id, name: t.name, subjectId: t.subjectId })),
  subtopics: SUBTOPICS.map((s) => ({ id: s.id, name: s.name, topicId: s.topicId })),
  exams: EXAMS.map((e) => ({ id: e.id, title: e.title, slug: e.slug })),
};

const STEMS: Array<[string, string[], string, string]> = [
  ["A shopkeeper raises a price by 20% and then gives a discount of 20%. What is the net change in the price?", ["4% increase", "No change", "4% decrease", "2% decrease"], "C", "Successive change: 20 − 20 − (20 × 20)/100 = −4, so the price falls by 4%."],
  ["What is 35% of 240?", ["74", "84", "94", "64"], "B", "35% of 240 = 0.35 × 240 = 84. Ten percent is 24, so 30% is 72 and 5% is 12."],
  ["Find the next term: 3, 7, 15, 31, 63, ?", ["125", "126", "127", "128"], "C", "Each term is double the previous plus 1: 63 × 2 + 1 = 127."],
  ["An article marked at ₹800 is sold at a discount of 15%. What is the selling price?", ["₹680", "₹700", "₹720", "₹660"], "A", "15% of 800 is 120, so the selling price is 800 − 120 = ₹680."],
  ["If the price of sugar rises by 25%, by what percent must a family cut its use to keep spending the same?", ["25%", "20%", "15%", "30%"], "B", "Cut = 25 / (100 + 25) × 100 = 20%, so use falls by one fifth."],
  ["Which number is wrong in the series 2, 6, 12, 20, 31, 42?", ["12", "20", "31", "42"], "C", "Differences should be 4, 6, 8, 10, 12: the fifth term should be 30, not 31."],
];
const STATUS: Array<[AdminQuestionHierarchyItem["status"], string, string | null, string | null]> = [
  ["published", "PUBLISHED", "CSV_IMPORT", id(31)],
  ["published", "PUBLISHED", "MANUAL", id(32)],
  ["draft", "IN_REVIEW", "AI_EXTERNAL", null],
  ["draft", "DRAFT", "MANUAL", null],
  ["published", "PUBLISHED", "LEGACY_UNKNOWN", null],
  ["draft", "REJECTED", "AI_EXTERNAL", id(34)],
];
const TOPIC_OF = [id(21), id(21), id(23), id(22), id(21), id(23)];
const QUESTIONS: AdminQuestionHierarchyItem[] = STEMS.map(([stem, opts, key, expl], i) => {
  const t = TOPICS.find((x) => x.id === TOPIC_OF[i])!;
  const s = SUBJECTS.find((x) => x.id === t.subjectId)!;
  const [status, stage, origin, subtopicId] = STATUS[i];
  return {
    id: id(100 + i),
    versionId: id(200 + i),
    statement: stem,
    difficulty: (["easy", "medium", "hard"] as const)[i % 3],
    language: "English",
    optionsType: "text",
    imageUrl: null,
    status,
    createdAt: `2026-12-0${(i % 9) + 1}T09:00:00Z`,
    updatedAt: `2026-12-1${i % 4}T10:30:00Z`,
    stage,
    origin,
    batchId: origin === "CSV_IMPORT" ? id(301) : null,
    subtopicId,
    subtopicName: SUBTOPICS.find((x) => x.id === subtopicId)?.name ?? null,
    categoryId: id(1),
    categoryName: "SSC CGL",
    categorySlug: "ssc-cgl",
    patternId: id(41),
    patternName: "Tier 1",
    sectionId: s.id,
    sectionName: s.name,
    topicId: t.id,
    topicName: t.name,
    isPyq: i === 1,
    pyqYear: i === 1 ? 2023 : null,
    pyqSource: i === 1 ? "SSC CGL" : null,
    pyqExamDate: i === 1 ? "2023-07-14" : null,
    pyqShift: i === 1 ? 2 : null,
    pyqTag: i === 1 ? "PYQ · SSC CGL 2023 · 14 Jul · Shift 2" : null,
    timeSensitive: i === 3,
    options: opts.map((text, k) => ({ id: id(400 + i * 10 + k), key: "ABCD"[k], text, imageUrl: null, orderIndex: k })),
    correctOptionKey: key,
    explanationMd: expl,
    mockTestAssociations: i === 0 ? [{ mockTestId: id(51), mockTestTitle: "CGL Full Mock 3", sectionName: "", questionOrder: 12 }] : [],
  };
});
const KPIS: AdminQuestionSummaryKPIs = { totalQuestions: 6, activeQuestions: 3, pyqQuestions: 1, imageQuestions: 0, unassignedQuestions: 0, totalExams: 3, totalPatterns: 1, totalSections: 2, totalTopics: 3 };

// ------------------------------------------------------------------ review
/** ADMIN-POLISH: one more invented question for the second approved row (the Bank keeps its six) */
const REVIEW_STEMS: Array<[string, string[], string, string]> = [
  ...STEMS,
  ["A train 150 m long passes a pole in 15 seconds. What is its speed in km/h?", ["32", "36", "40", "45"], "B", "Speed = 150 ÷ 15 = 10 m/s, and 10 × 18/5 = 36 km/h."],
];
const REVIEW: QuestionReviewQueueItem[] = [
  ["IN_REVIEW", "AI_EXTERNAL", 0],
  ["IN_REVIEW", "MANUAL", 1],
  ["IN_REVIEW", "CSV_IMPORT", 2],
  ["IN_REVIEW", "AI_EXTERNAL", 3],
  ["DRAFT", "MANUAL", 4],
  ["APPROVED", "CSV_IMPORT", 5],
  // ADMIN-POLISH: a second approved question (Publish 2 approved + 1 not approved → 2 published, 1 skipped)
  ["APPROVED", "MANUAL", 6],
].map(([life, origin, i]) => ({
  versionId: id(600 + (i as number)),
  questionId: id(700 + (i as number)),
  versionNumber: 1,
  stemPreview: REVIEW_STEMS[i as number][0],
  difficulty: (["easy", "medium", "hard"] as const)[(i as number) % 3],
  language: "en",
  lifecycleStatus: life as QuestionReviewQueueItem["lifecycleStatus"],
  origin: origin as QuestionReviewQueueItem["origin"],
  topicId: TOPIC_OF[(i as number) % TOPIC_OF.length],
  topicName: TOPICS.find((t) => t.id === TOPIC_OF[(i as number) % TOPIC_OF.length])!.name,
  // ADMIN-POLISH: the Topic picker groups by subject (the real page adds it from the taxonomy tree)
  subjectName: SUBJECTS.find((x) => x.id === TOPICS.find((t) => t.id === TOPIC_OF[(i as number) % TOPIC_OF.length])!.subjectId)?.name ?? null,
  importBatchId: null,
  createdAt: `2026-12-1${i}T08:15:00Z`,
}));
/** ADMIN-POLISH: every read is logged on window.__reviewReads (id + whether it carried the review session) for the E2E */
declare global {
  interface Window {
    __reviewReads?: Array<{ id: string; session: boolean }>;
  }
}
const logRead = (versionId: string, reviewSessionId?: string) => {
  if (typeof window === "undefined") return;
  (window.__reviewReads ??= []).push({ id: versionId, session: !!reviewSessionId });
};
const fixtureItem = async (versionId: string, reviewSessionId?: string) => {
  logRead(versionId, reviewSessionId);
  const r = REVIEW.find((x) => x.versionId === versionId) ?? REVIEW[0];
  const i = REVIEW.indexOf(r);
  const [stem, opts, key, expl] = REVIEW_STEMS[i];
  return {
    success: true,
    data: {
      detail: {
        ...r,
        stem,
        // ADMIN-POLISH-2: the 4th question carries a figure and an option-B image (the drawer must show both)
        imageUrl: i === 3 ? pic("d") : null,
        options: opts.map((text, k) => ({ key: "ABCD"[k], text, imageUrl: i === 3 && k === 1 ? pic("e") : null })),
        correctKey: key,
        explanationMd: expl,
        authoringMetadata: { clientRef: `q${i + 1}`, sourceType: "ORIGINAL" },
        contractVersion: null,
        contextHash: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewNotes: null,
        gateReport: null,
        publishedAt: null,
        isCurrent: true,
        pastPaperTag: r.origin === "CSV_IMPORT" ? "PYQ · SSC CGL 2026 · 22 Oct · Shift 2" : null,
        explanationIsAi: r.origin === "CSV_IMPORT" && r.lifecycleStatus === "IN_REVIEW",
        rightPct: r.origin === "CSV_IMPORT" ? 22.3 : null,
        timeSensitive: false,
      },
      otherLanguageStem: null,
      checks: [
        { id: "answer_key", label: "Answer key set", ok: true, blocking: true, reason: "" },
        { id: "explanation", label: "Explanation written", ok: true, blocking: true, reason: "" },
        { id: "topic_mapped", label: "Topic mapped", ok: true, blocking: true, reason: "" },
        { id: "hindi_linked", label: "Hindi version linked", ok: false, blocking: false, reason: "No Hindi version yet (not required for this exam)." },
        { id: "no_duplicate", label: "Not a duplicate", ok: true, blocking: true, reason: "" },
        { id: "difficulty_set", label: "Difficulty set", ok: true, blocking: true, reason: "" },
      ],
    },
  };
};

/** ADMIN-POLISH: the session read answers after 1.5 s (J / K skeleton); the read-ahead stays quick */
const slowItem = async (versionId: string, reviewSessionId?: string) => {
  if (reviewSessionId) await new Promise((r) => setTimeout(r, 1500));
  return fixtureItem(versionId, reviewSessionId);
};
/** ADMIN-POLISH: a read that never answers (the skeleton as it stays) */
const pendingItem = (versionId: string, reviewSessionId?: string) => {
  logRead(versionId, reviewSessionId);
  return new Promise<never>(() => undefined);
};

// ------------------------------------------------------------------ generate (a finished check, as the server returns it)
const GATES: QuestionGateId[] = ["GATE_1_SCHEMA", "GATE_2_SECURITY", "GATE_3_TAXONOMY", "GATE_4_PROVENANCE", "GATE_5_ANTI_DUPLICATE"];
const gate = (g: QuestionGateId, passed = true, errors: string[] = []): QuestionGateReport => ({ gateId: g, gateName: g, passed, errors, warnings: [] });
const gates = (fail?: QuestionGateId, err?: string) => Object.fromEntries(GATES.map((g) => [g, gate(g, g !== fail, g === fail && err ? [err] : [])])) as Record<QuestionGateId, QuestionGateReport>;
const genItem = (i: number, fail?: QuestionGateId, err?: string): QuestionItemGateReport => ({
  index: i,
  clientRef: `q${i + 1}`,
  passed: !fail,
  gates: gates(fail, err),
  errors: err ? [err] : [],
  warnings: [],
  nearDuplicates: fail === "GATE_5_ANTI_DUPLICATE" ? [{ scope: "EXISTING", similarity: 0.94, stemPreview: STEMS[1][0] }] : [],
  normalizedItem: {
    clientRef: `q${i + 1}`,
    stem: STEMS[i][0],
    language: "en",
    difficulty: (["easy", "medium", "hard"] as const)[i % 3],
    options: STEMS[i][1].map((text, k) => ({ key: "ABCD"[k] as "A", text })),
    correctKey: STEMS[i][2] as "A",
    explanationMd: STEMS[i][3],
    sourceType: "ORIGINAL",
  },
});
const GEN_RESULT: QuestionImportResult = {
  mode: "dry-run",
  status: "DRY_RUN",
  report: {
    passed: true,
    batchGates: gates(),
    items: [genItem(0), genItem(1, "GATE_5_ANTI_DUPLICATE", "Too close to a question already in the bank."), genItem(4), genItem(3, "GATE_1_SCHEMA", "explanationMd must be at least 40 characters.")],
    acceptedCount: 2,
    rejectedCount: 2,
    errors: [],
    warnings: [],
    contextHash: null,
    origin: "AI_EXTERNAL",
  },
};

// ------------------------------------------------------------------ bulk import
const CATS: AdminCategoryItem[] = EXAMS.map((e) => ({ id: e.id, title: e.title, slug: e.slug, category: e.category, description: null, isActive: e.isActive, patternsCount: 1, schedulesCount: 0, mockTestsCount: 1, questionsCount: 6, createdAt: "2026-11-01T00:00:00Z" }));
const SECS: AdminSectionItem[] = SUBJECTS.map((s, i) => ({
  id: id(800 + i), name: s.name, slug: s.slug, categoryId: id(1), categoryName: "SSC CGL", categorySlug: "ssc-cgl", patternId: id(41), patternName: "Tier 1", subjectName: s.name, subjectId: s.id,
  questionCount: 25, questionsInBank: 6, questionsPublished: 3, topicsCount: 2, marksPerQuestion: 2, totalMarks: 50, negativeMark: 0.5, isActive: true, choiceGroup: null,
} as AdminSectionItem));

// BULK-IMPORTER-2: a pasted CSV (6 invented rows), the server check's answers (the REAL classifier reading made-up
// server messages), the section's topics / subtopics, and recent imports
const BULK_ROWS: Array<[string, Record<string, string>, string, string, string, string]> = [
  ["What is 25% of 480?", { A: "100", B: "120", C: "140", D: "160" }, "B", "easy", "Percentage", "25% of 480 = 480 ÷ 4 = 120."],
  ["A shopkeeper buys an article for ₹400 and sells it for ₹460. What is his profit percentage?", { A: "12%", B: "14%", C: "15%", D: "16%" }, "C", "easy", "Profit and Loss", "Profit 60 on 400 = 15%."],
  ["What is 35% of 240?", { A: "74", B: "84", C: "94", D: "64" }, "B", "easy", "Percentage", "0.35 × 240 = 84."],
  ["A price rises by 20% and then falls by 20%. What is the net change?", { A: "4% increase", B: "No change", C: "4% decrease", D: "2% decrease" }, "C", "medium", "Percentage", "20 − 20 − 4 = −4: a 4% fall."],
  ["A can finish a work in 12 days and B in 18 days. In how many days can they finish it together?", { A: "6.2", B: "7.2", C: "8", D: "9" }, "B", "medium", "Time and Work", ""],
  ["An article marked at ₹800 is sold at a discount of 15%. What is the selling price?", { A: "₹680", B: "₹700", C: "₹720", D: "₹660" }, "A", "easy", "Profit and Loss", "15% of 800 is 120, so ₹680."],
];
const BULK_CSV = toCsv(
  ["question_text", "options", "options_type", "correct_answer", "difficulty", "topic", "explanation", "category_id", "pattern_section_id", "section_name", "question_image", "pyq_year", "pyq_source", "is_active", "language", "exam_date", "shift", "right_pct", "time_sensitive"],
  BULK_ROWS.map(([q, o, a, d, t, e], i) => ({ ...(i < 4 ? { exam_date: "22 Oct 2026", shift: "2", right_pct: ["65.79", "41.2", "71", "22.3"][i], time_sensitive: i === 1 ? "yes" : "" } : {}), question_text: q, options: JSON.stringify(o), options_type: "text", correct_answer: a, difficulty: d, topic: t, explanation: e, category_id: id(1), pattern_section_id: id(800), section_name: "Quantitative Aptitude", question_image: "", pyq_year: i < 4 ? "2026" : "", pyq_source: i < 4 ? "SSC CGL" : "", is_active: "true", language: "english" })),
);
const BULK_CHECKS = [
  classifyRow(""),
  classifyRow(""),
  classifyRow("[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question version 0000c0de on this topic — already in exam: SSC CGL."),
  classifyRow("", "[GATE_5_ANTI_DUPLICATE] Possible near-duplicate (0.74) of existing version 0000beef — reviewer must check."),
  classifyRow("Topic 'Time and Work' not found — create it via curriculum/onboarding first."),
  classifyRow(""),
];
const BULK_VOCAB = {
  [id(11)]: {
    topics: [
      { id: id(21), name: "Percentage", slug: "percentage" },
      { id: id(22), name: "Profit and Loss", slug: "profit-loss" },
      { id: id(24), name: "Time & Work", slug: "time-work" },
      { id: id(25), name: "Time, Speed & Distance", slug: "time-speed-distance" },
    ],
    subtopics: [
      { id: id(31), topicId: id(21), name: "Successive percentage change", nameHi: null, aliases: ["successive change"], outline: ["rises then falls", "net change"] },
      { id: id(32), topicId: id(21), name: "Percentage of a number", nameHi: null, aliases: ["percent of a number"], outline: ["% of"] },
      { id: id(33), topicId: id(22), name: "Discount", nameHi: null, aliases: ["marked price"], outline: ["discount", "selling price"] },
      { id: id(35), topicId: id(22), name: "Profit percentage", nameHi: null, aliases: ["profit percent"], outline: ["profit", "cost price"] },
    ],
  },
};
// IMAGE-SLOTS (bulk5 = step 2, bulk6 = step 3): the approved mockup's 8 invented rows — 6 good markers (one slot still
// empty), one marker written wrongly, one used twice, picture options in a text row. The picture links are made-up file
// names on our own address; "uploading" only makes another name (nothing is sent).
const pic = (c: string) => `/media/questions/${c.repeat(64)}.webp`;
const ABCD = (f: (k: string) => string) => Object.fromEntries(["A", "B", "C", "D"].map((k) => [k, f(k)]));
const SLOT_ROWS: Array<[string, Record<string, string>, string, string, string, string, string]> = [
  ["In a row of 30 students, Asha is 12th from the left. What is her position from the right?", { A: "18", B: "19", C: "20", D: "21" }, "text", "B", "easy", "Ranking", ""],
  ["Which figure comes next in the series?", ABCD((k) => `[IMAGE R-Q2-${k}]`), "image", "B", "easy", "Figure Series", "[IMAGE R-Q2]"],
  ["Find the next number: 3, 7, 15, 31, ?", { A: "47", B: "55", C: "62", D: "63" }, "text", "D", "easy", "Number Series", ""],
  ["How many triangles are there in the given figure?", { A: "3", B: "4", C: "5", D: "6" }, "text", "D", "medium", "Counting Figures", "[IMAGE R-Q4]"],
  ["What is the mirror image of the given figure?", { A: "Figure 1", B: "Figure 2", C: "Figure 3", D: "Figure 4" }, "text", "A", "easy", "Mirror Image", "[IMAGE RQ5]"],
  ["Which number is opposite 3 on the given dice?", { A: "1", B: "4", C: "5", D: "6" }, "text", "B", "medium", "Dice", "[IMAGE R-Q6]"],
  ["Which face is opposite the shaded face?", { A: "P", B: "Q", C: "R", D: "S" }, "text", "C", "medium", "Dice", "[IMAGE R-Q6]"],
  ["Choose the odd figure out.", ABCD((k) => `[IMAGE R-Q8-${k}]`), "text", "C", "easy", "Classification", ""],
];
const SLOT_CSV = toCsv(
  ["question_text", "options", "options_type", "correct_answer", "difficulty", "topic", "explanation", "category_id", "pattern_section_id", "section_name", "question_image", "pyq_year", "pyq_source", "is_active", "language"],
  SLOT_ROWS.map(([q, o, ty, a, d, t, im]) => ({ question_text: q, options: JSON.stringify(o), options_type: ty, correct_answer: a, difficulty: d, topic: t, explanation: "An invented explanation.", category_id: id(1), pattern_section_id: id(801), section_name: "Reasoning", question_image: im, pyq_year: "", pyq_source: "", is_active: "true", language: "english" })),
);
const SLOT_PICTURES = { "R-Q2": pic("1"), "R-Q2-A": pic("2"), "R-Q2-B": pic("3"), "R-Q2-C": pic("4"), "R-Q4": pic("5") };
const fixtureUpload = (storage: string) => async (form: FormData) => {
  const f = form.get("file");
  if (!f || typeof f === "string") return { success: false, error: "Choose an image file." };
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { success: true, url: `${storage}/storage/v1/object/public/question-images/questions/${hash}.webp`, filename: f.name };
};
// IMPORTER-STEP3-LAYOUT: 39 invented synonym questions. bulk8 = every row without an explanation (the approved mockup's case);
// bulk9 = 38 ready, 1 without an explanation; bulk10 = many different problems, duplicates, long texts and HTML in the cells
const WORDS = `BRISK|Quick,Heavy,Dull,Late|A;CANDID|Secret,Frank,Proud,Weak|B;[[u]]implicit[[/u]]|Stated clearly,Hidden,Unspoken,Confusing|C;LUCID|Clear,Dark,Tall,Noisy|A;FRUGAL|Wasteful,Thrifty,Rich,Angry|B;VIVID|Pale,Bright,Slow,Empty|B;ARDUOUS|Easy,Short,Difficult,Cheap|C;SERENE|Calm,Loud,Rough,Quick|A;TRIVIAL|Grave,Minor,Costly,Rare|B;OBSTINATE|Gentle,Stubborn,Polite,Shy|B;[[u]]abate[[/u]]|Grow,Diminish,Break,Wait|B;NOVEL|Old,New,Common,Plain|B;PRUDENT|Careless,Wise,Rude,Idle|B;HOSTILE|Friendly,Unfriendly,Neutral,Kind|B;AMPLE|Scarce,Plenty,Small,Thin|B;CONCEAL|Hide,Show,Open,Send|A;[[u]]meticulous[[/u]]|Careless,Hasty,Thorough,Casual|C;ROBUST|Weak,Strong,Tiny,Old|B;WEARY|Fresh,Tired,Happy,Brave|B;ADEPT|Clumsy,New,Skilled,Lazy|C;FEEBLE|Weak,Firm,Loud,Sharp|A;ABUNDANT|Rare,Little,Plentiful,Dry|C;DILIGENT|Lazy,Hard-working,Slow,Vain|B;JOVIAL|Cheerful,Sad,Strict,Quiet|A;TIMID|Bold,Shy,Harsh,Busy|B;RIGID|Soft,Loose,Stiff,Wet|C;GENIAL|Cold,Friendly,Strange,Grim|B;[[u]]curtail[[/u]]|Extend,Shorten,Repeat,Join|B;VAGUE|Exact,Unclear,Deep,Plain|B;PLACID|Peaceful,Stormy,Bitter,Wild|A;SCANTY|Full,Large,Insufficient,Heavy|C;ZEAL|Boredom,Fear,Passion,Doubt|C;HUMBLE|Proud,Modest,Loud,Rich|B;DORMANT|Active,Awake,Inactive,Open|C;COMMEND|Blame,Praise,Order,Stop|B;FUTILE|Useful,Pointless,Strong,New|B;GLEAM|Fade,Shine,Fall,Break|B;HASTEN|Delay,Stop,Hold,Speed up|D;MERIT|Fault,Worth,Loss,Debt|B`.split(";").map((w) => {
  const [word, options, answer] = w.split("|");
  const [A, B, C, D] = options.split(",");
  const stem = word.startsWith("[[u]]") ? `Choose the most appropriate synonym of the underlined word.\nThe change was ${word} in the report that the committee read.` : `Select the most appropriate synonym of the given word: ${word}`;
  return { stem, options: { A, B, C, D }, answer };
});
const EN_FIELDS = ["question_text", "options", "options_type", "correct_answer", "difficulty", "topic", "explanation", "category_id", "pattern_section_id", "section_name", "question_image", "pyq_year", "pyq_source", "is_active", "language"];
const EN_ROWS: Array<Record<string, string>> = WORDS.map((w, i) => ({ question_text: w.stem, options: JSON.stringify(w.options), options_type: "text", correct_answer: w.answer, difficulty: ["hard", "medium", "easy"][i % 3], topic: "Synonyms", explanation: "", category_id: id(1), pattern_section_id: id(802), section_name: "English Comprehension", question_image: "", pyq_year: "", pyq_source: "", is_active: "true", language: "english" }));
const EXPLAINED = "An invented explanation that is long enough for the first check of the server.";
const EN_SECTION = { ...SECS[0], id: id(802), name: "English Comprehension", slug: "english", subjectName: "English", subjectId: id(13) };
const EN_VOCAB = {
  [id(13)]: {
    topics: [
      { id: id(26), name: "Synonyms", slug: "synonyms" },
      { id: id(27), name: "Antonyms", slug: "antonyms" },
    ],
    subtopics: [
      { id: id(36), topicId: id(26), name: "Similar word meaning", nameHi: null, aliases: ["synonym of the given word"], outline: ["given word"] },
      { id: id(37), topicId: id(26), name: "Contextual synonym", nameHi: null, aliases: ["synonym of the underlined word"], outline: ["underlined word"] },
    ],
  },
};
const G1 = "[GATE_1_SCHEMA] ";
const NO_EXPLANATION = `${G1}explanationMd must be at least 40 characters.`;
/** the server's whole answer for a row its first check refused: the later checks only say that they did not run */
const FOLLOW_ON = " [GATE_2_SECURITY] Skipped: Gate 1 failed. [GATE_4_PROVENANCE] Skipped: earlier gate failed. [GATE_5_ANTI_DUPLICATE] Skipped: earlier gate failed.";
const REFUSED = NO_EXPLANATION + FOLLOW_ON;
const PAPER = { pyq_year: "2026", pyq_source: "SSC CGL", exam_date: "22 Oct 2026", shift: "2" };
/** bulk10: row index → what is wrong in the cell and what the server says about it */
const MIXED: Record<number, [Record<string, string>, string]> = {
  0: [{ question_text: 'Which tag is wrong? <script>window.__pwned = 1</script>', options: JSON.stringify({ A: "<img src=x onerror='window.__pwned = 1'>", B: "<b>bold</b>", C: "[[u]]three[[/u]]", D: "4" }) }, "[GATE_2_SECURITY] stem: script/iframe/embedded markup is forbidden. [GATE_2_SECURITY] stem: raw HTML is not allowed."],
  2: [{ explanation: "" }, REFUSED],
  // IMPORTER-POLISH-B: the optional columns — a short explanation whose difficulty right_pct decides, a full past-paper row, a wrong shift
  3: [{ explanation: "Too short.", right_pct: "22.3" }, REFUSED],
  4: [{ ...PAPER, right_pct: "71", time_sensitive: "yes" }, ""],
  11: [{ ...PAPER, shift: "7" }, `${G1}shift "7" must be a number from 1 to 6.${FOLLOW_ON}`],
  5: [{ topic: "Word Power" }, "Topic 'Word Power' not found — create it via curriculum/onboarding first."],
  6: [{}, "[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question version 0000c0de on this topic — already in exam: SSC CGL."],
  7: [{ explanation: "", topic: "Word Power" }, "Topic 'Word Power' not found — create it via curriculum/onboarding first."],
  8: [{ options: JSON.stringify({ A: "Same", B: "Same", C: "Other", D: "Last" }) }, `${G1}Duplicate option text in option 2.${FOLLOW_ON}`],
  9: [{ question_image: pic("5"), question_text: "How many triangles are there in the given figure?", options: JSON.stringify(ABCD((k) => pic({ A: "1", B: "2", C: "3", D: "4" }[k] ?? "1"))), options_type: "image" }, ""],
  10: [{ question_text: `Read the passage and choose the best title. ${"The village market opened before sunrise and the traders arranged fruit, cloth and tools in long rows. ".repeat(4)}`, options: JSON.stringify({ A: "A day in the life of the village market and of all the traders who visit it", B: "Sunrise", C: "Tools and their many different uses in the long history of village farming", D: "Cloth" }) }, ""],
};
const EN_SETS: Partial<Record<FixtureScreen, { rows: Array<Record<string, string>>; errors: string[] }>> = {
  bulk8: { rows: EN_ROWS, errors: EN_ROWS.map(() => REFUSED) },
  bulk9: { rows: EN_ROWS.map((r, i) => ({ ...r, explanation: i === 4 ? "" : EXPLAINED })), errors: EN_ROWS.map((_, i) => (i === 4 ? REFUSED : "")) },
  bulk10: { rows: EN_ROWS.slice(0, 14).map((r, i) => ({ ...r, explanation: EXPLAINED, ...(MIXED[i]?.[0] ?? {}) })), errors: EN_ROWS.slice(0, 14).map((_, i) => MIXED[i]?.[1] ?? "") },
};
/** STEP3-ALIGN: the check that runs again after a row is fixed in place — invented, with the server's words for a few rules */
const fixtureDryRun = async (rows: BulkImportQuestionRecord[]) => {
  await new Promise((r) => setTimeout(r, 400));
  const errors = rows.flatMap((r, i) => {
    const known = rows.length > 14 ? "" : MIXED[EN_ROWS.findIndex((x) => x.question_text === r.question_text)]?.[1] ?? "";
    const said = !EN_VOCAB[id(13)].topics.some((t) => t.name === r.topic)
      ? `Topic '${r.topic}' not found — create it via curriculum/onboarding first.`
      : (r.explanation ?? "").trim().length < 40
        ? REFUSED
        : /<\/?[a-z]/i.test(`${r.question_text} ${r.explanation}`)
          ? `[GATE_2_SECURITY] explanationMd: raw HTML is not allowed. [GATE_4_PROVENANCE] Skipped: earlier gate failed. [GATE_5_ANTI_DUPLICATE] Skipped: earlier gate failed.`
          : /Exact duplicate|shift "/.test(known)
            ? known
            : /"Same".*"Same"/.test(String(r.options))
              ? `${G1}Duplicate option text in option 2.${FOLLOW_ON}`
              : "";
    return said ? [`Row ${i + 1}: ${said}`] : [];
  });
  return { success: errors.length === 0, inserted: rows.length - errors.length, failed: errors.length, errors, warnings: [] };
};
// ROW-NUMBERS: 45 invented rows, sent as 1–20, 21–40 and 41–45; the made-up server answers number each slice from 1.
// bulk11 = after the import, bulk12 = the same CSV in step 3
const RN_ROWS = Array.from({ length: 45 }, (_, i) => ({ ...EN_ROWS[i % EN_ROWS.length], question_text: i === 22 ? "Invented question 21: choose the synonym of BRISK." : `Invented question ${i + 1}: choose the synonym of BRISK.`, explanation: i === 18 ? "" : EXPLAINED, topic: i === 40 ? "Word Power" : "Synonyms" }));
const RN_SLICES = [[`Row 19: ${NO_EXPLANATION}`], ['Row 3: [GATE_5_ANTI_DUPLICATE] Exact duplicate of batch item "row-1".'], ["Row 1: Topic 'Word Power' not found — create it via curriculum/onboarding first."]];
const RN_LOGS = [
  ...RN_SLICES.flatMap((errors, s) => {
    const rows = `Rows ${s * 20 + 1}–${Math.min(s * 20 + 20, 45)}`;
    const size = Math.min(20, 45 - s * 20);
    return [
      { type: "ok" as const, message: `${rows}: ${size - errors.length} questions saved as DRAFT for review ✓` },
      { type: "err" as const, message: `${rows}: ${errors.length} rejected — ${errors.join("; ")}` },
    ];
  }),
  { type: "err" as const, message: "Import Finished: 42 saved as DRAFT (review & publish in Question Factory), 3 rejected." },
];
const RN_CHECKS = RN_SLICES.flatMap((errors, s) => checksAt(s * 20, Math.min(20, 45 - s * 20), errors));
// IMPORTER-MESSAGES: 45 invented rows. bulk13 = rows 18 and 20 too long (row 20 a cloze passage) + rows 7 and 31 look-alikes of a
// question in the bank (they import); bulk14 = the same 45 rows, all clean. The made-up server answers use the server's own words.
const LONG_STEM = `Study the arrangement and answer the question. ${"Eight friends A, B, C, D, E, F, G and H sit around a round table facing the centre; each likes a different colour and a different fruit. ".repeat(16)}Who sits second to the left of the person who likes mango?`;
const CLOZE = `Read the passage and choose the word that fits blank (1). ${"In the cloze passage below, (1) and (2) are blanks: the village market opened before sunrise and the traders arranged fruit, cloth and tools in long rows. ".repeat(15)}`;
const IM_ROWS = Array.from({ length: 45 }, (_, i) => ({ ...EN_ROWS[i % EN_ROWS.length], question_text: i === 17 ? LONG_STEM : i === 19 ? CLOZE : `Invented question ${i + 1}: choose the synonym of the given word.`, explanation: EXPLAINED, topic: "Synonyms" }));
const TOO_LONG = `${G1}stem exceeds 2000 characters.${FOLLOW_ON}`;
const LOOKS_LIKE = (n: number) => `[GATE_5_ANTI_DUPLICATE] Likely duplicate (0.9${n}): all 4 options are the same as existing question "Select the most appropriate synonym of the given word: BRISK" on this topic — it imports; check it in Review. [question:${id(900 + n)}]`;
const IM_CHECKS = IM_ROWS.map((r, i) => classifyRow(r.question_text.length > 2000 ? TOO_LONG : "", i === 6 ? LOOKS_LIKE(3) : i === 30 ? LOOKS_LIKE(1) : ""));
const IM_CLEAN = IM_ROWS.map((r, i) => ({ ...r, question_text: i === 17 || i === 19 ? `Invented question ${i + 1}: choose the synonym of the given word.` : r.question_text }));
const imDryRun = async (rows: BulkImportQuestionRecord[]) => {
  await new Promise((r) => setTimeout(r, 400));
  const errors = rows.flatMap((r, i) => ((r.question_text ?? "").length > 2000 ? [`Row ${i + 1}: ${TOO_LONG}`] : []));
  return { success: errors.length === 0, inserted: rows.length - errors.length, failed: errors.length, errors, warnings: [] };
};
// PASSAGE-GROUPS P1 (mockup, rule 127): an invented reading passage of 5 questions (ready), an invented cloze set of 5 whose
// 4th question has no answer (the whole set is skipped), and plain rows. bulk15 = step 3; review-set(-panel) = the set in Review.
const RC_TEXT = [
  "The old canal that runs past the edge of our town was dug two hundred years ago to carry grain to the river port. For most of its life it was busy from dawn to dusk: flat boats drawn by horses moved slowly along it, and small trades grew up on its banks to serve the boatmen. Blacksmiths, rope makers and tea sellers all depended on its steady traffic.",
  "When the railway arrived, the canal lost its purpose almost overnight. Goods that had taken three days by water now took three hours by train. The boats were sold or left to rot, the locks were closed, and the water turned green and still. For half a century people treated the canal as a nuisance, and several plans were made to fill it in and build a road on top.",
  "None of those plans was carried out, mostly because nobody wanted to pay for them. Then, about fifteen years ago, a group of volunteers began to clear the towpath on weekends. They pulled out rubbish, cut back the weeds and repaired two of the old locks with their own hands. Their work drew walkers, then cyclists, then families with picnic baskets.",
  "Today the canal is one of the most loved places in the district. Herons stand in its shallows, children learn to row on its quieter stretches, and the former tea stall by the second lock has reopened. The story of the canal shows that a thing which has lost its first use need not be useless; it may simply be waiting for a new one.",
].join("\n\n");
const CLOZE_TEXT = "Every morning the small bakery on the corner (1) its doors at six. The baker, a quiet man who had learned the trade from his father, (2) the first loaves out of the oven just as the street began to wake. Office workers, students and old neighbours stood in a line that (3) past the flower shop. Nobody seemed to mind the wait, because the smell of fresh bread made the minutes pass (4). When the last loaf was sold, usually before noon, the baker would sweep the floor, count the money and (5) a note on the door: back tomorrow.";
const RC_Q: Array<[string, string[], string, string]> = [
  ['The word "steady" in the passage most nearly means…', ["sudden", "regular", "noisy", "costly"], "B", 'The trades "depended on its steady traffic": traffic that came all day, every day, so "regular" fits; the other words do not describe traffic that people could rely on.'],
  ["What is the main idea of the second paragraph?", ["The railway was faster than any boat.", "The locks were closed by the town.", "The railway made the canal useless for trade.", "People wanted a road beside the canal."], "C", "The paragraph explains how goods moved to the railway and the canal lost its purpose; the other options are details or are not stated."],
  ["Why were the plans to fill in the canal never carried out?", ["The volunteers stopped them.", "Nobody wanted to pay for them.", "The herons were protected.", "The locks were too old."], "B", 'The third paragraph says the plans failed "mostly because nobody wanted to pay for them".'],
  ["Who first began to clear the towpath?", ["The town council", "A group of volunteers", "The railway company", "The tea sellers"], "B", "The third paragraph says a group of volunteers began to clear the towpath on weekends."],
  ["Which title suits the passage best?", ["A Canal Waiting for a New Use", "How to Build a Lock", "The Fastest Way to Carry Grain", "Herons of Our District"], "A", "The last sentence gives the lesson of the whole passage: a thing that lost its first use may be waiting for a new one."],
];
const CLOZE_Q: Array<[string, string[], string]> = [
  ["opened", "opens", "opening", "open"],
  ["pulled", "pulls", "pulling", "pull"],
  ["stretched", "stretches", "stretching", "stretch"],
  ["quickly", "quick", "quicker", "quickest"],
  ["left", "leave", "leaving", "leaves"],
].map((opts, k) => [`Blank (${k + 1}): Choose the word that fits the blank.`, opts, k === 4 ? "B" : "A"]);
const SET_FIELDS = [...EN_FIELDS, "exam_date", "shift", "passage_key", "passage_text", "passage_title", "passage_kind"];
const plainRow = (stem: string, options: string[], answer: string, topic: string, extra: Record<string, string> = {}) => ({ ...EN_ROWS[0], question_text: stem, options: JSON.stringify(Object.fromEntries(options.map((t, k) => ["ABCD"[k], t]))), correct_answer: answer, topic, explanation: EXPLAINED, ...extra });
const SET_ROWS: Array<Record<string, string>> = [
  ...EN_ROWS.slice(0, 3).map((r) => ({ ...r, explanation: EXPLAINED })),
  ...RC_Q.map(([stem, opts, key], k) => plainRow(stem, opts, key, "Synonyms", k === 0 ? { pyq_year: "2026", pyq_source: "SSC CGL", exam_date: "7 Oct 2026", shift: "3", passage_key: "RC-12", passage_text: RC_TEXT, passage_title: "The old canal", passage_kind: "reading" } : { passage_key: "RC-12" })),
  ...CLOZE_Q.map(([stem, opts, key], k) => plainRow(stem, opts, k === 3 ? "" : key, "Antonyms", k === 0 ? { passage_key: "CLOZE-07", passage_text: CLOZE_TEXT, passage_kind: "cloze" } : { passage_key: "CLOZE-07" })),
  plainRow('Select the most appropriate synonym of "candid".', ["frank", "secret", "careful", "proud"], "A", "Synonyms"),
];
const SET_CHECKS = SET_ROWS.map((r) => classifyRow(r.correct_answer ? "" : `${G1}correctKey must be one of A, B, C, D.${FOLLOW_ON}`));
const setDryRun = async (rows: BulkImportQuestionRecord[]) => {
  await new Promise((r) => setTimeout(r, 400));
  const errors = rows.flatMap((r, i) => (r.correct_answer ? [] : [`Row ${i + 1}: ${G1}correctKey must be one of A, B, C, D.${FOLLOW_ON}`]));
  return { success: errors.length === 0, inserted: rows.length - errors.length, failed: errors.length, errors, warnings: [] };
};
const RC_PV = id(950);
const RC_REF = { passageVersionId: RC_PV, key: "RC-12", kind: "reading" as const, title: "The old canal", lifecycleStatus: "IN_REVIEW" as const, questionCount: 5, position: 1, pastPaper: "PYQ · SSC CGL 2026 · 7 Oct · Shift 3" };
const RC_ITEMS: QuestionReviewQueueItem[] = RC_Q.map(([stem], k) => ({
  versionId: id(960 + k), questionId: id(970 + k), versionNumber: 1, stemPreview: stem, difficulty: "medium", language: "en", lifecycleStatus: "IN_REVIEW", origin: "CSV_IMPORT",
  topicId: id(26), topicName: "Reading comprehension", importBatchId: id(704), createdAt: "2026-12-26T06:30:00Z", passageSet: { ...RC_REF, position: k + 1 },
}));
const SET_REVIEW: QuestionReviewQueueItem[] = [...RC_ITEMS, ...REVIEW.slice(0, 3)];
const fixtureSet = async (): Promise<{ success: boolean; data: QuestionPassageSetDetail }> => ({
  success: true,
  data: {
    passageVersionId: RC_PV, key: "RC-12", kind: "reading", title: "The old canal", lifecycleStatus: "IN_REVIEW", versionNumber: 1, isCurrent: true, language: "en",
    passageText: RC_TEXT, questionCount: 5, pastPaper: RC_REF.pastPaper, reviewNotes: null, blocking: [],
    questions: RC_ITEMS.map((it, k): QuestionVersionDetail => ({
      ...it, stem: RC_Q[k][0], imageUrl: null, options: RC_Q[k][1].map((text, o) => ({ key: "ABCD"[o], text, imageUrl: null })), correctKey: RC_Q[k][2], explanationMd: RC_Q[k][3],
      authoringMetadata: { sourceType: "PYQ" }, contractVersion: null, contextHash: null, reviewedBy: null, reviewedAt: null, reviewNotes: null, gateReport: null, publishedAt: null, isCurrent: true,
      pastPaperTag: RC_REF.pastPaper, explanationIsAi: false, rightPct: null, timeSensitive: false,
    })),
  },
});
const BULK_RECENT: RecentImport[] = [
  { key: "r1", at: "2026-12-15T06:12:00Z", examTitle: "SSC GD Constable", sectionName: "Reasoning", count: 40, approved: 36, batchIds: [id(711)], mine: true },
  { key: "r2", at: "2026-12-14T09:40:00Z", examTitle: "SSC CGL", sectionName: "English", count: 25, approved: 25, batchIds: [id(712)], mine: false },
];

export function QuestionsFixture({ screen, storage }: { screen: FixtureScreen; storage: string }) {
  if (screen === "bank" || screen === "panel") {
    return <AdminQuestionManager questions={QUESTIONS} taxonomy={TAXONOMY} kpis={KPIS} pickerExams={PICKER} />;
  }
  if (screen === "type") {
    return (
      <AddQuestionsShell active="type">
        <TypeQuestionForm taxonomy={FTAX} pickerExams={PICKER} requireSubtopicExamIds={[id(1)]} />
      </AddQuestionsShell>
    );
  }
  if (screen === "generate") {
    return (
      <AddQuestionsShell active="generate">
        <GenerateQuestions
          taxonomy={FTAX}
          pickerExams={PICKER}
          initial={{ examId: id(1), subjectId: id(11), topicId: id(21), prompt: "(the prompt the server builds for the chosen exam and topic)", raw: '{ "items": [ … 4 questions from the AI … ] }', result: GEN_RESULT }}
        />
      </AddQuestionsShell>
    );
  }
  if (screen === "bulk1" || screen === "bulk2" || screen === "bulk3" || screen === "bulk4") {
    // BULK-IMPORTER-2: the bulk importer is its own page (no Add questions shell); bulk1 Prompt · bulk2 Images ·
    // bulk3 Check & import (a checked CSV) · bulk4 after the import. Every row and check is invented; no server call.
    const checked = screen === "bulk3" || screen === "bulk4";
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={SECS}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        preload={{
          tab: screen === "bulk1" ? "prompt" : screen === "bulk2" ? "images" : "csv",
          examSlug: "ssc-cgl",
          sectionId: id(800),
          ...(checked ? { csv: BULK_CSV, checks: BULK_CHECKS, vocab: BULK_VOCAB } : {}),
          ...(screen === "bulk4" ? { imported: { count: 4, batchIds: [id(701), id(702)] } } : {}),
        }}
      />
    );
  }
  // bulk7 = the page as it opens for a person (no made-up state), with the made-up upload: what a refresh keeps
  if (screen === "bulk7") return <AdminBulkImportStudio categories={CATS} sections={SECS} pickerExams={PICKER} initialRecent={BULK_RECENT} uploadImage={fixtureUpload(storage)} />;
  if (screen === "bulk5" || screen === "bulk6") {
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={SECS}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        uploadImage={fixtureUpload(storage)}
        preload={{ tab: screen === "bulk5" ? "images" : "csv", examSlug: "ssc-cgl", sectionId: id(801), csv: SLOT_CSV, checks: SLOT_ROWS.map(() => classifyRow("")), vocab: {}, pictures: SLOT_PICTURES }}
      />
    );
  }
  if (screen === "bulk11" || screen === "bulk12") {
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={[...SECS, EN_SECTION]}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        uploadImage={fixtureUpload(storage)}
        preload={{ tab: "csv", examSlug: "ssc-cgl", sectionId: id(802), csv: toCsv(EN_FIELDS, RN_ROWS), checks: RN_CHECKS, vocab: EN_VOCAB, ...(screen === "bulk11" ? { imported: { count: 42, batchIds: [id(703)], logs: RN_LOGS } } : {}) }}
      />
    );
  }
  if (screen === "bulk13" || screen === "bulk14") {
    const clean = screen === "bulk14";
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={[...SECS, EN_SECTION]}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        uploadImage={fixtureUpload(storage)}
        preload={{ tab: "csv", examSlug: "ssc-cgl", sectionId: id(802), csv: toCsv(EN_FIELDS, clean ? IM_CLEAN : IM_ROWS), checks: clean ? IM_CLEAN.map(() => classifyRow("")) : IM_CHECKS, vocab: EN_VOCAB, dryRun: imDryRun }}
      />
    );
  }
  if (screen === "bulk15") {
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={[...SECS, EN_SECTION]}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        uploadImage={fixtureUpload(storage)}
        preload={{ tab: "csv", examSlug: "ssc-cgl", sectionId: id(802), csv: toCsv(SET_FIELDS, SET_ROWS), checks: SET_CHECKS, vocab: EN_VOCAB, dryRun: setDryRun }}
      />
    );
  }
  if (screen === "review-set" || screen === "review-set-panel") {
    return <ReviewQueue items={SET_REVIEW} inReviewTotal={3} loadError={null} getItem={fixtureItem} getSet={fixtureSet} initialSetId={screen === "review-set-panel" ? RC_PV : null} />;
  }
  const en = EN_SETS[screen];
  if (en) {
    return (
      <AdminBulkImportStudio
        categories={CATS}
        sections={[...SECS, EN_SECTION]}
        pickerExams={PICKER}
        initialRecent={BULK_RECENT}
        uploadImage={fixtureUpload(storage)}
        preload={{ tab: "csv", examSlug: "ssc-cgl", sectionId: id(802), csv: toCsv(screen === "bulk10" ? [...EN_FIELDS, "exam_date", "shift", "right_pct", "time_sensitive"] : EN_FIELDS, en.rows), checks: en.errors.map((e) => classifyRow(e)), vocab: EN_VOCAB, dryRun: fixtureDryRun }}
      />
    );
  }
  // ADMIN-POLISH: the admin view (Tick all, Publish); review-staff = the staff view; review-slow / review-skeleton = J / K loading
  const read = screen === "review-slow" ? slowItem : screen === "review-skeleton" ? pendingItem : fixtureItem;
  const open = screen === "review-panel" || screen === "review-slow" || screen === "review-skeleton" || screen === "review-staff-panel" ? REVIEW[0].versionId : null;
  return <ReviewQueue items={REVIEW} inReviewTotal={4} loadError={null} getItem={read} initialOpenId={open} isAdmin={screen !== "review-staff" && screen !== "review-staff-panel"} />;
}
