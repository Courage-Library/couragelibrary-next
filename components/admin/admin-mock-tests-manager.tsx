"use client";

import { actionErrorMessage } from "@/lib/actions/action-result";
import React, { useState, useMemo, useActionState, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createMockTestAction, updateMockTestAction, toggleMockTestPublishAction } from "@/app/(site)/admin/actions";
import { AdminCategoryItem, AdminPatternItem } from "@/services/admin.service";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { StatusChip } from "@/components/admin/status-chip";
import { Plus } from "lucide-react";
import { MEDIUM_LABEL } from "@/lib/mocks/medium";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import type { PatternReadiness } from "@/lib/admin/pattern-readiness";
import { addQuestionsHref, CHOICE_GROUP_NOTE, patternPageHref } from "@/lib/admin/pattern-readiness";
import { ReadinessBar } from "@/components/admin/patterns/readiness-bar";
import { InlineConfirm } from "@/components/admin/patterns/inline-confirm";
import { cn } from "@/components/ui/cn";

/**
 * MOCK-MEDIUM (163): the medium field = the language of the mock's QUESTION PAPER (content metadata of the mock; owner
 * Step 0, 2026-12-09), not a UI-language switch — the admin UI stays English (#35 / #85). Optional: none = every language,
 * as today; the database locks it once the mock is built (MEDIUM_LOCKED). Its literal options are the ONE exemption of
 * E-04 (scripts/test_gap2_4b_editor.cjs PAPER_MEDIUM_EXEMPTION): only the <select name="medium" data-mock-medium-field>
 * of this file, only these three options.
 */
const MEDIUM_HINT = "A medium mock draws questions in that language only; a language-subject section draws regardless. It cannot change once the mock is built.";

export interface MockTestItem {
  id: string;
  title: string;
  slug: string;
  durationMinutes: number;
  totalQuestions: number;
  totalMarks: number;
  isPublished: boolean;
  status: string;
  createdAt: string;
  /** ADMIN-UX-12 (D1): last change (falls back to createdAt) */
  updatedAt: string;
  /** ADMIN-UX-12 (D1): attempts on this mock (counted in the list's one query) */
  attemptsCount: number;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  patternId: string;
  patternName: string;
  sectionsCount: number;
  /** MOCK-MEDIUM (163): the paper's language; null = no medium (every language) */
  medium?: "en" | "hi" | null;
}

/** ADMIN-UX-12: a pattern's readiness (computed on the server from getAdminSections) + where "Add questions" goes */
export type MockPatternReadiness = PatternReadiness & { examId: string; shortSubjectId: string | null; shortSubjectName?: string | null };

interface Props {
  tests: MockTestItem[];
  categories: AdminCategoryItem[];
  /** ADMIN-UX-5 (decision 137): the shared picker's list — the same exams as `categories`, grouped; internal (QA) hidden */
  pickerExams: PickerExam[];
  patterns: AdminPatternItem[];
  /** ADMIN-UX-12: pattern id → readiness (a pattern with no sections is absent) */
  readiness: Record<string, MockPatternReadiness>;
  currentCategory?: string;
  currentPattern?: string;
}

type PublishFilter = "ALL" | "PUBLISHED" | "DRAFT";

const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const shortDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : DATE.format(d);
};

/**
 * ADMIN-UX-12 (owner design 148) — Mock tests: ONE primary ("New mock test"); the shared exam picker; Published / Draft
 * chips + search; a table (test, pattern, questions filled, status, attempts, updated, Open). "Open" opens the mock in
 * the Studio drawer (publish / unpublish with an in-page confirm, edit, preview). The "Bulk import" entry point is
 * hidden here (owner: not needed; BulkImportModal stays — backlog MOCK-BULK-IMPORT-CLEANUP). With no mock yet, the empty
 * state says what is missing per pattern ("Pattern ready ✓" / "0 of 80 questions") with "Open the pattern" /
 * "Add questions". A new mock with too few questions is still allowed as a draft (the server allows it) with a warning;
 * only a pattern with no sections is refused (the server refuses it). Publishing is unchanged (fn_mock_publish).
 */
export function AdminMockTestsManager({ tests, categories, pickerExams, patterns, readiness, currentCategory, currentPattern }: Props) {
  const router = useRouter();
  const activeCategoryObj = useMemo(() => (!currentCategory || currentCategory === "ALL" ? null : categories.find((c) => c.slug === currentCategory || c.id === currentCategory) ?? null), [categories, currentCategory]);

  const [createState, createAction, isCreating] = useActionState(createMockTestAction, null);
  const [editState, editAction, isEditing] = useActionState(updateMockTestAction, null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingMock, setEditingMock] = useState<MockTestItem | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [formCategoryId, setFormCategoryId] = useState(activeCategoryObj ? activeCategoryObj.id : pickerExams[0]?.id || categories[0]?.id || "");
  const [formPatternId, setFormPatternId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(currentCategory || "ALL");
  const [selectedPattern, setSelectedPattern] = useState(currentPattern || "ALL");
  const [publish, setPublish] = useState<PublishFilter>("ALL");
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isToggling, startTransition] = useTransition();

  useEffect(() => {
    if (createState?.message && !createState?.error) setAddOpen(false);
  }, [createState]);
  useEffect(() => {
    if (editState?.message && !editState?.error) setEditingMock(null);
  }, [editState]);
  useEffect(() => setConfirmPublish(false), [editingMock]);

  const availablePatternsForForm = useMemo(() => (formCategoryId ? patterns.filter((p) => !p.categoryId || p.categoryId === formCategoryId) : patterns), [formCategoryId, patterns]);
  // the chosen pattern of the New mock test form (falls back to the exam's first pattern when the exam changes)
  const formPattern = availablePatternsForForm.find((p) => p.id === formPatternId) ?? availablePatternsForForm[0] ?? null;
  const formReadiness = formPattern ? readiness[formPattern.id] ?? null : null;
  // the server refuses a mock on a pattern with no sections ("Add its sections first") — the ONE case the form blocks
  const formNoSections = !!formPattern && (!formReadiness || formReadiness.sections === 0);

  const scoped = useMemo(
    () =>
      tests.filter((t) => {
        if (selectedCategory !== "ALL" && !(t.categoryId === selectedCategory || t.categorySlug.toLowerCase() === selectedCategory.toLowerCase())) return false;
        if (selectedPattern !== "ALL" && !(t.patternId === selectedPattern || t.patternName.toLowerCase() === selectedPattern.toLowerCase())) return false;
        return true;
      }),
    [tests, selectedCategory, selectedPattern]
  );
  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return scoped.filter((t) => {
      if (publish === "PUBLISHED" && !t.isPublished) return false;
      if (publish === "DRAFT" && t.isPublished) return false;
      if (!q) return true;
      return t.title.toLowerCase().includes(q) || t.categoryName.toLowerCase().includes(q) || t.patternName.toLowerCase().includes(q);
    });
  }, [scoped, publish, searchQuery]);

  const handleCategoryChange = (cat: string) => {
    setSelectedCategory(cat);
    setSelectedPattern("ALL");
    router.push(cat === "ALL" ? "/admin/mock-tests" : `/admin/mock-tests?category=${cat}`);
  };
  const togglePublish = (mock: MockTestItem) => {
    startTransition(async () => {
      const res = await toggleMockTestPublishAction(mock.id, mock.isPublished);
      setConfirmPublish(false);
      if (res?.error) setActionFeedback({ type: "error", text: actionErrorMessage(res) });
      else {
        setActionFeedback({ type: "success", text: res?.message || `"${mock.title}" ${mock.isPublished ? "unpublished" : "published"}.` });
        setEditingMock(null);
        router.refresh();
      }
    });
  };

  const counts = { ALL: scoped.length, PUBLISHED: scoped.filter((t) => t.isPublished).length, DRAFT: scoped.filter((t) => !t.isPublished).length };
  const chips: Array<{ key: PublishFilter; label: string }> = [
    { key: "ALL", label: "All" },
    { key: "PUBLISHED", label: "Published" },
    { key: "DRAFT", label: "Draft" },
  ];
  const feedback = (kind: "success" | "error", text: string) => (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded-card border px-4 py-3 text-[13px] ${kind === "success" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>
      {text}
    </p>
  );
  /** questions filled: a published mock is built (all its questions); a draft shows its pattern's published / needed */
  const filled = (mock: MockTestItem) => {
    if (mock.isPublished) return { filled: mock.totalQuestions, needed: mock.totalQuestions, tone: "ready" as const };
    const r = readiness[mock.patternId];
    return r ? { filled: r.filled, needed: r.needed, tone: r.tone, note: r.hasChoiceGroup ? CHOICE_GROUP_NOTE : undefined } : { filled: 0, needed: mock.totalQuestions, tone: "short" as const };
  };
  // the empty state's patterns: the active patterns in the picker's scope
  const scopePatterns = patterns.filter((p) => selectedCategory === "ALL" || p.categoryId === selectedCategory || p.categorySlug.toLowerCase() === selectedCategory.toLowerCase());

  return (
    <div className="space-y-4 pb-8">
      <StudioPageHeader
        title="Mock tests"
        description="Full-length papers built on a pattern. A new paper starts as a draft; publish it when every section has enough questions."
        primary={
          <button type="button" className={studioPrimaryAction} onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="size-4" /> New mock test
          </button>
        }
      />

      {createState?.message && !createState?.error && feedback("success", createState.message)}
      {editState?.message && !editState?.error && feedback("success", editState.message)}
      {actionFeedback && feedback(actionFeedback.type, actionFeedback.text)}

      <StudioPanel>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr]">
          {/* ADMIN-UX-5 (decision 137): the shared exam picker — the same handler and URL (?category=<exam slug>, ALL = none) */}
          <div data-mock-filter-picker="">
            <ExamPicker
              exams={pickerExams}
              valueKey="slug"
              allowAll={{ value: "ALL", label: "All exams" }}
              selectedId={selectedCategory === "ALL" ? "ALL" : (activeCategoryObj?.slug ?? selectedCategory)}
              onChange={handleCategoryChange}
            />
          </div>
          <StudioField label="Search" htmlFor="mt-search">
            <input id="mt-search" type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Test, exam or pattern" className={studioControl} />
          </StudioField>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* ADMIN-UX-12: Published / Draft chips — each count uses the same rule as its filter */}
          <div role="group" aria-label="Mock tests by publish state" className="flex flex-wrap gap-2" data-mock-publish-chips="">
            {chips.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={publish === c.key}
                onClick={() => setPublish(c.key)}
                className={cn(
                  "focus-ring inline-flex min-h-10 items-center gap-2 rounded-control border px-3 text-[13px] font-semibold",
                  publish === c.key ? "border-primary-700 bg-primary-50 text-primary-800" : "border-line text-fg hover:bg-ink-100",
                )}
              >
                {c.label} <span className="tabular-nums text-fg-secondary">{counts[c.key]}</span>
              </button>
            ))}
          </div>
          {selectedPattern !== "ALL" && (
            <button type="button" onClick={() => setSelectedPattern("ALL")} className={studioQuietAction} data-mock-pattern-filter="">
              Pattern: {patterns.find((p) => p.id === selectedPattern)?.name ?? scoped[0]?.patternName ?? "chosen"} · show all
            </button>
          )}
          <p className="ml-auto text-[13px] text-fg-secondary" aria-live="polite">
            Showing {filtered.length} of {tests.length} mock test{tests.length === 1 ? "" : "s"}.
          </p>
        </div>
      </StudioPanel>

      {filtered.length === 0 ? (
        scoped.length === 0 ? (
          <StudioPanel data-mock-empty="">
            <h2 className="text-[16px] font-bold text-fg">No mock tests yet</h2>
            {scopePatterns.length === 0 ? (
              <p className="mt-1 text-[13px] text-fg-secondary">
                There is no active pattern for this exam yet. A mock test is built on a pattern.{" "}
                <Link href="/admin/mock-tests/patterns" className="font-semibold text-link underline underline-offset-2">
                  Open Patterns
                </Link>
              </p>
            ) : (
              <>
                <p className="mt-1 text-[13px] text-fg-secondary">A mock test can be created on any of these patterns; it can be published once every section has enough published questions.</p>
                <ul className="mt-3 divide-y divide-line" aria-label="Patterns for a mock test">
                  {scopePatterns.slice(0, 6).map((p) => {
                    const r = readiness[p.id];
                    return (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 py-3" data-mock-empty-pattern="">
                        <div className="min-w-0 flex-1">
                          <p className="text-[14px] font-semibold text-fg">{p.name}</p>
                          <p className="text-[12px] text-fg-secondary">{p.categoryName}</p>
                        </div>
                        {!r || r.sections === 0 ? (
                          <span className="text-[13px] font-semibold text-warning-800">No sections yet</span>
                        ) : r.ready ? (
                          <span className="text-[13px] font-semibold text-success-800">Pattern ready ✓</span>
                        ) : (
                          <span className="text-[13px] font-semibold text-warning-800">
                            {r.filled} of {r.needed} questions
                          </span>
                        )}
                        <div className="flex flex-wrap gap-1">
                          <Link href={patternPageHref(p.id)} className={studioQuietAction}>
                            Open the pattern
                          </Link>
                          {r && !r.ready && r.sections > 0 ? (
                            <Link href={addQuestionsHref(r.examId || p.categoryId, r.shortSubjectId, r.shortSubjectName)} className={studioQuietAction}>
                              Add questions
                            </Link>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </StudioPanel>
        ) : (
          <StudioPanel>
            <p className="py-6 text-center text-[13px] text-fg-secondary">No mock tests match. Change the search or the chips.</p>
          </StudioPanel>
        )
      ) : (
        <StudioPanel className="p-0 md:p-0">
          <table className="w-full text-left text-[13px] max-md:block" data-mock-table="">
            <caption className="sr-only">Mock tests</caption>
            <thead className="max-md:hidden">
              <tr className="border-b border-line text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">
                <th scope="col" className="px-4 py-3">Test</th>
                <th scope="col" className="px-4 py-3">Pattern</th>
                <th scope="col" className="px-4 py-3">Questions filled</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3 text-right">Attempts</th>
                <th scope="col" className="px-4 py-3">Updated</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {filtered.map((mock) => {
                const f = filled(mock);
                return (
                  <tr key={mock.id} className="border-b border-line last:border-b-0 max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3">
                    <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                      <span className="block font-semibold text-fg">{mock.title}</span>
                      <span className="block text-[12px] text-fg-secondary">
                        {mock.categoryName} · {mock.durationMinutes} min · {mock.totalMarks} marks
                        {mock.medium ? ` · ${MEDIUM_LABEL[mock.medium]}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                      <Link href={patternPageHref(mock.patternId)} className="font-semibold text-link hover:underline">
                        {mock.patternName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                      <ReadinessBar filled={f.filled} needed={f.needed} tone={f.tone} label={`${f.filled} of ${f.needed}`} note={"note" in f ? f.note : undefined} />
                    </td>
                    <td className="px-4 py-3 align-top max-md:p-0">
                      <StatusChip status={mock.isPublished ? "PUBLISHED" : "DRAFT"} />
                    </td>
                    <td className="px-4 py-3 text-right align-top tabular-nums max-md:p-0 max-md:text-left">
                      <span className="md:hidden">Attempts </span>
                      {mock.attemptsCount}
                    </td>
                    <td className="px-4 py-3 align-top text-fg-secondary max-md:p-0">
                      <span className="md:hidden">Updated </span>
                      {shortDate(mock.updatedAt)}
                    </td>
                    <td className="px-4 py-3 text-right align-top max-md:p-0 max-md:text-left">
                      <button type="button" onClick={() => setEditingMock(mock)} aria-label={`Open ${mock.title}`} className={studioQuietAction}>
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </StudioPanel>
      )}

      <StudioDrawer open={addOpen} onClose={() => setAddOpen(false)} title="New mock test" subtitle="A new paper starts as a draft.">
        {createState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(createState))}</div>}
        <form action={createAction} className="space-y-4">
          {/* ADMIN-UX-5 (decision 137): the shared exam picker — the same field (categoryId = the exam id) for createMockTestAction */}
          <div data-mock-new-picker="">
            <ExamPicker exams={pickerExams} name="categoryId" selectedId={formCategoryId} onChange={setFormCategoryId} />
          </div>
          <StudioField label="Pattern" htmlFor="mt-new-pattern">
            <select id="mt-new-pattern" name="patternId" value={formPattern?.id ?? ""} onChange={(e) => setFormPatternId(e.target.value)} className={studioControl} required>
              {availablePatternsForForm.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.categoryName ? ` (${p.categoryName})` : ""}
                </option>
              ))}
            </select>
          </StudioField>
          {formPattern && formNoSections ? (
            <p role="alert" className="rounded-control border border-warning-200 bg-warning-50 px-3 py-2 text-[13px] text-warning-800" data-mock-no-sections="">
              This pattern has no sections yet, so a mock test cannot be built on it.{" "}
              <Link href={patternPageHref(formPattern.id)} className="font-semibold underline underline-offset-2">
                Open the pattern
              </Link>{" "}
              to add them.
            </p>
          ) : formPattern && formReadiness && !formReadiness.ready ? (
            <p className="rounded-control border border-warning-200 bg-warning-50 px-3 py-2 text-[13px] text-warning-800" data-mock-short-warning="">
              This pattern has {formReadiness.filled} of {formReadiness.needed} questions ready. You can create the draft now; it can be published only when every section has enough published questions.
            </p>
          ) : null}
          <StudioField label="Title" htmlFor="mt-new-title">
            <input id="mt-new-title" name="title" type="text" placeholder="e.g. SSC GD 2026 Full Length Mock Test 01" className={studioControl} required />
          </StudioField>
          <StudioField label="URL slug (optional, generated when blank)" htmlFor="mt-new-slug">
            <input id="mt-new-slug" name="slug" type="text" placeholder="e.g. ssc-gd-2026-full-mock-01" className={`${studioControl} font-mono`} />
          </StudioField>
          <StudioField label="Duration (minutes)" htmlFor="mt-new-duration">
            <input id="mt-new-duration" name="durationMinutes" type="number" defaultValue={60} className={studioControl} />
          </StudioField>
          <StudioField label="Medium (optional)" htmlFor="mt-new-medium">
            <select id="mt-new-medium" name="medium" defaultValue={""} className={studioControl} data-mock-medium-field="">
              <option value="">None — every language</option>
              <option value="en">English medium</option>
              <option value="hi">Hindi medium</option>
            </select>
            <span className="mt-1 block text-[12px] text-ink-500">{MEDIUM_HINT}</span>
          </StudioField>
          {/* MOCK-SAFETY-1: questions and marks come from the pattern's sections; a new mock is a draft */}
          <p data-mock-totals-note className="text-[12px] text-ink-500">
            Questions and marks come from the pattern&apos;s sections. The mock is created as a draft; publish it when every section has enough published questions.
          </p>
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <button type="button" className={studioQuietAction} onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className={`${studioQuietAction} border border-primary-700`} disabled={isCreating || !formPattern || formNoSections} aria-busy={isCreating}>
              {isCreating ? "Creating…" : "Create mock test"}
            </button>
          </div>
        </form>
      </StudioDrawer>

      <StudioDrawer open={!!editingMock} onClose={() => setEditingMock(null)} title={editingMock ? editingMock.title : "Mock test"} subtitle={editingMock ? `${editingMock.categoryName} · ${editingMock.patternName}` : undefined}>
        {editState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(editState))}</div>}
        {editingMock && (
          <div className="space-y-5">
            <section aria-label="Publishing" className="space-y-2 rounded-card border border-line p-3" data-mock-publish="">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusChip status={editingMock.isPublished ? "PUBLISHED" : "DRAFT"} />
                <span className="text-[13px] text-fg-secondary">
                  {editingMock.attemptsCount} attempt{editingMock.attemptsCount === 1 ? "" : "s"} · updated {shortDate(editingMock.updatedAt)}
                </span>
              </div>
              <ReadinessBar {...filled(editingMock)} label={`${filled(editingMock).filled} of ${filled(editingMock).needed} questions`} />
              {confirmPublish ? (
                <InlineConfirm
                  question={`${editingMock.isPublished ? "Unpublish" : "Publish"} "${editingMock.title}"?`}
                  detail={editingMock.isPublished ? "Students will no longer see it." : "It is built from the published questions of each section; publishing is refused if a section is short."}
                  confirmLabel={editingMock.isPublished ? "Unpublish" : "Publish"}
                  busy={isToggling}
                  onConfirm={() => togglePublish(editingMock)}
                  onCancel={() => setConfirmPublish(false)}
                />
              ) : (
                <button type="button" onClick={() => setConfirmPublish(true)} disabled={isToggling} className={`${studioQuietAction} border border-primary-700`}>
                  {editingMock.isPublished ? "Unpublish…" : "Publish…"}
                </button>
              )}
            </section>
            <form action={editAction} className="space-y-4">
              <input type="hidden" name="id" value={editingMock.id} />
              <StudioField label="Title" htmlFor="mt-edit-title">
                <input id="mt-edit-title" name="title" type="text" defaultValue={editingMock.title} className={studioControl} required />
              </StudioField>
              <StudioField label="URL slug" htmlFor="mt-edit-slug">
                <input id="mt-edit-slug" name="slug" type="text" defaultValue={editingMock.slug} className={`${studioControl} font-mono`} required />
              </StudioField>
              <StudioField label="Duration (minutes)" htmlFor="mt-edit-duration">
                <input id="mt-edit-duration" name="durationMinutes" type="number" defaultValue={editingMock.durationMinutes} className={studioControl} />
              </StudioField>
              <StudioField label="Medium (optional)" htmlFor="mt-edit-medium">
                <select id="mt-edit-medium" name="medium" defaultValue={editingMock.medium ?? ""} className={studioControl} data-mock-medium-field="">
                  <option value="">None — every language</option>
                  <option value="en">English medium</option>
                  <option value="hi">Hindi medium</option>
                </select>
                <span className="mt-1 block text-[12px] text-ink-500">{MEDIUM_HINT}</span>
              </StudioField>
              <p className="text-[12px] text-ink-500">
                {editingMock.totalQuestions} questions · {editingMock.totalMarks} marks (from the sections)
              </p>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" className={studioQuietAction} onClick={() => setEditingMock(null)}>
                  Cancel
                </button>
                <button type="submit" className={`${studioQuietAction} border border-primary-700`} disabled={isEditing} aria-busy={isEditing}>
                  {isEditing ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
            <nav aria-label={`${editingMock.title}: related`} className="flex flex-wrap gap-1 border-t border-line pt-2">
              <Link href={patternPageHref(editingMock.patternId)} className={studioQuietAction}>
                Open the pattern
              </Link>
              <Link href={`/mock-tests/${editingMock.id}/take`} target="_blank" className={studioQuietAction}>
                Preview the test player <span className="sr-only">(opens in a new tab)</span>
              </Link>
            </nav>
          </div>
        )}
      </StudioDrawer>
    </div>
  );
}
