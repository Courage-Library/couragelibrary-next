"use client";

import { actionErrorMessage } from "@/lib/actions/action-result";
import React, { useState, useActionState, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminSectionItem, AdminPatternItem } from "@/services/admin.service";
import { createSectionAction, updateSectionAction, deleteSectionAction } from "@/app/(site)/admin/actions";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { StatusChip } from "@/components/admin/status-chip";
import { Plus } from "lucide-react";
import { choiceLabel } from "@/lib/mocks/choice";
import { addQuestionsHref, CHOICE_GROUP_NOTE, patternReadiness } from "@/lib/admin/pattern-readiness";
import { ReadinessBar } from "@/components/admin/patterns/readiness-bar";
import { RowMenu } from "@/components/admin/patterns/row-menu";
import { InlineConfirm } from "@/components/admin/patterns/inline-confirm";

interface Props {
  pattern: AdminPatternItem;
  /** this pattern's sections, with their bank / published counts (getAdminSections) */
  sections: AdminSectionItem[];
  /** GAP2-1b: existing active SUBJECT nodes; sections never create taxonomy. */
  subjects: { id: string; name: string }[];
  /** mock tests (draft + published) on this pattern */
  mockCount: number;
}

/**
 * ADMIN-UX-12 (owner design 148) — one pattern's page (/admin/mock-tests/patterns/[id]): the pattern's name (H1), its
 * exam / stage / cycle, its facts, and its Sections table — section (+ master subject), questions, marks, a readiness
 * bar ("N short · M in bank" orange while short, green when ready — never red), the "English or Hindi" choice tag,
 * "Add questions" (Questions with the exam + the section's subject chosen) and a "⋯" menu (Edit / See questions /
 * Delete…, the delete confirmed IN the page). ONE primary: "Add section". The section forms and server actions are the
 * ones the retired Sections tab used (unchanged). The top-bar path stays the nav's (Tests / Mock tests / Patterns) until
 * ADMIN-UX-8's page-provided last-crumb label is on main (owner D2): then "<Exam> · <Pattern>". No in-page breadcrumbs.
 */
export function AdminPatternPage({ pattern, sections, subjects, mockCount }: Props) {
  const router = useRouter();
  const [createState, createAction, isCreating] = useActionState(createSectionAction, null);
  const [editState, editAction, isEditing] = useActionState(updateSectionAction, null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingSection, setEditingSection] = useState<AdminSectionItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (createState?.message && !createState?.error) {
      setAddOpen(false);
      router.refresh();
    }
  }, [createState, router]);
  useEffect(() => {
    if (editState?.message && !editState?.error) {
      setEditingSection(null);
      router.refresh();
    }
  }, [editState, router]);

  // MOCK-SAFETY-1 / SECTION-CARDS: "Enough" = PUBLISHED questions a mock can draw (the build check's rule), never the bank
  const ready = (s: AdminSectionItem) => (s.questionsPublished || 0) >= s.questionCount;
  const overall = patternReadiness(sections);

  // ADMIN-UX-12: runs only from the row's in-page confirm step (no browser dialog)
  const remove = (sec: AdminSectionItem) => {
    startTransition(async () => {
      const res = await deleteSectionAction(sec.id);
      setDeletingId(null);
      if (res.error) setActionFeedback({ type: "error", text: actionErrorMessage(res) });
      if (res.message) {
        setActionFeedback({ type: "success", text: res.message });
        router.refresh();
      }
    });
  };

  const feedback = (kind: "success" | "error", text: string) => (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded-card border px-4 py-3 text-[13px] ${kind === "success" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>
      {text}
    </p>
  );
  const facts = [
    `${pattern.totalQuestions} questions`,
    `${pattern.totalMarks} marks`,
    `${pattern.durationMinutes} min`,
    pattern.negativeMarkValue > 0 ? `−${pattern.negativeMarkValue} per wrong answer` : "No negative marking",
    `${sections.length} section${sections.length === 1 ? "" : "s"}`,
    // PASSAGE-GROUPS P2a: read-only in P2a (owner §9 answer 5); 0 = no reading / cloze sets
    ...(pattern.maxPassageSets == null ? [] : [pattern.maxPassageSets === 0 ? "No passage sets" : `Up to ${pattern.maxPassageSets} passage set${pattern.maxPassageSets === 1 ? "" : "s"} per section`]),
  ];
  const seeQuestionsHref = (sec: AdminSectionItem) => `/admin/questions?section=${encodeURIComponent(sec.name)}${pattern.categorySlug ? `&category=${pattern.categorySlug}` : ""}&pattern=${pattern.id}`;

  return (
    <div className="space-y-4 pb-8" data-pattern-page="">
      <StudioPageHeader
        title={pattern.name}
        meta={<StatusChip status={pattern.isActive ? "ACTIVE" : "INACTIVE"} />}
        description={[pattern.categoryName, pattern.tierName, pattern.cycleYear ? `${pattern.cycleYear} cycle` : null].filter(Boolean).join(" · ")}
        primary={
          <button type="button" className={studioPrimaryAction} onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="size-4" /> Add section
          </button>
        }
      />

      <ul className="flex flex-wrap gap-2" aria-label="Pattern facts" data-pattern-facts="">
        {facts.map((f) => (
          <li key={f} className="rounded-badge border border-line bg-surface px-2.5 py-1 text-[13px] font-semibold text-fg">
            {f}
          </li>
        ))}
      </ul>

      {createState?.message && !createState?.error && feedback("success", createState.message)}
      {editState?.message && !editState?.error && feedback("success", editState.message)}
      {actionFeedback && feedback(actionFeedback.type, actionFeedback.text)}

      <StudioPanel className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-[16px] font-bold text-fg">Sections</h2>
          {sections.length > 0 && (
            <ReadinessBar
              className="w-full max-w-xs"
              filled={overall.filled}
              needed={overall.needed}
              tone={overall.tone}
              label={overall.ready ? `Ready for a mock test · ${overall.filled} of ${overall.needed}` : `${overall.filled} of ${overall.needed} questions published`}
              note={overall.hasChoiceGroup ? CHOICE_GROUP_NOTE : undefined}
            />
          )}
        </div>
        {sections.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-fg-secondary" data-pattern-no-sections="">
            No sections yet. Add the sections of this pattern: each one sets how many questions it needs and their marks.
          </p>
        ) : (
          <table className="w-full text-left text-[13px] max-md:block" data-sections-table="">
            <caption className="sr-only">Sections of {pattern.name}</caption>
            <thead className="max-md:hidden">
              <tr className="border-b border-line text-caption font-medium text-cl-slate">
                <th scope="col" className="px-4 py-3">Section</th>
                <th scope="col" className="px-4 py-3 text-right">Questions</th>
                <th scope="col" className="px-4 py-3">Marks</th>
                <th scope="col" className="px-4 py-3">Readiness</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {sections.map((sec) => {
                const ok = ready(sec);
                const short = sec.questionCount - (sec.questionsPublished || 0);
                const totalMarks = Number((sec.questionCount * sec.marksPerQuestion).toFixed(2));
                const group = sec.choiceGroup ? sections.filter((x) => x.choiceGroup === sec.choiceGroup).map((x) => x.name) : [];
                return (
                  <React.Fragment key={sec.id}>
                    <tr className="border-b border-line last:border-b-0 max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3" data-section-row="">
                      <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                        <span className="block font-semibold text-fg">{sec.name}</span>
                        {sec.subjectName && sec.subjectName !== sec.name ? (
                          <span className="block text-[12px] text-fg-secondary">Master subject: {sec.subjectName}</span>
                        ) : null}
                        {sec.choiceGroup ? (
                          <span data-section-choice-group={sec.choiceGroup} className="mt-1 inline-flex rounded-badge border border-accent-200 bg-accent-50 px-2 py-0.5 text-[12px] font-semibold text-accent-800">
                            {choiceLabel(group)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right align-top tabular-nums max-md:p-0 max-md:text-left">
                        <span className="md:hidden">Questions </span>
                        {sec.questionCount}
                      </td>
                      <td className="px-4 py-3 align-top text-fg max-md:p-0">
                        {sec.marksPerQuestion} each · {totalMarks}
                        {sec.negativeMark > 0 ? <span className="block text-[12px] text-fg-secondary">−{sec.negativeMark} wrong</span> : null}
                      </td>
                      <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0" data-section-counts="">
                        <ReadinessBar
                          filled={Math.min(sec.questionsPublished || 0, sec.questionCount)}
                          needed={sec.questionCount}
                          tone={ok ? "ready" : "short"}
                          label={ok ? `Ready · ${sec.questionsInBank || 0} in bank` : `${short} short · ${sec.questionsInBank || 0} in bank`}
                        />
                        <span className="mt-0.5 block text-[12px] text-fg-secondary">
                          {sec.questionsPublished || 0} of {sec.questionCount} published
                        </span>
                      </td>
                      <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                        <div className="flex items-center gap-1 md:justify-end">
                          <Link href={addQuestionsHref(pattern.categoryId, sec.subjectId, sec.subjectName)} className={studioQuietAction} data-add-questions="">
                            Add questions
                          </Link>
                          <RowMenu
                            label={`More actions for ${sec.name}`}
                            items={[
                              { label: "Edit", onSelect: () => setEditingSection(sec) },
                              { label: "See questions", onSelect: () => router.push(seeQuestionsHref(sec)) },
                              { label: "Delete…", danger: true, onSelect: () => setDeletingId(sec.id) },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                    {deletingId === sec.id ? (
                      <tr className="max-md:block">
                        <td colSpan={5} className="px-4 pb-3 max-md:block">
                          <InlineConfirm
                            danger
                            question={`Delete section "${sec.name}"?`}
                            detail="This removes its rule from the pattern. Its questions stay in the bank."
                            confirmLabel="Delete"
                            busy={isPending}
                            onConfirm={() => remove(sec)}
                            onCancel={() => setDeletingId(null)}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </StudioPanel>

      <nav aria-label={`${pattern.name}: related`} className="flex flex-wrap gap-1" data-pattern-links="">
        <Link href={`/admin/mock-tests?pattern=${pattern.id}&category=${pattern.categorySlug}`} className={studioQuietAction}>
          Mock tests on this pattern · {mockCount}
        </Link>
        {/* ADMIN-UX-5 (D2): the daily program lives in Tests › Test types (same ?category=<exam slug>); ADMIN-UX-16 (D6): link text "Test types" */}
        <Link href={`/admin/mock-tests/programs?category=${pattern.categorySlug}`} className={studioQuietAction}>
          Test types
        </Link>
      </nav>

      <StudioDrawer open={addOpen} onClose={() => setAddOpen(false)} title="Add section" subtitle={`A section of ${pattern.name}, linked to an existing subject of the master tree.`}>
        {createState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(createState))}</div>}
        <form action={createAction} className="space-y-4">
          <input type="hidden" name="patternId" value={pattern.id} />
          <StudioField label="Subject" htmlFor="sc-new-subject">
            <select id="sc-new-subject" name="subjectId" defaultValue="" className={studioControl} required>
              <option value="">Choose a subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </StudioField>
          <p className="-mt-2 text-[12px] text-fg-secondary">
            Missing a subject? Add it in the{" "}
            <Link href="/admin/master-tree" className="font-semibold text-link underline">
              Master tree
            </Link>
            .
          </p>
          <StudioField label="Section name" htmlFor="sc-new-name">
            <input id="sc-new-name" name="name" type="text" placeholder="e.g. General Intelligence and Reasoning" className={studioControl} required />
          </StudioField>
          <div className="grid grid-cols-2 gap-3">
            <StudioField label="Questions required" htmlFor="sc-new-count">
              <input id="sc-new-count" name="questionCount" type="number" min={1} defaultValue={25} className={studioControl} required />
            </StudioField>
            <StudioField label="Marks per question" htmlFor="sc-new-marks">
              <input id="sc-new-marks" name="marksPerQuestion" type="number" step="0.01" min={0.1} defaultValue={2.0} className={studioControl} required />
            </StudioField>
          </div>
          <StudioField label="Negative mark per wrong answer" htmlFor="sc-new-negative">
            <input id="sc-new-negative" name="negativeMark" type="number" step="0.01" defaultValue={0.5} className={studioControl} />
          </StudioField>
          <StudioField label="Choice group (optional)" htmlFor="sc-new-group">
            <input id="sc-new-group" name="choiceGroup" type="text" maxLength={40} placeholder="e.g. language" aria-describedby="sc-group-hint" className={studioControl} />
          </StudioField>
          <p id="sc-group-hint" className="-mt-2 text-[12px] text-fg-secondary">
            Sections of one pattern with the same key are alternatives: the candidate takes ONE (e.g. two alternative language sections). Give them equal questions and marks. Locked once a mock of the pattern is published.
          </p>
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <button type="button" className={studioQuietAction} onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className={`${studioQuietAction} border border-primary-700`} disabled={isCreating} aria-busy={isCreating}>
              {isCreating ? "Saving…" : "Add section"}
            </button>
          </div>
        </form>
      </StudioDrawer>

      <StudioDrawer open={!!editingSection} onClose={() => setEditingSection(null)} title={editingSection ? `Edit ${editingSection.name}` : "Edit section"}>
        {editState?.error && <div className="mb-3">{feedback("error", actionErrorMessage(editState))}</div>}
        {editingSection && (
          <form action={editAction} className="space-y-4">
            <input type="hidden" name="id" value={editingSection.id} />
            <StudioField label="Section name (official — students see this)" htmlFor="sc-edit-name">
              <input id="sc-edit-name" name="name" type="text" maxLength={120} defaultValue={editingSection.name} aria-describedby="sc-edit-name-hint" className={studioControl} required />
            </StudioField>
            <p id="sc-edit-name-hint" className="-mt-2 text-[13px] text-fg-secondary">
              {editingSection.subjectName ? `Linked to the master subject ${editingSection.subjectName}: lessons and questions come from it. ` : ""}
              Renaming changes only the name students see on this exam; the master subject stays the same.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <StudioField label="Questions required" htmlFor="sc-edit-count">
                <input id="sc-edit-count" name="questionCount" type="number" min={1} defaultValue={editingSection.questionCount} className={studioControl} required />
              </StudioField>
              <StudioField label="Marks per question" htmlFor="sc-edit-marks">
                <input id="sc-edit-marks" name="marksPerQuestion" type="number" step="0.25" min={0.25} defaultValue={editingSection.marksPerQuestion} className={studioControl} required />
              </StudioField>
            </div>
            <StudioField label="Negative mark per wrong answer" htmlFor="sc-edit-negative">
              <input id="sc-edit-negative" name="negativeMark" type="number" step="0.01" defaultValue={editingSection.negativeMark} className={studioControl} />
            </StudioField>
            <StudioField label="Choice group (optional)" htmlFor="sc-edit-group">
              <input id="sc-edit-group" name="choiceGroup" type="text" maxLength={40} defaultValue={editingSection.choiceGroup ?? ""} placeholder="e.g. language" aria-describedby="sc-edit-group-hint" className={studioControl} />
            </StudioField>
            <p id="sc-edit-group-hint" className="-mt-2 text-[13px] text-fg-secondary">
              Sections of this pattern with the same key are alternatives: the candidate takes ONE. Empty = a normal section. Refused once a mock of the pattern is published.
            </p>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button type="button" className={studioQuietAction} onClick={() => setEditingSection(null)}>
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
