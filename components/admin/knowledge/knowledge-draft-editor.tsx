"use client";

import { useId } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { btnIcon, btnSecondary, card, field } from "@/components/admin/exam-onboarding/exams-ui";
import { EXAM_KNOWLEDGE_SECTION_TYPES, type ExamKnowledgeDocumentSpec, type ExamKnowledgeSectionType, type ExamSourceType } from "@/types/exam-knowledge";
import { isSafeUrl } from "@/lib/content/safe-url";

/**
 * ADMIN-UX-6: the draft editor of the document page (draft state only) — the same fields the old "Revision Authoring
 * Workbench" edited (title, category, description; sections with heading / type / markdown / callouts; FAQs; sources).
 * It only edits the local copy: saving is the page's "Save" (updateDraftPayloadAction — the service sanitises citation
 * artifacts and refuses anything that is not a draft, unchanged). A source URL that isSafeUrl refuses is flagged here; it
 * is never rendered as a link anywhere.
 */
type Spec = ExamKnowledgeDocumentSpec;

const textarea = "focus-ring w-full rounded-control border border-cl-line bg-cl-white p-2.5 text-body-sm text-cl-charcoal";
const label = "text-caption font-medium text-cl-slate";

export function KnowledgeDraftEditor({ spec, onChange, defaultAuthority }: { spec: Spec; onChange: (next: Spec) => void; defaultAuthority: string }) {
  const uid = useId();
  const sections = spec.contentSections || [];
  const faqs = spec.faqs || [];
  const sources = spec.officialSources || [];

  const setMeta = (k: string, v: string) => onChange({ ...spec, metadata: { ...spec.metadata, [k]: v } });
  const setSections = (next: typeof sections) => onChange({ ...spec, contentSections: next });
  const setSection = (i: number, patch: Record<string, unknown>) => setSections(sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    [next[i], next[j]] = [next[j], next[i]];
    setSections(next);
  };
  const setFaqs = (next: typeof faqs) => onChange({ ...spec, faqs: next });
  const setSources = (next: typeof sources) => onChange({ ...spec, officialSources: next });

  return (
    <div className="flex min-w-0 flex-col gap-4" data-knowledge-editor="">
      <section className={cn(card, "flex min-w-0 flex-col gap-3 p-4")} aria-labelledby={`${uid}-about`}>
        <h3 id={`${uid}-about`} className="font-heading text-h3 font-semibold text-cl-charcoal">
          About this guide
        </h3>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${uid}-title`} className={label}>
              Title
            </label>
            <input id={`${uid}-title`} className={field} value={spec.metadata?.title || ""} onChange={(e) => setMeta("title", e.target.value)} />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${uid}-cat`} className={label}>
              Exam category
            </label>
            <input id={`${uid}-cat`} className={field} value={spec.metadata?.targetExamCategory || ""} onChange={(e) => setMeta("targetExamCategory", e.target.value)} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${uid}-desc`} className={label}>
            Short description
          </label>
          <textarea id={`${uid}-desc`} rows={2} className={textarea} value={spec.metadata?.description || ""} onChange={(e) => setMeta("description", e.target.value)} />
        </div>
      </section>

      <section className={cn(card, "flex min-w-0 flex-col gap-3 p-4")} aria-labelledby={`${uid}-sec`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${uid}-sec`} className="font-heading text-h3 font-semibold text-cl-charcoal">
            Sections ({sections.length})
          </h3>
          <button
            type="button"
            className={btnSecondary}
            onClick={() =>
              setSections([
                ...sections,
                { id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, heading: "New section", sectionType: "SUMMARY" as ExamKnowledgeSectionType, bodyMarkdown: "", calloutNotes: [] },
              ])
            }
          >
            <Plus aria-hidden="true" className="size-4" /> Add section
          </button>
        </div>
        {sections.map((s, i) => (
          <div key={s.id || i} className="flex min-w-0 flex-col gap-2 rounded-control border border-cl-line p-3" data-editor-section={i}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                <label htmlFor={`${uid}-h-${i}`} className={label}>
                  Heading
                </label>
                <input id={`${uid}-h-${i}`} className={field} value={s.heading || ""} onChange={(e) => setSection(i, { heading: e.target.value })} />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${uid}-t-${i}`} className={label}>
                  Kind
                </label>
                <select id={`${uid}-t-${i}`} className={field} value={s.sectionType} onChange={(e) => setSection(i, { sectionType: e.target.value })}>
                  {EXAM_KNOWLEDGE_SECTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </div>
              <button type="button" className={btnIcon} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move section ${i + 1} up`}>
                <ArrowUp aria-hidden="true" className="size-4" />
              </button>
              <button type="button" className={btnIcon} onClick={() => move(i, 1)} disabled={i === sections.length - 1} aria-label={`Move section ${i + 1} down`}>
                <ArrowDown aria-hidden="true" className="size-4" />
              </button>
              <button type="button" className={cn(btnIcon, "adm-btn-danger text-danger-700")} onClick={() => window.confirm(`Remove section ${i + 1}?`) && setSections(sections.filter((_, j) => j !== i))} aria-label={`Remove section ${i + 1}`}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </div>
            <label htmlFor={`${uid}-b-${i}`} className={label}>
              Text (markdown)
            </label>
            <textarea id={`${uid}-b-${i}`} rows={6} className={cn(textarea, "font-mono text-caption")} value={s.bodyMarkdown || ""} onChange={(e) => setSection(i, { bodyMarkdown: e.target.value })} />
            {(s.calloutNotes || []).map((c, ci) => (
              <div key={ci} className="flex min-w-0 flex-col gap-1.5 rounded-control bg-cl-cloud p-2.5">
                <div className="flex flex-wrap items-end gap-2">
                  <select
                    aria-label="Note kind"
                    className={field}
                    value={c.variant}
                    onChange={(e) => setSection(i, { calloutNotes: (s.calloutNotes || []).map((x, k) => (k === ci ? { ...x, variant: e.target.value } : x)) })}
                  >
                    <option value="INFO">Info</option>
                    <option value="WARNING">Warning</option>
                    <option value="CRITICAL">Important</option>
                  </select>
                  <input
                    aria-label="Note title"
                    className={cn(field, "min-w-0 flex-1 basis-48")}
                    value={c.title || ""}
                    onChange={(e) => setSection(i, { calloutNotes: (s.calloutNotes || []).map((x, k) => (k === ci ? { ...x, title: e.target.value } : x)) })}
                  />
                  <button
                    type="button"
                    className={cn(btnIcon, "adm-btn-danger text-danger-700")}
                    aria-label="Remove note"
                    onClick={() => window.confirm("Remove this note?") && setSection(i, { calloutNotes: (s.calloutNotes || []).filter((_, k) => k !== ci) })}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </button>
                </div>
                <textarea
                  aria-label="Note text"
                  rows={2}
                  className={textarea}
                  value={c.body || ""}
                  onChange={(e) => setSection(i, { calloutNotes: (s.calloutNotes || []).map((x, k) => (k === ci ? { ...x, body: e.target.value } : x)) })}
                />
              </div>
            ))}
            <button
              type="button"
              className={cn(btnSecondary, "self-start")}
              onClick={() => setSection(i, { calloutNotes: [...(s.calloutNotes || []), { variant: "INFO", title: "Important note", body: "" }] })}
            >
              <Plus aria-hidden="true" className="size-4" /> Add note
            </button>
          </div>
        ))}
      </section>

      <section className={cn(card, "flex min-w-0 flex-col gap-3 p-4")} aria-labelledby={`${uid}-faq`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${uid}-faq`} className="font-heading text-h3 font-semibold text-cl-charcoal">
            Questions ({faqs.length})
          </h3>
          <button type="button" className={btnSecondary} onClick={() => setFaqs([...faqs, { question: "", answer: "" }])}>
            <Plus aria-hidden="true" className="size-4" /> Add question
          </button>
        </div>
        {faqs.map((f, i) => (
          <div key={i} className="flex min-w-0 flex-col gap-1.5 rounded-control border border-cl-line p-3">
            <div className="flex items-end gap-2">
              <input aria-label={`Question ${i + 1}`} className={cn(field, "min-w-0 flex-1")} value={f.question} onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
              <button type="button" className={cn(btnIcon, "adm-btn-danger text-danger-700")} aria-label={`Remove question ${i + 1}`} onClick={() => window.confirm(`Remove question ${i + 1}?`) && setFaqs(faqs.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </div>
            <textarea aria-label={`Answer ${i + 1}`} rows={2} className={textarea} value={f.answer} onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
          </div>
        ))}
      </section>

      <section className={cn(card, "flex min-w-0 flex-col gap-3 p-4")} aria-labelledby={`${uid}-src`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${uid}-src`} className="font-heading text-h3 font-semibold text-cl-charcoal">
            Sources ({sources.length})
          </h3>
          <button
            type="button"
            className={btnSecondary}
            onClick={() => setSources([...sources, { title: "", url: "", issuingAuthority: defaultAuthority, sourceType: "OFFICIAL_NOTIFICATION" as ExamSourceType }])}
          >
            <Plus aria-hidden="true" className="size-4" /> Add source
          </button>
        </div>
        {sources.map((s, i) => {
          const bad = Boolean(s.url) && !isSafeUrl(s.url);
          return (
            <div key={i} className="grid min-w-0 gap-2 rounded-control border border-cl-line p-3 sm:grid-cols-[1fr_1fr_auto]">
              <input aria-label={`Source ${i + 1} title`} placeholder="Title" className={field} value={s.title} onChange={(e) => setSources(sources.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
              <input aria-label={`Source ${i + 1} organisation`} placeholder="Organisation" className={field} value={s.issuingAuthority || ""} onChange={(e) => setSources(sources.map((x, j) => (j === i ? { ...x, issuingAuthority: e.target.value } : x)))} />
              <button type="button" className={cn(btnIcon, "adm-btn-danger text-danger-700")} aria-label={`Remove source ${i + 1}`} onClick={() => window.confirm(`Remove source ${i + 1}?`) && setSources(sources.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
              <div className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                <input
                  aria-label={`Source ${i + 1} link`}
                  placeholder="https://…"
                  aria-invalid={bad || undefined}
                  className={cn(field, bad && "border-danger-200")}
                  value={s.url}
                  onChange={(e) => setSources(sources.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))}
                />
                {bad && <span className="text-caption text-danger-800">This is not a safe web link (https:// …). It will not be shown as a link.</span>}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
