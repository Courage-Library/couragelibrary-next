"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { extractJson } from "@/lib/prompts/paste-extract";
import { checkPatternPaste, type CheckedPattern, type PatternIssue } from "@/lib/patterns/pattern-intake-contract";
import type { PatternIntakeScreen, PatternIntakeCreated } from "@/services/patterns/pattern-intake.service";
import { createPatternFromAiAction } from "@/app/(site)/admin/mock-tests/patterns/from-ai/actions";
import { Chip, btn, btnPrimary, card, crumbLink } from "@/components/admin/syllabus/exam-intake/ui";

/**
 * PATTERN-INTAKE-1 P2: "Pattern from AI". 1 choose the exam + cycle → 2 copy the prompt → 3 paste and check (live; the
 * server checks again) → 4 review every value (uncertain ones highlighted) → create the pattern(s) INACTIVE. The AI is
 * untrusted: nothing is created until the reviewer confirms the numbers against the notification.
 */
const NEG_LABEL = { none: "No negative marking", fixed: "Fixed", fractional: "Fractional" } as const;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

function Steps({ current }: { current: number }) {
  return (
    <ol className="flex list-none flex-wrap gap-2 p-0" aria-label="Progress">
      {["Exam and cycle", "Copy the prompt", "Paste and check", "Review and create"].map((s, i) => (
        <li
          key={s}
          aria-current={i === current ? "step" : undefined}
          className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-body-sm font-semibold ${i === current ? "bg-primary-50 text-primary-800" : "bg-ink-50 text-fg-secondary"}`}
        >
          <span className={`grid size-6 place-items-center rounded-full text-[12px] ${i === current ? "bg-primary-700 text-white" : "bg-ink-100"}`}>{i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}

/** OFFICIAL-SECTION-NAMES-1: "Elementary Mathematics → Quantitative Aptitude" (students see the first; lessons and
 *  questions come from the second). One name when they are the same. */
function SectionNames({ name, master }: { name: string; master: string }) {
  return name === master ? (
    <span className="font-semibold" data-section-names="">{name}</span>
  ) : (
    <span data-section-names="">
      <span className="font-semibold">{name}</span> <span className="text-fg-secondary" aria-hidden="true">→</span>
      <span className="sr-only"> linked to the master subject</span> <span className="text-fg-secondary">{master}</span>
    </span>
  );
}

/** PATTERN-INTAKE-SUBJECT-MATCH: link an unknown pasted subject to a master subject (suggestions first). */
function LinkSubject({ fix, subjects, onLink }: { fix: NonNullable<PatternIssue["fix"]>; subjects: string[]; onLink: (fix: NonNullable<PatternIssue["fix"]>, master: string) => void }) {
  const others = subjects.filter((n) => !fix.suggestions.includes(n));
  const [pick, setPick] = useState(fix.suggestions[0] ?? "");
  const id = `link-${fix.stage}-${fix.section}`;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2" data-link-subject="">
      <label htmlFor={id} className="text-danger-900">
        Link “{fix.pasted}” to
      </label>
      <select id={id} value={pick} onChange={(e) => setPick(e.target.value)} className="min-h-10 rounded-control border border-line bg-surface px-2 text-body-sm text-fg">
        <option value="">Choose a master subject…</option>
        {fix.suggestions.length > 0 && (
          <optgroup label="Did you mean">
            {fix.suggestions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </optgroup>
        )}
        <optgroup label="All master subjects">
          {others.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </optgroup>
      </select>
      <button type="button" disabled={!pick} onClick={() => pick && onLink(fix, pick)} className="min-h-10 rounded-control border border-primary-700 px-3 text-body-sm font-semibold text-primary-700 disabled:opacity-50">
        Link (keep “{fix.pasted}” as the section name)
      </button>
    </span>
  );
}

function Issues({ title, issues, subjects = [], onLink }: { title: string; issues: PatternIssue[]; subjects?: string[]; onLink?: (fix: NonNullable<PatternIssue["fix"]>, master: string) => void }) {
  return (
    <div role="alert" className="rounded-card border border-danger-200 bg-danger-50 p-4" data-pattern-errors="">
      <p className="text-body-sm font-semibold text-danger-800">{title}</p>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-body-sm text-danger-800">
        {issues.slice(0, 30).map((e, i) => (
          <li key={i}>
            {e.path ? <code className="rounded bg-surface px-1 text-[12px]">{e.path}</code> : null} {e.message}
            {/not in the master tree/.test(e.message) ? (
              <>
                {" "}
                <Link className="font-semibold text-link underline" href="/admin/master-tree">
                  Open Master tree
                </Link>
              </>
            ) : null}
            {/* keyed by the section + pasted name: after one link the list shifts, and a stale choice must not carry over */}
            {e.fix && onLink ? <LinkSubject key={`${e.fix.stage}-${e.fix.section}-${e.fix.pasted}`} fix={e.fix} subjects={subjects} onLink={onLink} /> : null}
          </li>
        ))}
      </ul>
      {issues.length > 30 ? <p className="mt-2 text-body-sm text-danger-800">…and {issues.length - 30} more.</p> : null}
    </div>
  );
}

function Review({ value }: { value: CheckedPattern }) {
  return (
    <div className="flex flex-col gap-4" data-pattern-review="">
      <section className={card}>
        <h3 className="text-[15px] font-semibold">Source</h3>
        <p className="mt-1 text-body-sm">{value.source.notification}</p>
        <p className="text-body-sm text-fg-secondary">
          {value.source.date ? `Dated ${value.source.date}` : "No date given"}
          {value.source.url ? <> · <span className="break-all">{value.source.url}</span></> : " · no link given"}
        </p>
      </section>
      {value.uncertain.length > 0 && (
        <p role="status" className="rounded-card border border-warning-200 bg-warning-50 p-4 text-body-sm" data-pattern-uncertain="">
          The AI was not sure about {value.uncertain.length} value{value.uncertain.length === 1 ? "" : "s"} (marked “Check”). Compare them with the notification before you create.
        </p>
      )}
      {value.stages.map((st) => {
        const groups = [...new Set(st.sections.map((s) => s.choiceGroup).filter(Boolean))] as string[];
        return (
          <section key={st.tier} className={card} data-pattern-stage={st.tier}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[17px] font-semibold">{st.tier}</h3>
                {st.name !== st.tier ? <p className="text-body-sm text-fg-secondary">{st.name}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {st.uncertain ? <Chip tone="amber">Check{st.uncertainReason ? `: ${st.uncertainReason}` : ""}</Chip> : null}
                <Chip tone="muted">Will be created inactive</Chip>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Questions", fmt(st.questions)],
                ["Marks", fmt(st.marks)],
                ["Time", `${st.durationMinutes} min`],
                ["Negative marking", st.negativeType === "none" ? NEG_LABEL.none : `${NEG_LABEL[st.negativeType]} · ${fmt(st.negativeValue)}`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-card bg-ink-50 p-3">
                  <dt className="text-[12px] font-semibold uppercase tracking-wide text-fg-secondary">{k}</dt>
                  <dd className="mt-0.5 text-[16px] font-semibold">{v}</dd>
                </div>
              ))}
            </dl>

            {/* desktop: a table; phone: one card per section */}
            <div className="mt-4 hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-body-sm">
                <thead className="text-[12px] uppercase tracking-wide text-fg-secondary">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Official section → master subject</th>
                    <th className="py-2 pr-3 text-right">Questions</th>
                    <th className="py-2 pr-3 text-right">Marks each</th>
                    <th className="py-2 pr-3 text-right">Negative</th>
                    <th className="py-2 pr-3 text-right">Time</th>
                    <th className="py-2">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {st.sections.map((s, i) => (
                    <tr key={i} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3 text-fg-secondary">{i + 1}</td>
                      <td className="py-2 pr-3">
                        <SectionNames name={s.name} master={s.subjectName} />
                      </td>
                      <td className="py-2 pr-3 text-right">{s.questions}</td>
                      <td className="py-2 pr-3 text-right">{fmt(s.marksPerQuestion)}</td>
                      <td className="py-2 pr-3 text-right">{fmt(s.negativeMark)}</td>
                      <td className="py-2 pr-3 text-right">{s.durationMinutes ? `${s.durationMinutes} min` : "—"}</td>
                      <td className="py-2">
                        <span className="flex flex-wrap gap-1">
                          {s.choiceGroup ? <Chip tone="blue">Choose one: {s.choiceGroup}</Chip> : null}
                          {s.uncertain ? <Chip tone="amber">Check{s.uncertainReason ? `: ${s.uncertainReason}` : ""}</Chip> : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-4 flex list-none flex-col gap-2 p-0 sm:hidden">
              {st.sections.map((s, i) => (
                <li key={i} className="rounded-card border border-line p-3">
                  <p>
                    {i + 1}. <SectionNames name={s.name} master={s.subjectName} />
                  </p>
                  <p className="mt-1 text-body-sm">
                    {s.questions} questions × {fmt(s.marksPerQuestion)} · negative {fmt(s.negativeMark)}
                    {s.durationMinutes ? ` · ${s.durationMinutes} min` : ""}
                  </p>
                  {(s.choiceGroup || s.uncertain) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {s.choiceGroup ? <Chip tone="blue">Choose one: {s.choiceGroup}</Chip> : null}
                      {s.uncertain ? <Chip tone="amber">Check{s.uncertainReason ? `: ${s.uncertainReason}` : ""}</Chip> : null}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-body-sm text-success-800" data-pattern-sums="">
              Sections add up: {st.counted.questions} questions, {fmt(st.counted.marks)} marks
              {groups.length ? ` (one section counted per “choose one” group: ${groups.join(", ")})` : ""}.
            </p>
          </section>
        );
      })}
      {value.selection && value.selection.length > 0 && (
        <section className={card} data-pattern-selection="">
          <h3 className="text-[15px] font-semibold">Selection process (saved as a draft)</h3>
          <ol className="mt-2 flex flex-col gap-2 pl-5 text-body-sm">
            {value.selection.map((s, i) => (
              <li key={i}>
                <span className="font-semibold">{s.name}</span> <span className="text-fg-secondary">({s.stage})</span>{" "}
                <Chip tone={s.nature === "MERIT" ? "blue" : "muted"}>{s.nature === "MERIT" ? "Merit" : "Qualifying"}</Chip>
                {s.uncertain ? <> <Chip tone="amber">Check{s.uncertain_reason ? `: ${s.uncertain_reason}` : ""}</Chip></> : null}
                {Object.keys(s.details).length > 0 && (
                  <span className="block text-fg-secondary">
                    {Object.entries(s.details)
                      .map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`)
                      .join(" · ")}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

export function PatternFromAiView({ screen, loadError, examId }: { screen: PatternIntakeScreen | null; loadError: string | null; examId: string }) {
  const router = useRouter();
  const sel = screen?.selected ?? null;
  const [chosenExam, setChosenExam] = useState(sel?.exam.id ?? examId ?? "");
  const [chosenCycle, setChosenCycle] = useState(sel?.cycle.id ?? "");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, start] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<PatternIssue[]>([]);
  const [created, setCreated] = useState<PatternIntakeCreated | null>(null);

  const live = useMemo(() => {
    if (!sel || !text.trim()) return null;
    const x = extractJson(text);
    if (!x.ok) return { parseError: x.message, check: null };
    return { parseError: null, check: checkPatternPaste(x.data, { examSlug: sel.exam.slug, cycleYear: sel.cycle.year, subjects: sel.subjects, existingTiers: sel.existingTiers }) };
  }, [text, sel]);

  // PATTERN-INTAKE-SUBJECT-MATCH: rewrite the pasted JSON — that section's "subject" becomes the chosen master name and
  // the pasted name stays as its official "name" (unless the paste already gave one). Nothing is saved until Create.
  const linkSubject = (fix: NonNullable<PatternIssue["fix"]>, master: string) => {
    const x = extractJson(text);
    if (!x.ok) return;
    const doc = x.data as { stages?: { sections?: Record<string, unknown>[] }[] };
    const sec = doc?.stages?.[fix.stage]?.sections?.[fix.section];
    if (!sec || typeof sec !== "object") return;
    if (sec.name === undefined || sec.name === null || sec.name === "") sec.name = fix.pasted;
    sec.subject = master;
    setText(JSON.stringify(doc, null, 2));
  };

  const backHref = sel ? `/admin/mock-tests/patterns?category=${sel.exam.id}` : "/admin/mock-tests/patterns";
  const crumbs = (
    <nav aria-label="Breadcrumb" className="text-body-sm text-fg-secondary">
      <Link className={crumbLink} href="/admin/mock-tests">
        Mock Tests
      </Link>
      {" › "}
      <Link className={crumbLink} href={backHref}>
        Patterns
      </Link>
      {" › "}Pattern from AI
    </nav>
  );

  if (!screen) {
    return (
      <div className="flex flex-col gap-4 font-sans text-fg" data-pattern-from-ai="">
        {crumbs}
        <h1 className="text-[28px] font-bold leading-tight">Pattern from AI</h1>
        <p role="alert" className="text-body text-danger-700">{loadError ?? "Could not load the page."}</p>
        <Link className={btn} href="/admin/mock-tests/patterns/from-ai">
          Choose the exam again
        </Link>
      </div>
    );
  }

  const examCycles = screen.cycles.filter((y) => y.examId === chosenExam);
  const check = live?.check ?? null;
  const step = created ? 3 : !sel ? 0 : !text.trim() ? 1 : check?.ok ? 3 : 2;
  const copy = async () => {
    if (!sel) return;
    try {
      await navigator.clipboard.writeText(sel.prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  const submit = () =>
    start(async () => {
      if (!sel) return;
      setServerError(null);
      setServerErrors([]);
      const r = await createPatternFromAiAction({ examId: sel.exam.id, cycleId: sel.cycle.id, json: text });
      if (r && "success" in r && r.success === true) {
        setCreated(r.data);
        router.refresh();
        return;
      }
      setServerError(actionErrorMessage(r));
      const list = (r as { errors?: PatternIssue[] }).errors;
      if (Array.isArray(list)) setServerErrors(list);
    });

  return (
    <div className="flex flex-col gap-6 font-sans text-fg" data-pattern-from-ai="">
      {crumbs}
      <header>
        <h1 className="text-[28px] font-bold leading-tight">
          Pattern from AI{sel ? <span className="font-light text-fg-secondary"> for {sel.exam.title} {sel.cycle.year}</span> : null}
        </h1>
        <p className="mt-1 max-w-prose text-body-sm text-fg-secondary">
          An AI assistant reads the official notification and fills the pattern. You check every number; the patterns are created inactive, so nothing reaches
          students until you activate them.
        </p>
      </header>
      <Steps current={step} />

      {/* 1 exam + cycle */}
      <form
        className={`${card} flex flex-col gap-3 sm:flex-row sm:items-end`}
        onSubmit={(e) => {
          e.preventDefault();
          if (chosenExam && chosenCycle) router.push(`/admin/mock-tests/patterns/from-ai?exam=${chosenExam}&cycle=${chosenCycle}`);
        }}
        data-pattern-choose=""
      >
        <label className="flex flex-1 flex-col gap-1 text-body-sm font-semibold">
          Exam
          <select
            className="focus-ring min-h-11 rounded-input border border-line-control bg-surface px-3 font-normal"
            value={chosenExam}
            onChange={(e) => {
              setChosenExam(e.target.value);
              setChosenCycle("");
            }}
            required
          >
            <option value="">Choose the exam</option>
            {screen.exams.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
                {e.isActive ? "" : " (Draft)"}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-body-sm font-semibold sm:w-48">
          Cycle
          <select
            className="focus-ring min-h-11 rounded-input border border-line-control bg-surface px-3 font-normal"
            value={chosenCycle}
            onChange={(e) => setChosenCycle(e.target.value)}
            disabled={!chosenExam}
            required
          >
            <option value="">{chosenExam && examCycles.length === 0 ? "No cycle yet" : "Choose the cycle"}</option>
            {examCycles.map((y) => (
              <option key={y.id} value={y.id}>
                {y.year}
                {y.status === "upcoming" ? " (upcoming)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={sel ? btn : btnPrimary} disabled={!chosenExam || !chosenCycle || (sel?.exam.id === chosenExam && sel?.cycle.id === chosenCycle)}>
          {sel ? "Change" : "Continue"}
        </button>
      </form>
      {chosenExam && examCycles.length === 0 && (
        <p role="status" className="text-body-sm text-fg-secondary">
          This exam has no cycle yet. Add one in{" "}
          <Link className="font-semibold text-link underline" href="/admin/exams/cycles">
            Exams › Cycles
          </Link>{" "}
          first.
        </p>
      )}

      {sel && !created && (
        <>
          {/* 2 copy */}
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-primary-50 p-5" data-pattern-prompt="">
            <div className="max-w-prose">
              <h2 className="text-[15px] font-semibold">
                Prompt for {sel.exam.title} · {sel.cycle.year}
              </h2>
              <p className="text-body-sm text-fg-secondary">
                It lists the {sel.subjects.length} master subjects: each section gets its official name and the master subject it links to.
                {sel.existingTiers.length ? ` This cycle already has ${sel.existingTiers.join(", ")} — the AI leaves ${sel.existingTiers.length === 1 ? "it" : "them"} out.` : ""}
              </p>
            </div>
            <button type="button" className={btnPrimary} onClick={copy} data-pattern-copy="">
              {copied ? "Copied" : "Copy prompt"}
            </button>
          </section>

          {/* 3 paste */}
          <section className="flex flex-col gap-2">
            <label htmlFor="pattern-paste" className="text-[15px] font-semibold">
              Paste the AI’s answer
            </label>
            <textarea
              id="pattern-paste"
              className="focus-ring min-h-48 w-full rounded-input border border-line-control bg-surface p-3 font-mono text-[13px]"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setConfirmed(false);
                setServerError(null);
                setServerErrors([]);
              }}
              placeholder='{ "contract": "pattern-intake", … }'
              spellCheck={false}
              data-pattern-paste=""
            />
            {live?.parseError ? (
              <p role="alert" className="text-body-sm text-danger-700">
                {live.parseError}
              </p>
            ) : null}
            {check && !check.ok ? (
              <Issues
                title={`${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} to fix — ask the AI to correct them, or fix the JSON, then paste again.`}
                issues={check.errors}
                subjects={sel ? sel.subjects.map((x) => x.name) : []}
                onLink={linkSubject}
              />
            ) : null}
          </section>

          {/* 4 review */}
          {check?.ok && (
            <>
              <Review value={check.value} />
              <section className={`${card} flex flex-col gap-3`}>
                <label className="flex items-start gap-3 text-body-sm">
                  <input type="checkbox" className="mt-0.5 size-5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-pattern-confirm="" />
                  <span>I checked every number above against the official notification.</span>
                </label>
                {serverError ? (serverErrors.length ? <Issues title={serverError} issues={serverErrors} /> : <p role="alert" className="text-body-sm text-danger-700">{serverError}</p>) : null}
                <div className="flex flex-wrap gap-3">
                  <button type="button" className={btnPrimary} disabled={!confirmed || pending} onClick={submit} data-pattern-create="">
                    {pending ? "Creating…" : `Create ${check.value.stages.length} pattern${check.value.stages.length === 1 ? "" : "s"} (inactive)`}
                  </button>
                  <Link className={btn} href={backHref}>
                    Cancel
                  </Link>
                </div>
              </section>
            </>
          )}
        </>
      )}

      {created && (
        <section role="status" className="rounded-card border border-success-200 bg-success-50 p-5" data-pattern-created="">
          <h2 className="text-[17px] font-semibold text-success-800">
            Created {created.patterns.length} pattern{created.patterns.length === 1 ? "" : "s"} (inactive) with {created.sections} sections
            {created.selectionStages ? ` and a draft selection process (${created.selectionStages} stages)` : ""}.
          </h2>
          <p className="mt-1 text-body-sm">Check them in Patterns and activate each one when it is ready. Mock tests are not created from them yet.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Link className={btnPrimary} href={backHref}>
              Open Patterns
            </Link>
            <Link className={btn} href="/admin/mock-tests/patterns/from-ai">
              Another exam
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
