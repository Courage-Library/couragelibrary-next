"use client";

import { actionErrorMessage } from "@/lib/actions/action-result";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { copySourcesFor } from "@/lib/admin/pattern-form";
import React, { useState, useMemo, useActionState, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminPatternItem, AdminCategoryItem } from "@/services/admin.service";
import { createPatternAction, updatePatternAction, togglePatternStatusAction, deletePatternAction } from "@/app/(site)/admin/actions";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioEmpty, StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { StatusChip } from "@/components/admin/status-chip";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { CHOICE_GROUP_NOTE, patternPageHref, type PatternReadiness } from "@/lib/admin/pattern-readiness";
import { ReadinessBar } from "@/components/admin/patterns/readiness-bar";
import { RowMenu } from "@/components/admin/patterns/row-menu";
import { InlineConfirm } from "@/components/admin/patterns/inline-confirm";

/** EXAM-INTAKE-1 E2: an exam cycle a new pattern can be attached to */
export interface PatternCycleOption {
  id: string;
  examId: string;
  year: number;
  status: string | null;
}

interface Props {
  patterns: AdminPatternItem[];
  /** ADMIN-UX-12: pattern id → readiness (from getAdminSections, one read for the list); a pattern with no sections is absent */
  readiness?: Record<string, PatternReadiness>;
  categories: AdminCategoryItem[];
  /** ADMIN-UX-5 (decision 137): the shared picker's list — the same exams as `categories`, grouped; internal (QA) hidden */
  pickerExams: PickerExam[];
  cycles?: PatternCycleOption[];
  currentCategory?: string;
  /** ADMIN-UX-2 fixes: open "New pattern" at once, with this exam / cycle chosen (ids checked by the page) */
  prefill?: { examId: string | null; cycleId: string | null } | null;
  /** a server-checked relative /admin/ path to go back to after a successful create */
  returnTo?: string | null;
}

const PAGE_SIZE = 8;

/**
 * ADMIN-UX-12 (owner design 148) — Patterns: "Pattern from AI" (secondary) + ONE primary ("New pattern"); the shared exam
 * picker + search (no counter boxes, no Categories link). One row per pattern: name + cycle, its facts, sections count,
 * a readiness bar (published / needed — orange while short, green when ready, never red), status, Open (the pattern's
 * page, where its sections live) and a "⋯" menu: Edit / Make inactive… / Delete… — each risky step confirmed IN the
 * page (no browser dialog). Delete is offered only where it is allowed today (no mock test on the pattern); the server
 * still checks (deletePatternAction). Inactive patterns are listed too (PATTERN-INACTIVE-LIST).
 */
export function AdminPatternsManager({ patterns, readiness = {}, categories, pickerExams, cycles = [], currentCategory, prefill = null, returnTo = null }: Props) {
  const router = useRouter();
  const [createState, createAction, isCreating] = useActionState(createPatternAction, null);
  const [editState, editAction, isEditing] = useActionState(updatePatternAction, null);
  const [addOpen, setAddOpen] = useState(Boolean(prefill));
  const [editingPattern, setEditingPattern] = useState<AdminPatternItem | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(currentCategory || "ALL");
  // ADMIN-UX-12: the in-page confirm step of ONE row (make inactive / active, delete)
  const [confirming, setConfirming] = useState<{ id: string; kind: "toggle" | "delete" } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  // a successful save closes its drawer
  useEffect(() => {
    if (createState?.message && !createState?.error) {
      setAddOpen(false);
      if (returnTo) router.push(returnTo);
    }
  }, [createState, returnTo, router]);
  useEffect(() => {
    if (editState?.message && !editState?.error) setEditingPattern(null);
  }, [editState]);

  const activeCategoryObj = useMemo(() => {
    if (!currentCategory || currentCategory === "ALL") return null;
    return categories.find((c) => c.slug === currentCategory || c.id === currentCategory) ?? null;
  }, [categories, currentCategory]);
  // EXAM-INTAKE-1 E2: the new pattern's exam drives its cycle choice (a pattern belongs to one cycle + tier)
  const [newExamId, setNewExamId] = useState(prefill?.examId || (activeCategoryObj ? activeCategoryObj.id : pickerExams[0]?.id || categories[0]?.id || ""));
  const newExamCycles = useMemo(() => cycles.filter((c) => c.examId === newExamId), [cycles, newExamId]);
  // PATTERN-INTAKE-1 P0: the new pattern's fields start EMPTY (no other exam's values); "Copy from" offers only this
  // exam's own existing patterns. Changing the exam clears the fields.
  const BLANK = { tierName: "", totalQuestions: "", totalMarks: "", durationMinutes: "", negativeMarkValue: "" };
  const [newFields, setNewFields] = useState<typeof BLANK>(BLANK);
  const copySources = useMemo(() => copySourcesFor(patterns, newExamId), [patterns, newExamId]);
  const chooseNewExam = (id: string) => {
    setNewExamId(id);
    setNewFields(BLANK);
  };
  const copyFrom = (patternId: string) => {
    const p = copySources.find((x) => x.id === patternId);
    if (!p) return;
    setNewFields({ tierName: p.tierName || "", totalQuestions: String(p.totalQuestions), totalMarks: String(p.totalMarks), durationMinutes: String(p.durationMinutes), negativeMarkValue: String(p.negativeMarkValue) });
  };
  const setNewField = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement>) => setNewFields((f) => ({ ...f, [k]: e.target.value }));

  const inCategory = useMemo(
    () =>
      patterns.filter((p) => selectedCategory === "ALL" || p.categoryId === selectedCategory || p.categorySlug.toLowerCase() === selectedCategory.toLowerCase()),
    [patterns, selectedCategory]
  );
  const filteredPatterns = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    // PATTERN-INACTIVE-LIST: active AND inactive patterns are listed (the status tag tells them apart)
    return inCategory.filter((p) => {
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.categoryName.toLowerCase().includes(q) || Boolean(p.tierName && p.tierName.toLowerCase().includes(q));
    });
  }, [inCategory, searchQuery]);

  const totalItems = filteredPatterns.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const validPage = Math.min(currentPage, totalPages);
  const startIndex = (validPage - 1) * PAGE_SIZE;
  const paginatedPatterns = filteredPatterns.slice(startIndex, startIndex + PAGE_SIZE);

  const handleCategoryChange = (cat: string) => {
    setSelectedCategory(cat);
    setCurrentPage(1);
    router.push(cat === "ALL" ? "/admin/mock-tests/patterns" : `/admin/mock-tests/patterns?category=${cat}`);
  };

  // ADMIN-UX-12: both run only from the row's in-page confirm step (no browser dialog)
  const toggle = (pattern: AdminPatternItem) => {
    startTransition(async () => {
      const res = await togglePatternStatusAction(pattern.id, pattern.isActive);
      setConfirming(null);
      if (res.error) setActionFeedback({ type: "error", text: actionErrorMessage(res) });
      if (res.message) setActionFeedback({ type: "success", text: res.message });
    });
  };
  const remove = (pattern: AdminPatternItem) => {
    startTransition(async () => {
      const res = await deletePatternAction(pattern.id);
      setConfirming(null);
      if (res.error) setActionFeedback({ type: "error", text: actionErrorMessage(res) });
      if (res.message) setActionFeedback({ type: "success", text: res.message });
    });
  };
  /** Delete is offered only where it is allowed today: no mock test on the pattern (deletePatternAction checks again) */
  const canDelete = (pattern: AdminPatternItem) => pattern.mockTestsCount === 0;
  const feedback = (kind: "success" | "error", text: string) => (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded-card border px-4 py-3 text-[13px] ${kind === "success" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>
      {text}
    </p>
  );

  return (
    <div className="space-y-4 pb-8">
      <StudioPageHeader
        title="Patterns"
        description="The structure of each exam stage: questions, marks, duration and negative marking. Sections, questions and mock tests hang off a pattern."
        primary={
          <button type="button" className={studioPrimaryAction} onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="size-4" /> New pattern
          </button>
        }
        actions={
          <>
          {/* PATTERN-INTAKE-1 P2: the AI-assisted way (creates the patterns INACTIVE after a review); ADMIN-UX-12: the secondary action */}
          <Link href={currentCategory ? `/admin/mock-tests/patterns/from-ai?exam=${currentCategory}` : "/admin/mock-tests/patterns/from-ai"} className={`${studioQuietAction} border border-primary-700`} data-pattern-from-ai-link="">
            Pattern from AI
          </Link>
          </>
        }
      />

      {createState?.message && !createState?.error && feedback("success", createState.message)}
      {editState?.message && !editState?.error && feedback("success", editState.message)}
      {actionFeedback && feedback(actionFeedback.type, actionFeedback.text)}

      <StudioPanel>
        <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
          <StudioField label="Search" htmlFor="pt-search">
            <input
              id="pt-search"
              type="search"
              value={searchQuery}
              onChange={(e) => (setSearchQuery(e.target.value), setCurrentPage(1))}
              placeholder="Pattern, exam or tier"
              className={studioControl}
            />
          </StudioField>
          {/* ADMIN-UX-5 (decision 137): the shared exam picker — the same handler and URL (?category=<exam slug>, ALL = none) */}
          <div data-patterns-filter-picker="">
            <ExamPicker
              exams={pickerExams}
              valueKey="slug"
              allowAll={{ value: "ALL", label: "All exams" }}
              selectedId={selectedCategory === "ALL" ? "ALL" : (activeCategoryObj?.slug ?? selectedCategory)}
              onChange={handleCategoryChange}
            />
          </div>
        </div>
        <p className="mt-3 text-[13px] text-fg-secondary" aria-live="polite">
          {totalItems === 0 ? "No patterns match." : `Showing ${startIndex + 1}–${Math.min(startIndex + PAGE_SIZE, totalItems)} of ${totalItems} pattern${totalItems === 1 ? "" : "s"}.`}
        </p>
      </StudioPanel>

      {paginatedPatterns.length === 0 ? (
        patterns.length === 0 ? (
          <StudioEmpty title="No patterns yet" body="Create the first pattern for an exam category; sections and mock tests build on it." />
        ) : (
          <StudioEmpty title="No patterns match" body="Change the search or the exam." />
        )
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface" aria-label="Patterns">
          {paginatedPatterns.map((pattern) => {
            const r = readiness[pattern.id];
            const c = confirming?.id === pattern.id ? confirming.kind : null;
            return (
              <li key={pattern.id} className="px-4 py-3" data-pattern-row="">
                <div className="grid items-center gap-3 md:grid-cols-[minmax(0,2.2fr)_5.5rem_minmax(9rem,1.2fr)_6.5rem_auto]">
                  <div className="min-w-0">
                    <Link href={patternPageHref(pattern.id)} className="text-[15px] font-bold text-fg hover:underline">
                      {pattern.name}
                    </Link>
                    <p className="text-[12px] font-semibold text-fg-secondary">
                      {[pattern.categoryName, pattern.tierName, pattern.cycleYear ? `${pattern.cycleYear} cycle` : null].filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-1 text-[12px] text-fg-secondary">
                      {pattern.totalQuestions} questions · {pattern.totalMarks} marks · {pattern.durationMinutes} min ·{" "}
                      {pattern.negativeMarkValue > 0 ? `−${pattern.negativeMarkValue} per wrong answer` : "no negative marking"}
                    </p>
                  </div>
                  <p className="text-[13px] text-fg">
                    {pattern.sectionsCount} section{pattern.sectionsCount === 1 ? "" : "s"}
                  </p>
                  {r && r.sections > 0 ? (
                    <ReadinessBar filled={r.filled} needed={r.needed} tone={r.tone} label={r.ready ? `Ready · ${r.filled} of ${r.needed}` : `${r.filled} of ${r.needed} published`} note={r.hasChoiceGroup ? CHOICE_GROUP_NOTE : undefined} />
                  ) : (
                    <p className="text-[12px] font-semibold text-warning-800" data-readiness="short">
                      Add sections first
                    </p>
                  )}
                  <div>
                    <StatusChip status={pattern.isActive ? "ACTIVE" : "INACTIVE"} />
                  </div>
                  <div className="flex items-center gap-1 md:justify-end">
                    <Link href={patternPageHref(pattern.id)} className={studioQuietAction} aria-label={`Open ${pattern.name}`}>
                      Open
                    </Link>
                    <RowMenu
                      label={`More actions for ${pattern.name}`}
                      items={[
                        { label: "Edit", onSelect: () => setEditingPattern(pattern) },
                        { label: pattern.isActive ? "Make inactive…" : "Make active…", onSelect: () => setConfirming({ id: pattern.id, kind: "toggle" }) },
                        ...(canDelete(pattern) ? [{ label: "Delete…", danger: true, onSelect: () => setConfirming({ id: pattern.id, kind: "delete" }) }] : []),
                      ]}
                    />
                  </div>
                </div>
                {c === "toggle" ? (
                  <InlineConfirm
                    className="mt-3"
                    question={`Make "${pattern.name}" ${pattern.isActive ? "inactive" : "active"}?`}
                    detail={pattern.isActive ? "New mock tests cannot use it, and students stop seeing its sections. Nothing is deleted." : "New mock tests can use it, and students see its sections."}
                    confirmLabel={pattern.isActive ? "Make inactive" : "Make active"}
                    busy={isPending}
                    onConfirm={() => toggle(pattern)}
                    onCancel={() => setConfirming(null)}
                  />
                ) : c === "delete" ? (
                  <InlineConfirm
                    className="mt-3"
                    danger
                    question={`Delete "${pattern.name}"?`}
                    detail={pattern.sectionsCount > 0 ? `Its ${pattern.sectionsCount} section${pattern.sectionsCount === 1 ? "" : "s"} go with it. Questions stay in the bank. This cannot be undone.` : "This cannot be undone."}
                    confirmLabel="Delete"
                    busy={isPending}
                    onConfirm={() => remove(pattern)}
                    onCancel={() => setConfirming(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {totalPages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-1">
          <button type="button" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={validPage === 1} aria-label="Previous page" className="focus-ring inline-flex size-10 items-center justify-center rounded-control hover:bg-ink-100 disabled:opacity-40">
            <ChevronLeft aria-hidden="true" className="size-4" />
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setCurrentPage(n)}
              aria-current={n === validPage ? "page" : undefined}
              aria-label={`Page ${n}`}
              className={`focus-ring inline-flex size-10 items-center justify-center rounded-control text-[13px] font-semibold ${n === validPage ? "border border-primary-700 bg-primary-50 text-primary-800" : "text-fg hover:bg-ink-100"}`}
            >
              {n}
            </button>
          ))}
          <button type="button" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={validPage === totalPages} aria-label="Next page" className="focus-ring inline-flex size-10 items-center justify-center rounded-control hover:bg-ink-100 disabled:opacity-40">
            <ChevronRight aria-hidden="true" className="size-4" />
          </button>
        </nav>
      )}

      <StudioDrawer open={addOpen} onClose={() => setAddOpen(false)} title="New pattern" subtitle="Active patterns are available when you create mock tests.">
        {createState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(createState))}</div>}
        <form action={createAction} className="space-y-4">
          {/* ADMIN-UX-5 (decision 137): the shared exam picker — the same field (categoryId = the exam id) for createPatternAction */}
          <div data-pattern-new-picker="">
            <ExamPicker exams={pickerExams} name="categoryId" selectedId={newExamId} onChange={chooseNewExam} />
          </div>
          {newExamCycles.length > 0 ? (
            <StudioField label="Cycle" htmlFor="pt-new-cycle">
              <select key={newExamId} id="pt-new-cycle" name="cycleId" defaultValue={newExamCycles.find((c) => c.id === prefill?.cycleId)?.id ?? newExamCycles[0].id} className={studioControl} required data-pattern-cycle="">
                {newExamCycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.year}
                    {c.status ? ` (${c.status})` : ""}
                  </option>
                ))}
              </select>
            </StudioField>
          ) : (
            <p className="text-[13px] text-fg-secondary" data-pattern-no-cycle="">
              This exam has no cycle yet. Add one in{" "}
              <Link href="/admin/exams/cycles" className="focus-ring rounded-badge font-semibold text-link underline underline-offset-2">
                Exams › Cycles
              </Link>{" "}
              first.
            </p>
          )}
          {copySources.length > 0 && (
            <StudioField label="Copy from (optional)" htmlFor="pt-new-copy">
              <select key={`copy-${newExamId}`} id="pt-new-copy" defaultValue="" onChange={(e) => copyFrom(e.target.value)} className={studioControl} data-pattern-copy="">
                <option value="">Start empty</option>
                {copySources.map((p) => (
                  <option key={p.id} value={p.id}>
                    {`${p.categoryName}'s ${p.tierName || p.name}${p.cycleYear ? ` (${p.cycleYear})` : ""}`}
                  </option>
                ))}
              </select>
            </StudioField>
          )}
          <StudioField label="Pattern name" htmlFor="pt-new-name">
            <input id="pt-new-name" name="name" type="text" placeholder="e.g. Tier 1" className={studioControl} required />
          </StudioField>
          <StudioField label="Tier / exam stage" htmlFor="pt-new-tier">
            <input id="pt-new-tier" name="tierName" type="text" value={newFields.tierName} onChange={setNewField("tierName")} placeholder="e.g. Tier 1 (CBE)" className={studioControl} required />
          </StudioField>
          <div className="grid grid-cols-2 gap-3">
            <StudioField label="Total questions" htmlFor="pt-new-questions">
              <input id="pt-new-questions" name="totalQuestions" type="number" min={1} value={newFields.totalQuestions} onChange={setNewField("totalQuestions")} className={studioControl} required />
            </StudioField>
            <StudioField label="Total marks" htmlFor="pt-new-marks">
              <input id="pt-new-marks" name="totalMarks" type="number" min={0} step="0.01" value={newFields.totalMarks} onChange={setNewField("totalMarks")} className={studioControl} required />
            </StudioField>
            <StudioField label="Duration (minutes)" htmlFor="pt-new-duration">
              <input id="pt-new-duration" name="durationMinutes" type="number" min={1} value={newFields.durationMinutes} onChange={setNewField("durationMinutes")} className={studioControl} required />
            </StudioField>
            <StudioField label="Negative mark per wrong answer" htmlFor="pt-new-negative">
              <input id="pt-new-negative" name="negativeMarkValue" type="number" step="0.01" min={0} value={newFields.negativeMarkValue} onChange={setNewField("negativeMarkValue")} placeholder="0 = no negative marking" className={studioControl} required />
            </StudioField>
          </div>
          <label htmlFor="pt-new-active" className="flex items-center gap-2 text-[13px] text-fg">
            <input id="pt-new-active" type="checkbox" name="isActive" className="size-4" />
            Active (available when creating mock tests) — leave unticked until the pattern and its sections are checked
          </label>
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <button type="button" className={studioQuietAction} onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className={`${studioQuietAction} border border-primary-700`} disabled={isCreating} aria-busy={isCreating}>
              {isCreating ? "Creating…" : "Create pattern"}
            </button>
          </div>
        </form>
      </StudioDrawer>

      <StudioDrawer open={!!editingPattern} onClose={() => setEditingPattern(null)} title={editingPattern ? `Edit ${editingPattern.name}` : "Edit pattern"}>
        {editState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(editState))}</div>}
        {editingPattern && (
          <form action={editAction} className="space-y-4">
            <input type="hidden" name="id" value={editingPattern.id} />
            <StudioField label="Pattern name" htmlFor="pt-edit-name">
              <input id="pt-edit-name" name="name" type="text" defaultValue={editingPattern.name} className={studioControl} required />
            </StudioField>
            <StudioField label="Tier / exam stage" htmlFor="pt-edit-tier">
              <input id="pt-edit-tier" name="tierName" type="text" defaultValue={editingPattern.tierName || ""} className={studioControl} required />
            </StudioField>
            <div className="grid grid-cols-2 gap-3">
              <StudioField label="Duration (minutes)" htmlFor="pt-edit-duration">
                <input id="pt-edit-duration" name="durationMinutes" type="number" defaultValue={editingPattern.durationMinutes} className={studioControl} required />
              </StudioField>
              <StudioField label="Total questions" htmlFor="pt-edit-questions">
                <input id="pt-edit-questions" name="totalQuestions" type="number" defaultValue={editingPattern.totalQuestions} className={studioControl} required />
              </StudioField>
              <StudioField label="Total marks" htmlFor="pt-edit-marks">
                <input id="pt-edit-marks" name="totalMarks" type="number" defaultValue={editingPattern.totalMarks} className={studioControl} required />
              </StudioField>
              <StudioField label="Negative mark per wrong answer" htmlFor="pt-edit-negative">
                <input id="pt-edit-negative" name="negativeMarkValue" type="number" step="0.01" defaultValue={editingPattern.negativeMarkValue} className={studioControl} required />
              </StudioField>
            </div>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button type="button" className={studioQuietAction} onClick={() => setEditingPattern(null)}>
                Cancel
              </button>
              <button type="submit" className={`${studioQuietAction} border border-primary-700`} disabled={isEditing} aria-busy={isEditing}>
                {isEditing ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        )}
      </StudioDrawer>
    </div>
  );
}
