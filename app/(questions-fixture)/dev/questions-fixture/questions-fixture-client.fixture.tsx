"use client";

import React from "react";
import { AdminQuestionManager } from "@/components/admin/admin-question-manager";
import { AddQuestionsShell } from "@/components/admin/questions/question-ui";
import { TypeQuestionForm } from "@/components/admin/questions/type-question-form";
import { GenerateQuestions } from "@/components/admin/questions/generate-questions";
import { ReviewQueue } from "@/components/admin/questions/review-queue";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import type { AdminCategoryItem, AdminQuestionHierarchyItem, AdminQuestionSummaryKPIs, AdminQuestionTaxonomy, AdminSectionItem } from "@/services/admin.service";
import type { QuestionGateId, QuestionGateReport, QuestionImportResult, QuestionItemGateReport, QuestionReviewQueueItem } from "@/types/question-factory";

/** ADMIN-UX-11 screenshot fixture data — every id, title and question below is invented (no people, no real rows). */
export type FixtureScreen = "bank" | "panel" | "type" | "generate" | "bulk1" | "bulk2" | "bulk3" | "review" | "review-panel";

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
    options: opts.map((text, k) => ({ id: id(400 + i * 10 + k), key: "ABCD"[k], text, imageUrl: null, orderIndex: k })),
    correctOptionKey: key,
    explanationMd: expl,
    mockTestAssociations: i === 0 ? [{ mockTestId: id(51), mockTestTitle: "CGL Full Mock 3", sectionName: "", questionOrder: 12 }] : [],
  };
});
const KPIS: AdminQuestionSummaryKPIs = { totalQuestions: 6, activeQuestions: 3, pyqQuestions: 1, imageQuestions: 0, unassignedQuestions: 0, totalExams: 3, totalPatterns: 1, totalSections: 2, totalTopics: 3 };

// ------------------------------------------------------------------ review
const REVIEW: QuestionReviewQueueItem[] = [
  ["IN_REVIEW", "AI_EXTERNAL", 0],
  ["IN_REVIEW", "MANUAL", 1],
  ["IN_REVIEW", "CSV_IMPORT", 2],
  ["IN_REVIEW", "AI_EXTERNAL", 3],
  ["DRAFT", "MANUAL", 4],
  ["APPROVED", "CSV_IMPORT", 5],
].map(([life, origin, i]) => ({
  versionId: id(600 + (i as number)),
  questionId: id(700 + (i as number)),
  versionNumber: 1,
  stemPreview: STEMS[i as number][0],
  difficulty: (["easy", "medium", "hard"] as const)[(i as number) % 3],
  language: "en",
  lifecycleStatus: life as QuestionReviewQueueItem["lifecycleStatus"],
  origin: origin as QuestionReviewQueueItem["origin"],
  topicId: TOPIC_OF[i as number],
  topicName: TOPICS.find((t) => t.id === TOPIC_OF[i as number])!.name,
  importBatchId: null,
  createdAt: `2026-12-1${i}T08:15:00Z`,
}));
const fixtureItem = async (versionId: string) => {
  const r = REVIEW.find((x) => x.versionId === versionId) ?? REVIEW[0];
  const i = REVIEW.indexOf(r);
  const [stem, opts, key, expl] = STEMS[i];
  return {
    success: true,
    data: {
      detail: {
        ...r,
        stem,
        options: opts.map((text, k) => ({ key: "ABCD"[k], text })),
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

export function QuestionsFixture({ screen }: { screen: FixtureScreen }) {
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
  if (screen === "bulk1" || screen === "bulk2" || screen === "bulk3") {
    return (
      <AddQuestionsShell active="bulk">
        <AdminBulkImportStudio categories={CATS} sections={SECS} />
      </AddQuestionsShell>
    );
  }
  return <ReviewQueue items={REVIEW} inReviewTotal={4} loadError={null} getItem={fixtureItem} initialOpenId={screen === "review-panel" ? REVIEW[0].versionId : null} />;
}
