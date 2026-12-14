"use client";

import React, { useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Lock, Search, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { PillTabs } from "@/components/admin/pill-tabs";
import { CheckProblems, CheckRegion, usePasteCheck } from "@/components/admin/studio/paste-check";
import { btnPrimary, btnSecondary, card, field } from "@/components/admin/exam-onboarding/exams-ui";
import { LessonBlocksRenderer, PlainMath } from "@/components/learning/lesson-blocks-renderer";
import { EXAM_NOTE_CONTRACT, examNoteExample, parseExamNotePaste } from "@/lib/lessons/exam-note";
import type { LessonBlock, LessonMeta } from "@/lib/lessons/blocks";
import { PRIORITY_LABEL, type CoverageSection } from "@/lib/learning/coverage-view";
import {
  FILTERS,
  HINDI_LOCKED_REASON,
  PUBLISH_CONFIRM,
  STATUS_LABEL,
  expLabel,
  filterCounts,
  filterTopics,
  hindiPrompt,
  notesFor,
  notesTabs,
  progress,
  rowAction,
  sectionOf,
  type LangStatus,
  type NoteLang,
  type NoteTopic,
  type NoteVersionRow,
  type NotesFilter,
  type TopicNotes,
} from "@/lib/admin/exam-notes-view";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { examNotePromptAction, publishExamNoteAction, saveExamNoteDraftAction } from "@/app/(site)/admin/lessons/actions";

/**
 * ADMIN-UX-7 (approved design 142): Admin › Exams › Notes.
 *   LIST (no ?topic): the shared exam picker, English + HI progress, a pill tab per syllabus section ("published /
 *   total"), Missing (default) · Draft · Published · All + search, one table (topic + path line + "High yield", Exp. Q,
 *   English, HI, one row button), high yield first.
 *   EDITOR (?topic=<node id>): H1 = the topic; English | HI pill tabs (HI locked until English is published, the
 *   reason shown); step bar Write → Draft saved → Published; three step cards: Copy prompt → Paste answer → Check & save
 *   draft (the shared GEN-CHECK-1 check, then the same save action); after the save the check result in plain words, the
 *   student preview, "Replace answer" and "Publish…" behind one confirm. The path is in the top bar only (rule 134):
 *   no back link on the page. One primary button per screen. The server actions, checks and rules are unchanged.
 */
type NoteRow = NoteVersionRow;
type Checked = { ok: boolean; errors: { path: string; message: string }[]; notice: string | null } | null;
export type Saved = { version: number; meta: LessonMeta; blocks: LessonBlock[]; notice: string | null };

const PAGE_ROWS = 15;
const NO_LINKS = { nodes: {}, images: {} };
const LANG_NAME: Record<NoteLang, string> = { en: "English", hi: "Hindi" };

const TH = "whitespace-nowrap px-3 py-3 text-caption font-medium uppercase tracking-wide text-cl-slate sm:px-4";
const TAG = "inline-flex items-center whitespace-nowrap rounded-badge border px-2 py-0.5 text-caption font-semibold";
const STATUS_TONE: Record<LangStatus, string> = {
  missing: "border-cl-line bg-cl-white text-cl-slate",
  draft: "border-cl-line bg-cl-cloud text-cl-charcoal",
  published: "border-success-200 bg-success-50 text-success-800",
  "after-english": "border-dashed border-cl-line bg-cl-white text-cl-slate",
};

/** the row button's words, as plain text */
function RowLabel({ label }: { label: "Write" | "Write Hindi" | "Open" }) {
  return label === "Write Hindi" ? <>Write Hindi</> : label === "Write" ? <>Write</> : <>Open</>;
}

export function StatusTag({ status }: { status: LangStatus }) {
  return (
    <span className={cn(TAG, STATUS_TONE[status])} data-note-status={status}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const notesHref = (examId: string, nodeId?: string, lang?: NoteLang) =>
  `/admin/exams/notes?exam=${encodeURIComponent(examId)}${nodeId ? `&topic=${encodeURIComponent(nodeId)}` : ""}${lang === "hi" ? "&lang=hi" : ""}`;

export function ExamNotesEditor({
  exams,
  examId,
  topics,
  sections,
  detailsFailed,
  notes,
  topicId,
  initialLang,
  english,
  loadError,
  initialSaved,
}: {
  exams: PickerExam[];
  examId: string | null;
  topics: NoteTopic[];
  sections: CoverageSection[];
  detailsFailed: boolean;
  notes: NoteRow[];
  topicId: string | null;
  initialLang: NoteLang;
  english: { meta: LessonMeta; blocks: LessonBlock[] } | null;
  loadError: string | null;
  /** the screenshot fixture only (a draft "just saved", with its check result + preview); the page never passes it */
  initialSaved?: Saved;
}) {
  const exam = exams.find((e) => e.id === examId) ?? null;
  const topic = topicId ? (topics.find((t) => t.nodeId === topicId) ?? null) : null;
  const errorBox = loadError && (
    <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm text-danger-800">
      {loadError}
    </p>
  );

  if (examId && topic) {
    return (
      <div className="space-y-5" data-notes-editor="">
        {errorBox}
        <TopicEditor
          key={`${topic.nodeId}-${initialLang}`}
          examId={examId}
          examTitle={exam?.title ?? "this exam"}
          topic={topic}
          section={sectionOf(topic.nodeId, sections)}
          state={notesFor(topic.nodeId, notes)}
          initialLang={initialLang}
          english={english}
          initialSaved={initialSaved}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-notes-list="">
      <header data-studio-header="">
        <h1 className="text-[28px] font-bold leading-tight text-cl-charcoal">Exam notes</h1>
        <p className="mt-1 max-w-3xl text-body-sm text-cl-slate">
          A short note per exam and topic: how the exam asks it, its weightage and the past-paper pattern. Students see it on the exam’s topic page.
        </p>
      </header>
      {errorBox}
      {/* ADMIN-UX-5 (decision 137): the shared exam picker — same URL as the old chip links (?exam=<exam id>) */}
      <div data-notes-picker="">
        <ExamPicker exams={exams} selectedId={examId ?? ""} action="/admin/exams/notes" param="exam" />
      </div>
      {examId && <NotesList examId={examId} topics={topics} sections={sections} detailsFailed={detailsFailed} notes={notes} />}
    </div>
  );
}

function ProgressBar({ language: lang, value, children }: { language: NoteLang; value: { published: number; drafts: number; total: number }; children: React.ReactNode }) {
  const pct = value.total ? Math.round((value.published / value.total) * 100) : 0;
  const draftPct = value.total ? Math.round((value.drafts / value.total) * 100) : 0;
  return (
    <div className={cn(card, "p-4")} data-notes-progress={lang}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-body-sm font-semibold text-cl-charcoal">{children}</p>
        <p className="text-body-sm text-cl-slate">
          <span className="font-semibold tabular-nums text-cl-charcoal">
            {value.published} of {value.total}
          </span>{" "}
          published{value.drafts ? ` · ${value.drafts} draft${value.drafts === 1 ? "" : "s"}` : ""}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={`${LANG_NAME[lang]} notes published`}
        aria-valuemin={0}
        aria-valuemax={value.total}
        aria-valuenow={value.published}
        aria-valuetext={`${value.published} of ${value.total} published, ${value.drafts} drafts`}
        className="mt-2 flex h-2 overflow-hidden rounded-full bg-cl-cloud"
      >
        <span className="h-full bg-success-600" style={{ width: `${pct}%` }} />
        <span className="h-full bg-cl-blue-line" style={{ width: `${Math.min(draftPct, 100 - pct)}%` }} />
      </div>
    </div>
  );
}

function NotesList({ examId, topics, sections, detailsFailed, notes }: { examId: string; topics: NoteTopic[]; sections: CoverageSection[]; detailsFailed: boolean; notes: NoteRow[] }) {
  const tabs = useMemo(() => notesTabs(topics, sections, notes), [topics, sections, notes]);
  const [tabKey, setTabKey] = useState<string | null>(tabs[0]?.key ?? null);
  const [filter, setFilter] = useState<NotesFilter>("missing");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_ROWS);
  const tab = tabs.find((t) => t.key === tabKey) ?? tabs[0] ?? null;
  const counts = useMemo(() => filterCounts(tab?.topics ?? [], notes), [tab, notes]);
  const rows = useMemo(() => (tab ? filterTopics(tab.topics, notes, filter, query) : []), [tab, notes, filter, query]);
  const shown = rows.slice(0, limit);
  const more = rows.length - shown.length;
  const en = useMemo(() => progress(topics, notes, "en"), [topics, notes]);
  const hi = useMemo(() => progress(topics, notes, "hi"), [topics, notes]);
  const reset = () => setLimit(PAGE_ROWS);

  if (!tab) {
    return (
      <div className={cn(card, "p-6 text-body-sm text-cl-slate")} data-notes-no-topics="">
        This exam has no published syllabus mapped to the master tree yet, so there are no topics to write notes for.{" "}
        <Link href="/admin/coverage" className="focus-ring rounded-badge font-semibold text-cl-blue-text underline underline-offset-2">
          Coverage and launch
        </Link>
      </div>
    );
  }

  const emptyText =
    query.trim() !== ""
      ? `No topics in ${tab.title} match “${query.trim()}”.`
      : filter === "missing"
        ? `Nothing left to write in ${tab.title}.`
        : filter === "draft"
          ? `No drafts in ${tab.title}.`
          : filter === "published"
            ? `No topic in ${tab.title} has both notes published yet.`
            : `No topics in ${tab.title}.`;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2" data-notes-progress-row="">
        <ProgressBar language="en" value={en}>
          English
        </ProgressBar>
        <ProgressBar language="hi" value={hi}>
          Hindi
        </ProgressBar>
      </div>
      <section aria-label="Topics by syllabus section" className="min-w-0" data-notes-sections="">
        {detailsFailed && (
          <p role="status" className="mb-2 text-caption text-cl-slate" data-details-failed="">
            The syllabus sections and expected questions could not be read, so every topic is listed in one table.
          </p>
        )}
        <div className="min-w-0 rounded-t-card border border-b-0 border-cl-line bg-cl-white p-1" data-notes-tabs="">
          <PillTabs
            label="Syllabus sections"
            idPrefix="notes-section"
            controls="notes-section-panel"
            tabs={tabs.map((t) => ({ key: t.key, label: t.title, count: `${t.published}/${t.total}` }))}
            selected={tab.key}
            onSelect={(k) => {
              setTabKey(k);
              reset();
            }}
          />
        </div>
        <div id="notes-section-panel" role="tabpanel" aria-labelledby={`notes-section-${tab.key}`} className={cn(card, "min-w-0 rounded-t-none")}>
          <div className="flex flex-wrap items-center gap-2 border-b border-cl-line p-3" data-notes-filters="">
            <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
              {FILTERS.map((f) => {
                const on = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setFilter(f.key);
                      reset();
                    }}
                    className={cn(
                      "focus-ring inline-flex min-h-12 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-body-sm font-semibold transition-colors duration-120 ease-standard",
                      on ? "border-cl-charcoal bg-cl-charcoal text-cl-white" : "border-cl-line bg-cl-white text-cl-slate hover:bg-cl-cloud",
                    )}
                    data-filter={f.key}
                  >
                    {f.label} <span className="tabular-nums">· {counts[f.key]}</span>
                  </button>
                );
              })}
            </div>
            <label className="relative ml-auto w-full min-w-0 sm:w-64">
              <span className="sr-only">Search topics in {tab.title}</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  reset();
                }}
                placeholder="Search topics…"
                className={cn(field, "w-full pl-9")}
                data-notes-search=""
              />
            </label>
          </div>

          {rows.length === 0 ? (
            <p className="p-6 text-body-sm text-cl-slate" data-notes-empty-filter="">
              {emptyText}
            </p>
          ) : (
            <div className="relative overflow-x-auto" data-notes-scroller="">
              <table className="w-full border-collapse text-body-sm" data-notes-table="">
                <caption className="sr-only">
                  {tab.title}: {FILTERS.find((f) => f.key === filter)?.label} topics, high yield first — {rows.length} in all, {shown.length} shown
                </caption>
                <thead>
                  <tr className="border-b border-cl-line text-left">
                    <th scope="col" className={TH}>
                      Topic
                    </th>
                    <th scope="col" className={cn(TH, "hidden text-right sm:table-cell")}>
                      Exp. Q
                    </th>
                    <th scope="col" className={cn(TH, "hidden sm:table-cell")}>
                      English
                    </th>
                    <th scope="col" className={cn(TH, "hidden sm:table-cell")}>
                      Hindi
                    </th>
                    <th scope="col" className={cn(TH, "hidden sm:table-cell")}>
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => {
                    const n = notesFor(t.nodeId, notes);
                    const act = rowAction(n);
                    const exp = expLabel(t);
                    return (
                      <tr key={t.nodeId} className="border-b border-cl-line last:border-b-0" data-notes-row={t.nodeId}>
                        <td className="min-w-[11rem] px-3 py-3 align-top sm:px-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-cl-charcoal">{t.name}</span>
                            {t.weightageTier === "HIGH_YIELD" && (
                              <span className={cn(TAG, "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text")} data-high-yield="">
                                {PRIORITY_LABEL.HIGH_YIELD}
                              </span>
                            )}
                          </div>
                          {t.pathNames.length > 0 && (
                            <p className="mt-0.5 text-caption text-cl-slate" data-notes-path="">
                              {t.pathNames.join(" › ")}
                            </p>
                          )}
                          {exp !== "—" && <p className="mt-0.5 text-caption text-cl-slate sm:hidden">Exp. Q {exp}</p>}
                          {/* phone: the two statuses and the row button under the topic (no sideways table) */}
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 sm:hidden" data-notes-row-phone="">
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-cl-slate">
                              <span className="inline-flex items-center gap-1.5">
                                English <StatusTag status={n.en.status} />
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                Hindi <StatusTag status={n.hi.status} />
                              </span>
                            </span>
                            <Link href={notesHref(examId, t.nodeId, act.lang)} className={cn(btnSecondary, "adm-btn-sm h-10")} data-row-action-phone={act.label}>
                              <RowLabel label={act.label} />
                              <span className="sr-only">: {t.name}</span>
                            </Link>
                          </div>
                        </td>
                        <td className="hidden px-3 py-3 text-right align-top tabular-nums text-cl-charcoal sm:table-cell sm:px-4" data-notes-exp="">
                          {exp}
                        </td>
                        <td className="hidden px-3 py-3 align-top sm:table-cell sm:px-4">
                          <StatusTag status={n.en.status} />
                        </td>
                        <td className="hidden px-3 py-3 align-top sm:table-cell sm:px-4">
                          <StatusTag status={n.hi.status} />
                        </td>
                        <td className="hidden px-3 py-3 text-right align-top sm:table-cell sm:px-4">
                          <Link href={notesHref(examId, t.nodeId, act.lang)} className={cn(btnSecondary, "adm-btn-sm h-10")} data-row-action={act.label}>
                            <RowLabel label={act.label} />
                            <span className="sr-only">: {t.name}</span>
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {more > 0 && (
            <div className="border-t border-cl-line p-3">
              <button type="button" className={btnSecondary} onClick={() => setLimit((l) => l + PAGE_ROWS)} data-notes-more="">
                Show {Math.min(more, PAGE_ROWS)} more
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

const STEPS = ["Write", "Draft saved", "Published"] as const;

function StepBar({ step }: { step: 0 | 1 | 2 }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm" aria-label="Progress of this note" data-step-bar="">
      {STEPS.map((s, i) => {
        const done = i < step || (i === 2 && step === 2);
        const current = i === step;
        return (
          <li key={s} className="flex items-center gap-2" aria-current={current ? "step" : undefined} data-step-item={i}>
            {i > 0 && <span aria-hidden="true" className="h-px w-6 bg-cl-line" />}
            <span
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-full border text-caption font-semibold",
                done ? "border-success-600 bg-success-600 text-cl-white" : current ? "border-cl-blue bg-cl-blue-tint text-cl-blue-text" : "border-cl-line bg-cl-white text-cl-slate",
              )}
            >
              {done ? <Check aria-hidden="true" className="size-3.5" /> : i + 1}
            </span>
            <span className={current ? "font-semibold text-cl-charcoal" : "text-cl-slate"}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

function StepCard({ n, title, children, step }: { n: number; title: string; children: React.ReactNode; step: string }) {
  return (
    <section className={cn(card, "p-4 sm:p-5")} aria-labelledby={`note-step-${step}`} data-step={step}>
      <h2 id={`note-step-${step}`} className="flex items-center gap-2 text-[15px] font-bold text-cl-charcoal">
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-cl-cloud text-caption font-semibold text-cl-charcoal">{n}</span>
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Plain-word summary of a checked note: its title and what it is made of. */
function blockSummary(blocks: LessonBlock[]): string {
  const names: Record<string, [string, string]> = {
    heading: ["heading", "headings"],
    paragraph: ["paragraph", "paragraphs"],
    list: ["list", "lists"],
    callout: ["tip box", "tip boxes"],
    table: ["table", "tables"],
  };
  const count = new Map<string, number>();
  for (const b of blocks) count.set(b.type, (count.get(b.type) ?? 0) + 1);
  const parts = [...count.entries()].map(([t, k]) => `${k} ${(names[t] ?? [t, `${t}s`])[k === 1 ? 0 : 1]}`);
  return `${blocks.length} part${blocks.length === 1 ? "" : "s"}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

function TopicEditor({
  examId,
  examTitle,
  topic,
  section,
  state,
  initialLang,
  english,
  initialSaved,
}: {
  examId: string;
  examTitle: string;
  topic: NoteTopic;
  section: string | null;
  state: TopicNotes;
  initialLang: NoteLang;
  english: { meta: LessonMeta; blocks: LessonBlock[] } | null;
  initialSaved?: Saved;
}) {
  const router = useRouter();
  const nodeId = topic.nodeId;
  const enPublished = state.en.published;
  const hindiLocked = !enPublished;
  const [lang, setLang] = useState<NoteLang>(initialLang === "hi" && !hindiLocked ? "hi" : "en");
  const [pasteEn, setPasteEn] = useState("");
  const [pasteHi, setPasteHi] = useState("");
  const [checkedEn, setCheckedEn] = useState<Checked>(null);
  const [checkedHi, setCheckedHi] = useState<Checked>(null);
  const [saved, setSaved] = useState<Record<NoteLang, Saved | null>>({ en: initialLang === "en" ? (initialSaved ?? null) : null, hi: initialLang === "hi" ? (initialSaved ?? null) : null });
  const [replacing, setReplacing] = useState<Record<NoteLang, boolean>>({ en: false, hi: false });
  const [prompts, setPrompts] = useState<Record<NoteLang, string | null>>({ en: null, hi: null });
  const [exception, setException] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const onException = useCallback((m: string) => setException(m), []);
  const en = usePasteCheck(onException);
  const hi = usePasteCheck(onException);
  const side = state[lang];
  const paste = lang === "en" ? pasteEn : pasteHi;
  const checked = lang === "en" ? checkedEn : checkedHi;
  const check = lang === "en" ? en : hi;
  const savedNow = saved[lang];
  const example = useMemo(() => JSON.stringify(examNoteExample(examTitle, topic.name), null, 2), [examTitle, topic.name]);
  const exp = expLabel(topic);
  const meta = [examTitle, [section, ...topic.pathNames].filter(Boolean).join(" › "), exp !== "—" ? `Exp. Q ${exp}` : null].filter(Boolean).join(" · ");

  // the step bar: a draft (saved now or before) → Draft saved; else a published version → Published; else Write
  const draft = side.draft;
  const step: 0 | 1 | 2 = draft || savedNow ? 1 : side.published ? 2 : 0;
  const showDraft = (Boolean(draft) || Boolean(savedNow)) && !replacing[lang];
  const status: LangStatus = savedNow ? "draft" : side.status;

  const buildPrompt = (base: string): string | null => (lang === "hi" ? (english ? hindiPrompt(base, english, EXAM_NOTE_CONTRACT) : null) : base);

  // EXAM-NOTE-PROMPT-1: copy the rendered prompt for this exam × topic (a failed call is an inline message); the HI
  // prompt adds the published English note here, in the browser (the action and the template are unchanged)
  const [promptMsg, setPromptMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copying, setCopying] = useState(false);
  const copyPrompt = async () => {
    if (!examId || !nodeId) return;
    setCopying(true);
    setPromptMsg(null);
    try {
      const r = await examNotePromptAction(examId, nodeId);
      if (!r.success || !("data" in r) || !r.data) {
        setPromptMsg({ ok: false, text: ("error" in r && r.error) || "The prompt could not be built." });
        return;
      }
      const text = buildPrompt(r.data.prompt);
      if (!text) {
        setPromptMsg({ ok: false, text: "The published English note could not be read. Reload the page and try again." });
        return;
      }
      setPrompts((p) => ({ ...p, [lang]: text }));
      await navigator.clipboard.writeText(text);
      setPromptMsg({ ok: true, text: "Prompt copied. Paste it into your AI chat, then paste the answer in step 2." });
    } catch {
      setPromptMsg({ ok: false, text: "The prompt could not be copied. Check your connection and try again." });
    } finally {
      setCopying(false);
    }
  };
  // "Show full prompt": the same prompt, read once when the fold opens
  const showPrompt = async (open: boolean) => {
    if (!open || prompts[lang]) return;
    try {
      const r = await examNotePromptAction(examId, nodeId);
      const text = r.success && "data" in r && r.data ? buildPrompt(r.data.prompt) : null;
      if (text) setPrompts((p) => ({ ...p, [lang]: text }));
      else setPromptMsg({ ok: false, text: ("error" in r && r.error) || "The prompt could not be built." });
    } catch {
      setPromptMsg({ ok: false, text: "The prompt could not be loaded. Check your connection and try again." });
    }
  };

  const save = (target: NoteLang, text: string, result: Saved) =>
    start(async () => {
      const r = await saveExamNoteDraftAction(examId, nodeId, target, text);
      if (r.success) {
        setSaved((s) => ({ ...s, [target]: { ...result, version: r.data.version } }));
        setReplacing((x) => ({ ...x, [target]: false }));
        if (target === "en") (setPasteEn(""), setCheckedEn(null));
        else (setPasteHi(""), setCheckedHi(null));
        setMessage(null);
        router.refresh();
      } else setMessage({ kind: "error", text: "errors" in r && Array.isArray(r.errors) && r.errors.length ? `${r.error} ${r.errors[0].path} — ${r.errors[0].message}` : r.error });
    });

  // "Check & save draft": the shared check first (GEN-CHECK-1); only a passing note goes to the same save action
  const runCheck = (target: NoteLang) =>
    (target === "en" ? en : hi).run(() => {
      setException(null);
      setMessage(null);
      const text = target === "en" ? pasteEn : pasteHi;
      const r = parseExamNotePaste(text);
      const result: Checked = r.ok ? { ok: true, errors: [], notice: r.notice } : { ok: false, errors: r.errors, notice: null };
      if (target === "en") setCheckedEn(result);
      else setCheckedHi(result);
      if (r.ok) save(target, text, { version: 0, meta: r.meta, blocks: r.blocks, notice: r.notice });
    });

  const publish = () =>
    start(async () => {
      const row = state[lang].draft;
      if (!row) return;
      const r = await publishExamNoteAction(row.id);
      setConfirm(false);
      if (r.success) {
        setMessage({ kind: "ok", text: `${LANG_NAME[lang]} note published (version ${row.version}). Students see it on the topic page.` });
        setSaved((s) => ({ ...s, [lang]: null }));
        router.refresh();
      } else setMessage({ kind: "error", text: r.error });
    });

  const selectLang = (k: string) => {
    if (k === "hi" && hindiLocked) return; // locked: the reason is shown beside the tabs
    setLang(k as NoteLang);
    setMessage(null);
    setPromptMsg(null);
    setException(null);
  };

  const hasText = paste.trim() !== "";
  const draftVersion = savedNow?.version || draft?.version || null;

  return (
    <>
      <header className="flex items-start justify-between gap-3" data-studio-header="">
        <div className="min-w-0 flex-1">
          <h1 className="text-[28px] font-bold leading-tight text-cl-charcoal">{topic.name}</h1>
          <p className="mt-1 text-body-sm text-cl-slate" data-note-meta="">
            {meta}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StatusTag status={status} />
          {/* owner (ADMIN-UX-7 review): a quiet close icon back to this exam's topic list — not a breadcrumb or back link */}
          <Link
            href={notesHref(examId)}
            aria-label="Close editor"
            title="Close editor"
            className="adm-btn-icon focus-ring inline-flex size-12 shrink-0 items-center justify-center rounded-full text-cl-slate transition-colors duration-120 ease-standard hover:bg-cl-cloud hover:text-cl-charcoal"
            data-close-editor=""
          >
            <X aria-hidden="true" className="size-5" />
          </Link>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-note-lang="">
        <PillTabs
          label="Language"
          idPrefix="note-lang"
          controls="note-lang-panel"
          selected={lang}
          onSelect={selectLang}
          tabs={[
            { key: "en", label: "English" },
            {
              key: "hi",
              label: hindiLocked ? (
                <span className="inline-flex items-center gap-1.5 opacity-60" aria-disabled="true" data-hindi-locked="">
                  <Lock aria-hidden="true" className="size-3.5" />
                  Hindi<span className="sr-only"> (locked)</span>
                </span>
              ) : (
                <>Hindi</>
              ),
            },
          ]}
          scroll={false}
        />
        {hindiLocked && (
          <p className="text-caption text-cl-slate" data-hindi-reason="">
            {HINDI_LOCKED_REASON}
          </p>
        )}
      </div>

      <div id="note-lang-panel" role="tabpanel" aria-labelledby={`note-lang-${lang}`} className="space-y-4">
        <StepBar step={step} />
        {message && (
          <p role="status" className={cn("rounded-card border px-4 py-3 text-body-sm", message.kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800")}>
            {message.text}
          </p>
        )}
        {exception && <p className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm font-semibold text-danger-800">{exception}</p>}

        {showDraft ? (
          <section className={cn(card, "space-y-4 p-4 sm:p-5")} data-note-draft="">
            <h2 className="text-[15px] font-bold text-cl-charcoal">Draft saved{draftVersion ? ` (version ${draftVersion})` : ""}</h2>
            {savedNow ? (
              <>
                <div className="rounded-card border border-success-200 bg-success-50 px-4 py-3 text-body-sm text-success-800" data-check-result="">
                  <p className="font-semibold">The check passed.</p>
                  <p className="mt-0.5">
                    Title: “{savedNow.meta.title}”. {blockSummary(savedNow.blocks)}.
                  </p>
                  {savedNow.notice && <p className="mt-0.5 text-cl-charcoal">{savedNow.notice}</p>}
                </div>
                <div data-student-preview="">
                  <p className="mb-2 text-caption font-medium uppercase tracking-wide text-cl-slate">What students will see</p>
                  <div className="rounded-card border border-cl-line bg-cl-white p-4">
                    <h3 className="mb-2 text-[18px] font-bold text-cl-charcoal">{savedNow.meta.title}</h3>
                    <LessonBlocksRenderer blocks={savedNow.blocks} links={NO_LINKS} Math={PlainMath} preview />
                  </div>
                </div>
              </>
            ) : (
              <p className="text-body-sm text-cl-slate">This draft was saved earlier. Publish it, or replace it with a new answer.</p>
            )}
            {side.published && (
              <p className="text-body-sm text-cl-slate">Students now see version {side.published.version} until you publish this draft.</p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={btnSecondary} onClick={() => setReplacing((x) => ({ ...x, [lang]: true }))} disabled={pending} data-replace-answer="">
                Replace answer
              </button>
              <button type="button" className={btnPrimary} onClick={() => setConfirm(true)} disabled={pending || !draft} data-publish-open="">
                Publish…
              </button>
            </div>
            {!draft && <p className="text-caption text-cl-slate">Loading the saved draft…</p>}
          </section>
        ) : (
          <>
            {step === 2 && side.published && (
              <p className="text-body-sm text-cl-slate" data-note-live="">
                Version {side.published.version} is published. A new answer is saved as a draft; students keep seeing version {side.published.version} until you publish it.
              </p>
            )}
            {replacing[lang] && (
              <button type="button" className={cn(btnSecondary, "adm-btn-sm h-10")} onClick={() => setReplacing((x) => ({ ...x, [lang]: false }))} data-keep-draft="">
                Keep the saved draft
              </button>
            )}
            <StepCard n={1} title="Copy prompt" step="copy">
              <p className="text-body-sm text-cl-slate">
                {lang === "hi"
                  ? "The prompt includes the published English note. Paste it into your AI chat; it answers with the same note in Hindi."
                  : `The prompt tells the AI chat how ${examTitle} asks this topic and how to write the note.`}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" onClick={copyPrompt} disabled={copying} className={hasText ? btnSecondary : btnPrimary} data-copy-exam-note-prompt="">
                  {copying ? "Building the prompt…" : "Copy prompt"}
                </button>
                {promptMsg && (
                  <p role={promptMsg.ok ? "status" : "alert"} className={cn("text-body-sm", promptMsg.ok ? "text-success-800" : "text-danger-800")}>
                    {promptMsg.text}
                  </p>
                )}
              </div>
              <details className="mt-3" onToggle={(e) => showPrompt((e.currentTarget as HTMLDetailsElement).open)} data-full-prompt="">
                <summary className="focus-ring inline-flex min-h-12 cursor-pointer items-center rounded-badge text-body-sm font-semibold text-cl-blue-text">Show full prompt</summary>
                {prompts[lang] ? (
                  <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-card bg-cl-cloud p-3 text-caption text-cl-charcoal">{prompts[lang]}</pre>
                ) : (
                  <p className="mt-2 text-body-sm text-cl-slate">Loading the prompt…</p>
                )}
              </details>
            </StepCard>

            <StepCard n={2} title="Paste answer" step="paste">
              {lang === "en" ? (
                <>
                  <label htmlFor="note-paste" className="block text-body-sm font-semibold text-cl-charcoal">
                    The AI chat’s answer (English)
                  </label>
                  <textarea
                    id="note-paste"
                    value={pasteEn}
                    onChange={(e) => (setPasteEn(e.target.value), setCheckedEn(null))}
                    rows={10}
                    className={cn(field, "mt-1 h-auto min-h-48 w-full py-2 font-mono text-caption")}
                  />
                </>
              ) : (
                <>
                  <label htmlFor="note-paste-hi" className="block text-body-sm font-semibold text-cl-charcoal">
                    The AI chat’s answer (Hindi)
                  </label>
                  <textarea
                    id="note-paste-hi"
                    lang="hi"
                    data-content-field="exam-note-json"
                    value={pasteHi}
                    onChange={(e) => (setPasteHi(e.target.value), setCheckedHi(null))}
                    rows={10}
                    className={cn(field, "mt-1 h-auto min-h-48 w-full py-2 font-mono text-caption")}
                  />
                </>
              )}
              <details className="mt-3" data-answer-shape="">
                <summary className="focus-ring inline-flex min-h-12 cursor-pointer items-center rounded-badge text-body-sm font-semibold text-cl-blue-text">What the answer should look like</summary>
                <p className="mt-2 text-body-sm text-cl-slate">
                  One block of text that starts with {"{"} and ends with {"}"}: a title, a one-line summary, then short parts — headings, paragraphs, lists and tip boxes (at most 40). Paste the whole answer; text around it is ignored.
                </p>
                <pre className="mt-2 overflow-x-auto rounded-card bg-cl-cloud p-3 text-caption text-cl-charcoal">{example}</pre>
              </details>
            </StepCard>

            <StepCard n={3} title="Check & save draft" step="save">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className={hasText ? btnPrimary : btnSecondary}
                  onClick={() => runCheck(lang)}
                  disabled={check.busy || pending || !hasText}
                  aria-busy={check.busy || pending}
                  aria-describedby={!hasText ? "note-save-reason" : undefined}
                  data-check-save=""
                >
                  {check.busy ? "Checking…" : pending ? "Saving…" : "Check & save draft"}
                </button>
                {!hasText && (
                  <p id="note-save-reason" className="text-body-sm text-cl-slate" data-save-reason="">
                    Paste the answer in step 2 first.
                  </p>
                )}
              </div>
              <CheckRegion regionRef={en.regionRef}>{lang === "en" && checkedEn && !checkedEn.ok && <CheckProblems notice={checkedEn.notice} errors={checkedEn.errors} title="The answer has problems. Fix them (or ask the AI chat to), then check again." />}</CheckRegion>
              <CheckRegion regionRef={hi.regionRef}>{lang === "hi" && checkedHi && !checkedHi.ok && <CheckProblems notice={checkedHi.notice} errors={checkedHi.errors} title="The answer has problems. Fix them (or ask the AI chat to), then check again." />}</CheckRegion>
              {checked?.ok && pending && <p className="mt-3 text-body-sm text-cl-slate">The check passed. Saving the draft…</p>}
            </StepCard>
          </>
        )}
      </div>

      <Dialog
        open={confirm}
        onOpenChange={(o) => {
          if (!o && !pending) setConfirm(false);
        }}
        variant="sheet"
        title={`Publish the ${LANG_NAME[lang]} note?`}
        description={PUBLISH_CONFIRM}
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" data-publish-confirm="">
          <button type="button" className={btnSecondary} onClick={() => setConfirm(false)} disabled={pending}>
            Cancel
          </button>
          <button type="button" className={btnPrimary} onClick={publish} disabled={pending || !draft} data-publish-go="">
            {pending ? "Publishing…" : "Publish"}
          </button>
        </div>
      </Dialog>
    </>
  );
}
