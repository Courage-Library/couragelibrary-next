"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { PillTabs } from "@/components/admin/pill-tabs";
import { btnPrimary, btnSecondary, card } from "@/components/admin/exam-onboarding/exams-ui";
import { ExamMdxArticleRenderer } from "@/components/exams/exam-mdx-article-renderer";
import { ExamModuleReaderView } from "@/components/exams/exam-module-reader-view";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { isSafeUrl } from "@/lib/content/safe-url";
import {
  approveExamDocVersionAction,
  compileExamDocVersionAction,
  createRevisionDraftAction,
  publishExamDocVersionAction,
  requestChangesExamDocVersionAction,
  submitDraftForReviewAction,
  saveKnowledgeReviewCheckAction,
  updateDraftPayloadAction,
  verifyExamSourceAction,
} from "@/actions/admin-exam-knowledge.actions";
import type { CandidatePublishedModule, ExamDocVersionHistoryItem, ExamKnowledgeDocumentSpec, ExamModuleKey, ExamSourceVerificationStatus } from "@/types/exam-knowledge";
import {
  ACTION_LABEL,
  CHECKLIST_ITEMS,
  STAGE_CHIP,
  STAGE_LABEL,
  authorLabel,
  docHref,
  docSections,
  docSlug,
  docSources,
  docStage,
  isCompleteChecklist,
  istDateTime,
  istDay,
  istDayYear,
  nextAction,
  sectionMarkdown,
  shortUrl,
} from "@/lib/admin/knowledge-view";
import { KnowledgeDraftEditor } from "./knowledge-draft-editor";
import { KnowledgeHistory } from "./knowledge-history";
import { KnowledgePill, Notice, StepBar } from "./knowledge-ui";
import { ReviewChecklist } from "./review-checklist";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

/**
 * ADMIN-UX-6 · screens 4–5 (approved design admin-knowledge-v2): one page per document version — header with the guide's
 * NAME (never the module code), a step bar (Draft · Review · Approved · Preview built · Published), and ONLY the next
 * action as the one blue primary:
 *   Draft → "Submit for review" (+ Save; the draft editor)        submitDraftForReviewAction / updateDraftPayloadAction
 *   Review → "Approve" (+ Request changes)                        approveExamDocVersionAction (saved checklist)   
 *                                                                 / requestChangesExamDocVersionAction
 *   Approved → "Build preview"                                    compileExamDocVersionAction (security scan unchanged)
 *   Preview built → "Publish…" — ALWAYS through its confirm       publishExamDocVersionAction (never automatic)
 *   Published → "New revision"                                    createRevisionDraftAction
 * The same server actions with the same guards; the service still decides every status change. Approve stays off until
 * 10/10, and the action refuses it otherwise. Inner tabs: Checklist · Content · Student preview · Sources · History.
 * AI content stays untrusted: markdown is rendered ONLY by ExamMdxArticleRenderer (the student renderer — no raw HTML),
 * every payload / registry URL goes through isSafeUrl. Hashes only in History. Dates in India time.
 */
type Tab = "checklist" | "content" | "preview" | "sources" | "history";

export interface DocumentDetail {
  version: {
    id: string;
    version_number: number;
    review_status: string;
    is_published: boolean;
    compiled_mdx: string | null;
    review_feedback: string | null;
    reviewed_at: string | null;
    published_at: string | null;
    created_at: string;
    updated_at: string;
    author_type: string | null;
    structured_payload: unknown;
  };
  document: {
    id: string;
    module_key: string;
    canonical_slug: string | null;
    exam_id: string;
    exam_cycle_id: string | null;
    current_published_version_id: string | null;
    exams?: { title?: string | null; slug?: string | null } | null;
    exam_cycles?: { cycle_year?: number | null } | null;
  };
  sources: Array<{ id: string; title: string | null; source_url: string | null; issuing_authority: string | null; verification_status: string | null }>;
  versionHistory: ExamDocVersionHistoryItem[];
}

export function KnowledgeDocument({ detail, savedChecks = [], moduleName, moduleSlug, backHref, backLabel }: { detail: DocumentDetail; savedChecks?: string[]; moduleName: string; moduleSlug: string | null; backHref: string; backLabel: string }) {
  const router = useRouter();
  const { version: v, document: d } = detail;
  const stage = docStage(v);
  const isCurrentPublished = v.id === d.current_published_version_id;
  const supersededLive = v.is_published && d.current_published_version_id && !isCurrentPublished ? d.current_published_version_id : null;
  const primary = nextAction(stage, { isCurrentPublished });
  const payload = useMemo(() => (v.structured_payload ?? {}) as ExamKnowledgeDocumentSpec, [v.structured_payload]);
  const title = payload?.metadata?.title?.trim() || moduleName;
  const examName = d.exams?.title || "Exam";
  const cycleYear = d.exam_cycles?.cycle_year ?? null;
  const slug = docSlug(d);
  const sections = docSections(payload);
  const sources = docSources(payload);
  const editable = stage === "DRAFT" && !v.is_published;

  const [tab, setTab] = useState<Tab>(stage === "REVIEW" ? "checklist" : stage === "DRAFT" ? "content" : stage === "REJECTED" ? "content" : "preview");
  const [checked, setChecked] = useState<Set<string>>(() => new Set(savedChecks));
  const [draft, setDraft] = useState<ExamKnowledgeDocumentSpec | null>(editable ? (JSON.parse(JSON.stringify(payload)) as ExamKnowledgeDocumentSpec) : null);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [dialog, setDialog] = useState<null | "publish" | "changes">(null);
  const [feedback, setFeedback] = useState("");
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; text: string; go?: string }>) =>
    start(async () => {
      setMessage(null);
      try {
        const r = await fn();
        setMessage({ kind: r.ok ? "ok" : "error", text: r.text });
        if (r.ok) {
          if (r.go) router.push(r.go);
          else router.refresh();
        }
      } catch {
        setMessage({ kind: "error", text: "Something went wrong. Nothing was changed." });
      }
    });

  const save = () =>
    run(async () => {
      if (!draft) return { ok: false, text: "Nothing to save." };
      const res = await updateDraftPayloadAction({ versionId: v.id, structuredPayload: draft });
      if (!res.success) return { ok: false, text: actionErrorMessage(res, "The draft could not be saved.") };
      setDirty(false);
      setSavedAt(new Date().toISOString());
      return { ok: true, text: "Draft saved." };
    });

  const submit = () =>
    run(async () => {
      if (dirty && draft) {
        const s = await updateDraftPayloadAction({ versionId: v.id, structuredPayload: draft });
        if (!s.success) return { ok: false, text: actionErrorMessage(s, "Your changes could not be saved, so the draft was not submitted.") };
        setDirty(false);
      }
      const res = await submitDraftForReviewAction({ versionId: v.id });
      return res.success ? { ok: true, text: "Submitted for review." } : { ok: false, text: actionErrorMessage(res, "The draft could not be submitted.") };
    });

  // ADMIN-SEC-1: every tick is saved on the server at once (the reviewer comes from the session); Approve sends only the
  // ids — the server approves from the SAVED points. A failed save puts the boxes back and says so.
  const saveChecks = (next: Set<string>, viaBulk: boolean) => {
    const before = checked;
    const added = CHECKLIST_ITEMS.map((i) => i.id).filter((id) => next.has(id) && (viaBulk || !before.has(id)));
    const removed = CHECKLIST_ITEMS.map((i) => i.id).filter((id) => !next.has(id) && before.has(id));
    setChecked(next);
    start(async () => {
      setMessage(null);
      try {
        for (const [pointIds, on] of [[added, true], [removed, false]] as const) {
          if (!pointIds.length) continue;
          const res = await saveKnowledgeReviewCheckAction({ versionId: v.id, pointIds: [...pointIds], checked: on, viaBulk: viaBulk && on });
          if (!res.success) {
            setChecked(before);
            setMessage({ kind: "error", text: actionErrorMessage(res, "The checklist could not be saved.") });
            return;
          }
        }
      } catch {
        setChecked(before);
        setMessage({ kind: "error", text: "The checklist could not be saved." });
      }
    });
  };

  const approve = () =>
    run(async () => {
      const ids = CHECKLIST_ITEMS.map((i) => i.id).filter((id) => checked.has(id));
      if (!isCompleteChecklist(ids)) return { ok: false, text: "Tick all 10 points first." };
      const res = await approveExamDocVersionAction({ versionId: v.id, documentId: d.id });
      return res.success ? { ok: true, text: "Approved. Next: build the student preview." } : { ok: false, text: actionErrorMessage(res, "The guide could not be approved.") };
    });

  const requestChanges = () =>
    run(async () => {
      if (!feedback.trim()) return { ok: false, text: "Write what needs to change." };
      const res = await requestChangesExamDocVersionAction({ versionId: v.id, feedback });
      setDialog(null);
      setFeedback("");
      return res.success ? { ok: true, text: "Sent back to draft with your notes." } : { ok: false, text: actionErrorMessage(res, "Changes could not be requested.") };
    });

  const build = () =>
    run(async () => {
      const res = await compileExamDocVersionAction(v.id);
      return res.success ? { ok: true, text: "Student preview built. Check it, then publish." } : { ok: false, text: actionErrorMessage(res, "The preview could not be built.") };
    });

  const publish = () =>
    run(async () => {
      const res = await publishExamDocVersionAction(v.id);
      setDialog(null);
      return res.success ? { ok: true, text: "Published. Students now see this version." } : { ok: false, text: actionErrorMessage(res, "The guide could not be published.") };
    });

  const revise = () =>
    run(async () => {
      const res = await createRevisionDraftAction({ documentId: d.id, baseVersionId: v.id });
      if (res.success && "newVersionId" in res && res.newVersionId) return { ok: true, text: "New revision draft created.", go: docHref(res.newVersionId as string) };
      return { ok: false, text: actionErrorMessage(res, "The revision could not be created.") };
    });

  const verify = (sourceId: string, status: ExamSourceVerificationStatus) =>
    run(async () => {
      const res = await verifyExamSourceAction({ sourceId, status });
      return res.success ? { ok: true, text: status === "SOURCE_VERIFIED" ? "Source marked as checked." : "Source marked as rejected." } : { ok: false, text: actionErrorMessage(res, "The source could not be updated.") };
    });

  const candidate: CandidatePublishedModule | null = useMemo(
    () =>
      v.compiled_mdx
        ? {
            documentId: d.id,
            versionId: v.id,
            moduleKey: d.module_key as ExamModuleKey,
            displayName: moduleName,
            title,
            description: payload?.metadata?.description || "",
            compiledMdx: v.compiled_mdx,
            faqs: Array.isArray(payload?.faqs) ? payload.faqs : [],
            officialSources: sources.map((s) => ({ title: s.title, issuingAuthority: s.authority || "Official authority", sourceUrl: s.href ?? "", publishedDate: s.publishedDate, sourceType: "OFFICIAL_NOTIFICATION" as const })),
            lastVerifiedDate: payload?.metadata?.lastVerifiedDate || null,
            publishedAt: v.published_at || v.updated_at,
          }
        : null,
    [v, d, moduleName, title, payload, sources],
  );

  const tabs = [
    { key: "checklist", label: "Checklist", count: stage === "REVIEW" ? `${checked.size}/10` : stage === "DRAFT" || stage === "REJECTED" ? undefined : "10/10" },
    { key: "content", label: editable ? "Edit content" : "Content", count: String(sections.length) },
    { key: "preview", label: "Student preview" },
    { key: "sources", label: "Sources", count: String(sources.length) },
    { key: "history", label: "History", count: String(detail.versionHistory.length || 1) },
  ];
  const panelId = "knowledge-doc-panel";
  const studentUrl = d.exams?.slug && moduleSlug ? `/exams/${d.exams.slug}${cycleYear && d.exam_cycle_id ? `/cycle/${cycleYear}` : ""}/${moduleSlug}` : null;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-10" data-knowledge-screen="document" data-knowledge-stage={stage}>
      <Link href={backHref} className="focus-ring inline-flex min-h-12 w-fit items-center gap-1.5 rounded-badge text-body-sm text-cl-slate hover:text-cl-charcoal">
        <ArrowLeft aria-hidden="true" className="size-4" /> {backLabel}
      </Link>

      {supersededLive && (
        <Notice kind="error">
          This is an older published version; a newer one is live.{" "}
          <Link href={docHref(supersededLive)} className="font-semibold underline">
            Open the live version
          </Link>
        </Notice>
      )}

      <StudioPageHeader
        title={title}
        description={
          <>
            <p data-knowledge-meta="">
              {examName} · {cycleYear ? `${cycleYear} cycle` : "Exam-wide"} · v{v.version_number} · from {authorLabel(v.author_type)} ·{" "}
              {stage === "PUBLISHED" && v.published_at ? `published ${istDay(v.published_at)}` : istDay(v.created_at)}
            </p>
            {slug && (
              <p className="mt-0.5 text-caption text-cl-slate" data-knowledge-slug="">
                Page address: {slug}
              </p>
            )}
          </>
        }
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2" data-knowledge-actions="">
            <KnowledgePill kind={STAGE_CHIP[stage]}>{v.is_published && !isCurrentPublished ? "Replaced" : STAGE_LABEL[stage]}</KnowledgePill>
            {primary === "SUBMIT" && (
              <>
                <button type="button" className={btnSecondary} onClick={save} disabled={pending || !dirty} data-doc-save="">
                  {pending ? "Saving…" : "Save"}
                </button>
                <button type="button" className={btnPrimary} onClick={submit} disabled={pending} data-doc-primary="SUBMIT">
                  {ACTION_LABEL.SUBMIT}
                </button>
              </>
            )}
            {primary === "APPROVE" && (
              <>
                <button type="button" className={btnSecondary} onClick={() => setDialog("changes")} disabled={pending} data-doc-changes="">
                  Request changes
                </button>
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={approve}
                  disabled={pending || checked.size !== CHECKLIST_ITEMS.length}
                  title={checked.size !== CHECKLIST_ITEMS.length ? "Tick all 10 checklist points first" : undefined}
                  data-doc-primary="APPROVE"
                >
                  {ACTION_LABEL.APPROVE}
                </button>
              </>
            )}
            {primary === "BUILD_PREVIEW" && (
              <button type="button" className={btnPrimary} onClick={build} disabled={pending} data-doc-primary="BUILD_PREVIEW">
                {pending ? "Building…" : ACTION_LABEL.BUILD_PREVIEW}
              </button>
            )}
            {primary === "PUBLISH" && (
              <>
                <button type="button" className={btnSecondary} onClick={build} disabled={pending} data-doc-rebuild="">
                  Rebuild preview
                </button>
                <button type="button" className={btnPrimary} onClick={() => setDialog("publish")} disabled={pending} data-doc-primary="PUBLISH">
                  {ACTION_LABEL.PUBLISH}
                </button>
              </>
            )}
            {primary === "NEW_REVISION" && (
              <>
                {studentUrl && (
                  <a href={studentUrl} target="_blank" rel="noopener" className={btnSecondary} data-doc-student="">
                    View on student site <ExternalLink aria-hidden="true" className="size-4" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
                <button type="button" className={btnPrimary} onClick={revise} disabled={pending} data-doc-primary="NEW_REVISION">
                  {ACTION_LABEL.NEW_REVISION}
                </button>
              </>
            )}
          </div>
        }
      />

      <StepBar stage={stage} />
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      {v.review_feedback && (stage === "DRAFT" || stage === "REVIEW") && (
        <div className={cn(card, "border-cl-blue-line bg-cl-blue-tint p-3.5 text-body-sm text-cl-charcoal")} data-doc-feedback="">
          <b>Reviewer notes{v.reviewed_at ? ` · ${istDateTime(v.reviewed_at)}` : ""}</b>
          <p className="mt-1 whitespace-pre-wrap">{v.review_feedback}</p>
        </div>
      )}

      <PillTabs label="Document" tabs={tabs} selected={tab} onSelect={(k) => setTab(k as Tab)} controls={panelId} idPrefix="doc-tab" data-doc-tabs="" />

      <div id={panelId} role="tabpanel" aria-labelledby={`doc-tab-${tab}`} className="min-w-0" data-doc-panel={tab}>
        {tab === "checklist" && (
          <div className={cn(card, "p-4")}>
            {stage === "REVIEW" ? (
              <ReviewChecklist
                checked={checked}
                onChange={(next, viaBulk) => saveChecks(next, viaBulk)}
                readOnly={false}
              />
            ) : stage === "DRAFT" || stage === "REJECTED" ? (
              <p className="text-body-sm text-cl-slate">The checklist is done during review, after the draft is submitted.</p>
            ) : (
              <>
                <ReviewChecklist checked={new Set(CHECKLIST_ITEMS.map((i) => i.id))} onChange={() => {}} readOnly />
                <p className="mt-3 text-caption text-cl-slate">All 10 points were confirmed at approval{v.reviewed_at ? ` (${istDateTime(v.reviewed_at)})` : ""}.</p>
              </>
            )}
          </div>
        )}

        {tab === "content" &&
          (editable && draft ? (
            <>
              <p className="mb-3 text-caption text-cl-slate" role="status">
                {dirty ? "Unsaved changes" : savedAt ? `Saved ${istDateTime(savedAt)}` : "Ready to edit"} · students do not see drafts.
              </p>
              <KnowledgeDraftEditor
                spec={draft}
                onChange={(next) => {
                  setDraft(next);
                  setDirty(true);
                }}
                defaultAuthority={sources[0]?.authority || "Official authority"}
              />
            </>
          ) : (
            <div className="flex min-w-0 flex-col gap-3" data-doc-content="">
              {sections.length === 0 && <p className="text-body-sm text-cl-slate">This version has no sections.</p>}
              {sections.map((s, i) => (
                <div key={i} className={cn(card, "min-w-0 p-4")} data-doc-section={i}>
                  {/* the student renderer: parsed to React nodes, no raw HTML, links through isSafeUrl */}
                  <ExamMdxArticleRenderer content={sectionMarkdown(s)} />
                </div>
              ))}
            </div>
          ))}

        {tab === "preview" &&
          (candidate ? (
            <div className={cn(card, "min-w-0 p-2 sm:p-4")} data-doc-preview="" data-student-preview="">
              <ExamModuleReaderView examSlug={d.exams?.slug || "exam"} examTitle={examName} moduleData={candidate} cycleYear={cycleYear ?? undefined} isPreview />
            </div>
          ) : (
            <div className={cn(card, "p-6")} data-doc-preview="none">
              <h2 className="text-h3 font-semibold text-cl-charcoal">No student preview yet</h2>
              <p className="mt-1 text-body-sm text-cl-slate">
                {stage === "APPROVED" ? "Use “Build preview” to make the student page from this version." : "The preview is built after approval. The Content tab shows the text as students will read it."}
              </p>
            </div>
          ))}

        {tab === "sources" && (
          <div className="flex min-w-0 flex-col gap-4" data-doc-sources={sources.length}>
            <div className={cn(card, "min-w-0 px-4 py-2")}>
              <h2 className="py-2 font-heading text-h3 font-semibold text-cl-charcoal">Sources in this guide ({sources.length})</h2>
              {sources.length === 0 && <p className="pb-3 text-body-sm text-cl-slate">This version cites no sources.</p>}
              <ul>
                {sources.map((s, i) => (
                  <li key={i} className="border-t border-cl-line py-2.5 text-body-sm" data-doc-source={s.href ? "link" : "text"}>
                    <b className="block text-cl-charcoal">{s.title}</b>
                    {s.authority && <span className="block text-caption text-cl-slate">{s.authority}</span>}
                    {s.href ? (
                      <a href={s.href} target="_blank" rel="noopener noreferrer" className="focus-ring break-all rounded-badge text-cl-blue-text hover:underline">
                        {shortUrl(s.href)}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : s.rawUrl ? (
                      <span className="block break-all text-caption text-danger-800">Not a safe link, not opened: {s.rawUrl}</span>
                    ) : (
                      <span className="block text-caption text-cl-slate">No link given</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            {detail.sources.length > 0 && (
              <details className={cn(card, "min-w-0 px-4 py-3")} data-doc-registry={detail.sources.length}>
                <summary className="focus-ring cursor-pointer rounded-badge font-semibold text-cl-charcoal">Exam source list ({detail.sources.length}) — shared by every guide of this exam</summary>
                <ul className="mt-2">
                  {detail.sources.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2 border-t border-cl-line py-2.5 text-body-sm">
                      <span className="min-w-0 flex-1">
                        <b className="block text-cl-charcoal">{r.title || "Untitled source"}</b>
                        {isSafeUrl(r.source_url) ? (
                          <a href={r.source_url.trim()} target="_blank" rel="noopener noreferrer" className="break-all text-caption text-cl-blue-text hover:underline">
                            {shortUrl(r.source_url.trim())}
                          </a>
                        ) : r.source_url ? (
                          <span className="block break-all text-caption text-danger-800">Not a safe link: {r.source_url}</span>
                        ) : null}
                      </span>
                      <KnowledgePill kind={r.verification_status === "SOURCE_VERIFIED" ? "published" : r.verification_status === "REJECTED" ? "rejected" : "none"}>
                        {r.verification_status === "SOURCE_VERIFIED" ? "Checked" : r.verification_status === "REJECTED" ? "Rejected" : "Not checked"}
                      </KnowledgePill>
                      {r.verification_status !== "SOURCE_VERIFIED" && (
                        <button type="button" className={btnSecondary} disabled={pending} onClick={() => verify(r.id, "SOURCE_VERIFIED")}>
                          Mark checked
                        </button>
                      )}
                      {r.verification_status !== "REJECTED" && (
                        <button type="button" className={cn(btnSecondary, "text-danger-700")} disabled={pending} onClick={() => verify(r.id, "REJECTED")}>
                          Reject
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {tab === "history" && <KnowledgeHistory versions={detail.versionHistory} currentId={v.id} />}
      </div>

      <Dialog
        open={dialog === "publish"}
        onOpenChange={(o) => {
          if (!o && !pending) setDialog(null);
        }}
        variant="sheet"
        title={`Publish v${v.version_number}?`}
        description={`Students will see this version of “${title}” for ${examName}. A published version is locked; later changes need a new revision.`}
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" data-publish-confirm="">
          <button type="button" className={btnSecondary} onClick={() => setDialog(null)} disabled={pending}>
            Cancel
          </button>
          <button type="button" className={btnPrimary} onClick={publish} disabled={pending} aria-busy={pending} data-publish-yes="">
            {pending ? "Publishing…" : "Publish"}
          </button>
        </div>
      </Dialog>

      <Dialog
        open={dialog === "changes"}
        onOpenChange={(o) => {
          if (!o && !pending) setDialog(null);
        }}
        variant="sheet"
        title="Request changes"
        description="The guide goes back to draft with your notes. The writer sees them on the draft."
      >
        <div className="flex flex-col gap-3" data-changes-confirm="">
          <label htmlFor="doc-feedback" className="text-caption font-medium text-cl-slate">
            What needs to change?
          </label>
          <textarea
            id="doc-feedback"
            rows={4}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="focus-ring w-full rounded-control border border-cl-line bg-cl-white p-2.5 text-body-sm text-cl-charcoal"
          />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={btnSecondary} onClick={() => setDialog(null)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={btnPrimary} onClick={requestChanges} disabled={pending || !feedback.trim()} data-changes-yes="">
              Send back to draft
            </button>
          </div>
        </div>
      </Dialog>

      <p className="sr-only" aria-live="polite">
        {stage === "PUBLISHED" ? `Published ${istDayYear(v.published_at)}` : ""}
      </p>
    </div>
  );
}
