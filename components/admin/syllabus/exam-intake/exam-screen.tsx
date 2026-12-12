"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { publishReadiness, type SubjectRow } from "@/lib/syllabus/exam-intake-view";
import type { ExamScreen } from "@/services/syllabus/exam-intake.service";
import type { SyllabusValidationReport } from "@/types/syllabus";
import { publishSyllabusVersionAction, validateSyllabusVersionAction } from "@/app/(site)/admin/syllabus/actions";
import { Chip, btn, btnGhost, btnPrimary, card, crumbLink } from "./ui";

/**
 * EXAM-INTAKE-1 E2 screen 2 (mockup v4.1): one exam. The cycle + tier is an EXISTING pattern (Mock Tests › Patterns);
 * the pattern is shown read-only; the subjects are the pattern's sections. Publish = the existing validate + publish.
 * Nothing on this screen enters or stores exam data.
 */
export function ExamScreenView({ screen, loadError }: { screen: ExamScreen | null; loadError: string | null }) {
  const router = useRouter();
  if (!screen) {
    return (
      <div className="flex flex-col gap-4 font-sans text-fg">
        <Crumb />
        <p role="alert" className="text-body text-danger-700">{loadError ?? "Could not load the exam."}</p>
      </div>
    );
  }
  const sel = screen.selected;
  const label = (p: { cycleYear: number; tierName: string | null }) => `${p.cycleYear}${p.tierName ? ` · ${p.tierName}` : ""}`;

  return (
    <div className="flex flex-col gap-6 font-sans text-fg" data-exam-screen="">
      <Crumb exam={screen.exam} />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight">
            {screen.exam.title} {sel && <span className="font-light text-fg-secondary">{sel.pattern.cycleYear}</span>}
          </h1>
          <p className="mt-1 text-body-sm text-fg-secondary">
            {sel?.published ? `Published · v${sel.published.versionNumber}. ` : ""}
            {sel?.draft ? "Draft open. Students see nothing until you publish." : sel?.published ? "Students see the published version." : sel ? "Not started." : "Add a pattern first: the subjects come from it."}
          </p>
          {screen.patterns.length > 0 && (
            <label className="mt-3 flex items-center gap-2 text-body-sm font-semibold" htmlFor="exam-pattern">
              Cycle and tier
              <select
                id="exam-pattern"
                data-exam-pattern-select=""
                className="focus-ring h-11 rounded-control border border-line-control bg-surface px-3 text-body font-normal"
                value={sel?.pattern.id ?? ""}
                onChange={(e) => router.push(`/admin/syllabus/exams/${screen.exam.id}?pattern=${e.target.value}`)}
              >
                {screen.patterns.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p)}
                    {p.isActive ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {sel && <PublishBox sel={sel} />}
      </header>

      {!sel ? (
        <section className={card} data-exam-no-pattern="">
          <h2 className="text-[19px] font-semibold">No pattern yet</h2>
          <p className="mt-2 text-body-sm text-fg-secondary">
            The subjects come from the exam&apos;s pattern. Add a pattern for this exam in Mock Tests › Patterns and choose its cycle
            {screen.cyclesWithoutPattern.length ? ` (${screen.cyclesWithoutPattern.map((c) => c.year).join(", ")})` : ""}; then come back here.
          </p>
          <Link href="/admin/mock-tests/patterns" className={`${btnGhost} mt-2`}>
            Edit in Mock Tests › Patterns
          </Link>
        </section>
      ) : (
        <>
          {sel.blockingDraft && (
            <p role="alert" className="rounded-card border border-warning-200 bg-warning-50 p-4 text-body-sm" data-exam-blocking-draft="">
              An older draft (v{sel.blockingDraft.versionNumber}) of this cycle and tier was made with the previous tools. Archive it first in{" "}
              <Link className="text-link underline" href={`/admin/syllabus/${sel.blockingDraft.id}`}>
                the full editor
              </Link>
              , then add subjects here.
            </p>
          )}
          <section className={card} data-exam-setup="">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[19px] font-semibold">From your exam setup</h2>
              <Link href="/admin/mock-tests/patterns" className={btnGhost} data-exam-edit-link="">
                Edit in Mock Tests › Patterns
              </Link>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-body-sm text-fg-secondary">
              <span>
                {sel.pattern.name}:{" "}
                <b className="font-semibold text-fg">
                  {[sel.pattern.totalQuestions !== null && `${sel.pattern.totalQuestions} questions`, sel.pattern.totalMarks !== null && `${sel.pattern.totalMarks} marks`, sel.pattern.durationMinutes !== null && `${sel.pattern.durationMinutes} min`]
                    .filter(Boolean)
                    .join(" · ") || "no totals yet"}
                </b>
              </span>
              <span>
                Negative marking <b className="font-semibold text-fg">{sel.pattern.negativeMarkValue !== null && sel.pattern.negativeMarkValue > 0 ? sel.pattern.negativeMarkValue : "none"}</b>
              </span>
              {sel.stages.length > 0 && (
                <span>
                  Stages <b className="font-semibold text-fg">{sel.stages.join(" → ")}</b>
                </span>
              )}
            </div>
            <p className="mt-2 text-body-sm text-fg-secondary">Read-only here. It comes from the exam you already set up; nothing is entered twice.</p>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[19px] font-semibold">Subjects</h2>
            <span className="text-body-sm tabular-nums text-fg-secondary">
              {sel.subjects.filter((s) => s.status === "ADDED").length} of {sel.subjects.length} added
            </span>
          </div>
          {sel.subjects.length === 0 ? (
            <p className="text-body-sm text-fg-secondary">The pattern has no sections yet. Add them in Mock Tests › Patterns.</p>
          ) : (
            <SubjectTable examId={screen.exam.id} patternId={sel.pattern.id} rows={sel.subjects} draftId={sel.draft?.id ?? null} blocked={Boolean(sel.blockingDraft)} />
          )}

          <ReadinessCard sel={sel} />
        </>
      )}

      <details className="rounded-card border border-dashed border-line p-4" data-exam-history="">
        <summary className="cursor-pointer text-body-sm font-semibold">Versions and history</summary>
        <p className="mt-2 text-body-sm text-fg-secondary">Earlier, archived and draft versions open in the full editor (archive lives there, with a confirmation step).</p>
        <ul className="mt-2 flex flex-col gap-1 text-body-sm">
          {screen.history.map((v) => (
            <li key={v.id}>
              <Link className="text-link underline-offset-2 hover:underline" href={`/admin/syllabus/${v.id}`}>
                v{v.versionNumber}
              </Link>{" "}
              · {v.status.toLowerCase()} · {v.cycleYear ?? "no cycle"}
              {v.tier ? ` · ${v.tier}` : ""}
              {v.examIntake ? " · exam by exam" : ""}
            </li>
          ))}
          {screen.history.length === 0 && <li className="text-fg-secondary">No versions yet.</li>}
        </ul>
        {screen.oldIntakes.length > 0 && (
          <>
            <p className="mt-3 text-body-sm font-semibold">Old intakes (read-only)</p>
            <ul className="mt-1 flex flex-col gap-1 text-body-sm">
              {screen.oldIntakes.map((s) => (
                <li key={s.id}>
                  <Link className="text-link underline-offset-2 hover:underline" href={`/admin/syllabus/intake/${s.id}`}>
                    {new Date(s.createdAt).toLocaleDateString("en-IN")}
                  </Link>{" "}
                  · {s.status.toLowerCase()}
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
    </div>
  );
}

/** ADMIN-UX-2 fixes (decision 134): the path is in the top bar; this back link only adds the exam (its syllabus page) */
function Crumb({ exam }: { exam?: { id: string; title: string } }) {
  return (
    <Link className={`${crumbLink} inline-flex min-h-12 w-fit items-center text-body-sm font-semibold`} href={exam ? `/admin/syllabus?exam=${exam.id}` : "/admin/syllabus"} data-back-link="">
      ← {exam ? `${exam.title} syllabus` : "Syllabus"}
    </Link>
  );
}

function SubjectTable({ examId, patternId, rows, draftId, blocked }: { examId: string; patternId: string; rows: SubjectRow[]; draftId: string | null; blocked: boolean }) {
  const addHref = (s: SubjectRow) => `/admin/syllabus/exams/${examId}/add?pattern=${patternId}&subject=${s.subjectId}`;
  return (
    <div className="overflow-x-auto rounded-card border border-line" data-exam-subjects="">
      <table className="w-full min-w-[620px] border-collapse text-body-sm">
        <thead>
          <tr className="bg-ink-50 text-left text-[12px] uppercase tracking-[.04em] text-fg-secondary">
            <th className="px-4 py-3 font-semibold">Subject</th>
            <th className="px-4 py-3 font-semibold">Status</th>
            <th className="px-4 py-3 font-semibold">Reused</th>
            <th className="px-4 py-3 font-semibold">New to master</th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.subjectId} className="border-t border-line" data-subject-row={s.status}>
              <td className="px-4 py-3">
                <b className="font-semibold">{s.name}</b>
                {s.questions !== null && <div className="text-fg-secondary">{s.questions} questions</div>}
                {s.choiceLabel ? (
                  <div className="text-fg-secondary" data-subject-choice="">
                    Choose one: {s.choiceLabel}
                  </div>
                ) : null}
              </td>
              <td className="px-4 py-3">
                <Chip tone={s.status === "ADDED" ? "green" : s.status === "NOT_ADDED" || s.status === "NEEDS_HINDI" ? "muted" : "amber"}>{s.label}</Chip>
              </td>
              <td className="px-4 py-3 tabular-nums">{s.counts ? s.counts.reused : "—"}</td>
              <td className="px-4 py-3 tabular-nums">{s.counts ? s.counts.newToMaster : "—"}</td>
              <td className="px-4 py-3 text-right">
                <div className="flex flex-wrap justify-end gap-1">
                  {s.actions.includes("REVIEW") && s.openReview && (
                    <Link className={btnPrimary} href={`/admin/syllabus/exams/${examId}/review/${s.openReview.sessionId}`}>
                      Review
                    </Link>
                  )}
                  {s.actions.includes("VIEW") && draftId && (
                    <Link className={btnGhost} href={`/admin/syllabus/${draftId}`}>
                      View
                    </Link>
                  )}
                  {s.actions.includes("UPDATE") && !blocked && (
                    <Link className={btnGhost} href={addHref(s)}>
                      Update
                    </Link>
                  )}
                  {s.actions.includes("ADD") &&
                    (blocked ? (
                      <span className={`${btn} opacity-50`} aria-disabled="true">
                        Add
                      </span>
                    ) : (
                      <Link className={btnPrimary} href={addHref(s)}>
                        Add
                      </Link>
                    ))}
                  {s.status === "NEEDS_HINDI" && <span className="text-fg-secondary">TAXONOMY-HINDI-1 first</span>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReadinessCard({ sel }: { sel: NonNullable<ExamScreen["selected"]> }) {
  const r = publishReadiness(sel.subjects, { exists: Boolean(sel.draft) }, { ...sel.sums, paperQuestions: sel.pattern.totalQuestions, paperMarks: sel.pattern.totalMarks });
  return (
    <section className={card} data-exam-readiness="">
      <h3 className="text-[15px] font-semibold">Before you publish</h3>
      <ul className="mt-2 flex flex-col gap-1.5 text-body-sm">
        {r.checks.map((c) => (
          <li key={c.key} className={c.ok ? "text-success-800" : "text-fg-secondary"}>
            <span aria-hidden="true">{c.ok ? "✓ " : "○ "}</span>
            {c.text}
          </li>
        ))}
        <li className="text-fg-secondary">○ No empty topic or subtopic (checked by Publish)</li>
      </ul>
    </section>
  );
}

function PublishBox({ sel }: { sel: NonNullable<ExamScreen["selected"]> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [report, setReport] = useState<SyllabusValidationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsTyped, setNeedsTyped] = useState(false);
  const [typed, setTyped] = useState("");
  const readiness = publishReadiness(sel.subjects, { exists: Boolean(sel.draft) }, { ...sel.sums, paperQuestions: sel.pattern.totalQuestions, paperMarks: sel.pattern.totalMarks });
  const draftId = sel.draft?.id ?? null;
  const publish = () =>
    draftId &&
    start(async () => {
      setError(null);
      const v = await validateSyllabusVersionAction(draftId);
      if (!("ok" in v) || v.ok !== true || !("report" in v)) return setError(actionErrorMessage(v));
      setReport(v.report);
      if (!v.report.ok) return;
      const p = await publishSyllabusVersionAction(draftId, { confirm: typed.trim() || undefined });
      if ("ok" in p && p.ok === true) {
        setNeedsTyped(false);
        router.refresh();
        return;
      }
      const msg = actionErrorMessage(p);
      if (/Type .+ to publish/.test(msg)) setNeedsTyped(true);
      setError(msg);
    });
  return (
    <div className="flex max-w-md flex-col items-end gap-2" data-exam-publish="">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {sel.draft ? <Chip tone="amber">Draft · v{sel.draft.versionNumber}</Chip> : sel.published ? <Chip tone="green">Published · v{sel.published.versionNumber}</Chip> : <Chip tone="muted">Not started</Chip>}
        <button type="button" className={btnPrimary} disabled={!readiness.ready || pending || !draftId} onClick={publish} data-exam-publish-button="">
          {pending ? "Checking…" : readiness.ready ? "Publish" : `Publish · ${readiness.left} subject${readiness.left === 1 ? "" : "s"} left`}
        </button>
      </div>
      {needsTyped && (
        <label className="flex items-center gap-2 text-body-sm" htmlFor="exam-publish-typed">
          Confirmation
          <input id="exam-publish-typed" value={typed} onChange={(e) => setTyped(e.target.value)} className="focus-ring h-10 rounded-control border border-line-control bg-surface px-2" />
        </label>
      )}
      {error && (
        <p role="alert" className="text-right text-body-sm text-danger-700">
          {error}
        </p>
      )}
      {report && !report.ok && (
        <div role="alert" className="w-full rounded-card border border-danger-200 bg-danger-50 p-3 text-body-sm">
          <p className="font-semibold">Fix these before publishing ({report.error_count})</p>
          <ul className="mt-1 list-disc pl-5">
            {report.errors.slice(0, 8).map((e, i) => (
              <li key={i}>{e.message}</li>
            ))}
          </ul>
          {draftId && (
            <Link className="mt-1 inline-block text-link underline" href={`/admin/syllabus/${draftId}`}>
              Open in the full editor
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
