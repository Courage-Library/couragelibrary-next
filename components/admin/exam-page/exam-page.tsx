"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { ProgressBar } from "@/components/ui/progress";
import { AdminCrumbLabel } from "@/components/admin/admin-crumb-label";
import { PillTabs } from "@/components/admin/pill-tabs";
import { RowMenu } from "@/components/admin/patterns/row-menu";
import { StudioPageHeader, StudioPanel, studioQuietAction, tileNumberClass } from "@/components/admin/studio/studio-page";
import { ExamLogoDrawer } from "@/components/admin/exam-onboarding/exam-logo-override";
import { btnIcon, btnPrimary, btnSecondary, pillDraft, pillLive } from "@/components/admin/exam-onboarding/exams-ui";
import { ExamLogoBadge } from "@/components/exams/exam-logo-badge";
import { EXAM_TABS, TAB_STATE_TEXT, nextExamTab, publishState, readinessLine, tabStates, type ExamPageReport, type ExamSyllabusNumbers, type ExamTabKey, type TabState } from "@/lib/admin/exam-page";
import type { ExamLogo } from "@/lib/logos/exam-logo";
import type { ConductingOrgItem, ExamDeletionEligibilityReport, ExamPostItem, OnboardingKnowledgeModuleStatus } from "@/services/exam-onboarding/exam-onboarding.service";
import { AiPromptButton } from "./ai-prompt-button";
import { ArchiveConfirm, DeleteConfirm, PublishConfirm } from "./exam-confirms";
import { TabCycle, type ExamCycle } from "./tab-cycle";
import { TabDetails, type ExamDetails } from "./tab-details";
import { TabGuides } from "./tab-guides";
import { TabOverview } from "./tab-overview";
import { TabPosts } from "./tab-posts";
import { TabSyllabus } from "./tab-syllabus";

export interface ExamPageCan {
  publish: boolean;
  archive: boolean;
  delete: boolean;
  logo: boolean;
  coverage: boolean;
}

export interface ExamPageProps {
  exam: { id: string; isActive: boolean; bodyName: string | null; categoryName: string | null; logo: ExamLogo | null; logoOverride: ExamLogo | null; /** there is a student page to open */ viewable: boolean } & ExamDetails;
  /** RBAC-FIX R-A: each control by its own permission (publish / archive / delete are owner-only; logo exams.branding;
   *  coverage = the Coverage & launch page, for the Overview fix link) */
  can: ExamPageCan;
  /** just added: the same tabs with a "Next →" through them */
  isNew: boolean;
  initialTab: ExamTabKey;
  orgs: ConductingOrgItem[];
  categories: { id: string; name: string }[];
  cycle: ExamCycle | null;
  /** the cycles could not be read */
  cycleUnreadable: boolean;
  /** null = could not be read */
  posts: ExamPostItem[] | null;
  syllabus: ExamSyllabusNumbers;
  guides: OnboardingKnowledgeModuleStatus[] | null;
  sourcesVerified: number | null;
  report: ExamPageReport;
  /** test fixtures only: the server's answer for the archive / delete confirms */
  dependents?: ExamDeletionEligibilityReport;
}

const DOT: Record<TabState, string> = { blocked: "bg-danger-600", advice: "bg-warning-600", ok: "bg-success-600" };

/**
 * ADMIN-UX-17 (owner decision 160): ONE page per exam (it replaced the 6-step wizard). Header + readiness line always on
 * screen, six tabs. What passes, what blocks and what may be published, archived or deleted is decided on the server;
 * hiding a button here is for clarity only.
 */
export function ExamPage({ exam, can, isNew, initialTab, orgs, categories, cycle, cycleUnreadable, posts, syllabus, guides, sourcesVerified, report, dependents }: ExamPageProps) {
  const router = useRouter();
  const [tab, setTab] = useState<ExamTabKey>(initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"publish" | "archive" | "delete" | "logo" | null>(null);
  const [dirtyDetails, setDirtyDetails] = useState(false);
  const [dirtyCycle, setDirtyCycle] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const states = tabStates(report);
  const line = readinessLine(report);
  const publish = publishState(report);
  const dirty = dirtyDetails || dirtyCycle;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const select = (key: string) => {
    const next = EXAM_TABS.find((t) => t.key === key)?.key;
    if (!next) return;
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.delete("step");
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url); // a reload keeps the tab
  };
  /** from a Fix → or Next →: the tab opens and the keyboard lands in it */
  const go = (key: ExamTabKey) => {
    select(key);
    requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "nearest" });
    });
  };
  // EXAM-CHECK-SYLLABUS-READ: Reload re-runs every server read + check (router.refresh); the transition shows "Checking…"
  // until the new result is on screen (before, nothing visible happened and the same answer came back).
  const [checking, startChecking] = useTransition();
  const reload = () => startChecking(() => router.refresh());
  const done = useCallback(
    (message: string) => {
      setDialog(null);
      setNotice(message);
      router.refresh();
    },
    [router],
  );
  const closeDialog = useCallback(() => setDialog(null), []);

  const ai = (key: ExamTabKey): ReactNode => <AiPromptButton tab={key} examId={exam.id} examName={exam.title} cycleYear={cycle?.cycleYear} />;
  const unsaved: Partial<Record<ExamTabKey, boolean>> = { details: dirtyDetails, cycle: dirtyCycle };
  const tabs = EXAM_TABS.map((t) => ({
    key: t.key,
    // relative: the hidden state text stays inside the scrolling tab row (else a phone page scrolls sideways)
    label: (
      <span className="relative inline-flex items-center gap-2">
        <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT[states[t.key]])} data-tab-state={states[t.key]} />
        {t.label}
        <span className="sr-only"> ({TAB_STATE_TEXT[states[t.key]]})</span>
      </span>
    ),
    count: unsaved[t.key] ? "unsaved" : undefined,
  }));
  // Details and Cycle stay mounted while hidden, so an unsaved change survives a look at another tab
  const PANELS: Record<ExamTabKey, ReactNode> = {
    overview: <TabOverview examId={exam.id} report={report} canAdminFix={can.coverage} ai={ai("overview")} onGo={go} onReload={reload} checking={checking} />,
    details: (
      <TabDetails
        examId={exam.id}
        isActive={exam.isActive}
        details={{ title: exam.title, slug: exam.slug, orgId: exam.orgId, categoryId: exam.categoryId, description: exam.description }}
        orgs={orgs}
        categories={categories}
        ai={ai("details")}
        onDirty={setDirtyDetails}
        onSaved={setNotice}
      />
    ),
    cycle: <TabCycle examId={exam.id} cycle={cycle} unreadable={cycleUnreadable} ai={ai("cycle")} onDirty={setDirtyCycle} onSaved={setNotice} onReload={reload} checking={checking} />,
    posts: <TabPosts examId={exam.id} posts={posts} ai={ai("posts")} onSaved={setNotice} onReload={reload} checking={checking} />,
    syllabus: <TabSyllabus examId={exam.id} state={report.syllabusState} numbers={syllabus} ai={ai("syllabus")} onReload={reload} checking={checking} />,
    guides: <TabGuides examId={exam.id} cycleId={cycle?.id ?? null} modules={guides} sourcesVerified={sourcesVerified} ai={ai("guides")} />,
  };
  const next = nextExamTab(tab);
  const ref = { id: exam.id, title: exam.title, slug: exam.slug, isActive: exam.isActive };
  // the ⋯ menu holds only what the viewer may do (no menu when nothing is left)
  const menu = [
    ...(can.logo ? [{ label: "Change logo", onSelect: () => setDialog("logo") }] : []),
    ...(can.archive ? [{ label: "Archive exam…", onSelect: () => setDialog("archive") }] : []),
    ...(can.delete ? [{ label: "Delete exam…", onSelect: () => setDialog("delete"), danger: true }] : []),
  ];

  return (
    <div className="flex flex-col gap-4 font-sans text-cl-charcoal" data-exam-page="">
      <AdminCrumbLabel label={exam.title} />
      <div className="flex items-start gap-4">
        <ExamLogoBadge logo={exam.logo} name={exam.title} size="md" priority />
        <div className="min-w-0 flex-1">
          <StudioPageHeader
            title={exam.title}
            meta={<span className={exam.isActive ? pillLive : pillDraft}>{exam.isActive ? "Live" : "Draft"}</span>}
            description={
              <>
                {[`/exams/${exam.slug}`, exam.bodyName, exam.categoryName].filter(Boolean).join(" · ")}
                {exam.viewable && (
                  <a href={`/exams/${exam.slug}`} target="_blank" rel="noopener" className="focus-ring ml-2 inline-flex rounded-badge font-medium text-cl-blue-text underline-offset-2 hover:underline" data-view-page="">
                    View page <span aria-hidden="true">↗</span>
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </>
            }
            actions={
              menu.length > 0 && <RowMenu label={`More actions for ${exam.title}`} triggerClass={btnIcon} items={menu} />
            }
            primary={
              can.publish && (
                <button type="button" className={btnPrimary} disabled={publish.disabled} title={publish.reason ?? undefined} aria-describedby={publish.reason ? "publish-reason" : undefined} onClick={() => setDialog("publish")} data-publish="">
                  Publish…
                </button>
              )
            }
          />
          {can.publish && publish.reason && (
            <p id="publish-reason" className="sr-only">
              {publish.reason}
            </p>
          )}
        </div>
      </div>

      {notice && (
        <p role="status" className="rounded-control border border-success-200 bg-success-50 px-4 py-3 text-body-sm text-success-800" data-exam-notice="">
          {notice}
        </p>
      )}

      <StudioPanel className="flex flex-wrap items-center gap-x-4 gap-y-2" data-readiness-line="">
        <span className={tileNumberClass}>{report.readinessScore}%</span>
        <ProgressBar label="Ready" value={report.readinessScore} hideLabel showValue={false} className="w-36" />
        <p className="min-w-0 flex-1 basis-60 text-body-sm text-cl-charcoal">
          <strong className={cn("font-semibold", line.blocked && "text-danger-700")}>{line.lead}</strong> {line.rest}
          {!can.publish && !exam.isActive && " The owner publishes the exam."}
        </p>
        <button type="button" className={cn(studioQuietAction, "max-sm:-ml-3")} onClick={() => go("overview")} data-see-checks="">
          See all checks <span aria-hidden="true">→</span>
        </button>
      </StudioPanel>

      <PillTabs label="Exam sections" tabs={tabs} selected={tab} onSelect={select} controls="exam-panel" idPrefix="exam-tab" data-exam-tabs="" />

      <div ref={panel} id="exam-panel" role="tabpanel" aria-labelledby={`exam-tab-${tab}`} tabIndex={-1} className="scroll-mt-20 outline-none">
        {EXAM_TABS.map((t) => (
          <div key={t.key} hidden={t.key !== tab} data-exam-tab={t.key}>
            {PANELS[t.key]}
          </div>
        ))}
        {isNew && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3" data-new-exam-next="">
            <p className="text-body-sm text-cl-slate">{next ? "New exam: go through the tabs in order. Save each one before you move on." : "That was the last tab."}</p>
            <button type="button" className={btnSecondary} onClick={() => go(next?.key ?? "overview")}>
              {next ? `Next: ${next.label}` : "Back to Overview"} <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
      </div>

      <>
        {can.publish && <PublishConfirm exam={ref} cycleId={cycle?.id ?? null} open={dialog === "publish"} onClose={closeDialog} onDone={done} />}
        {can.archive && <ArchiveConfirm exam={ref} open={dialog === "archive"} onClose={closeDialog} onDone={done} given={dependents} />}
        {can.delete && <DeleteConfirm exam={ref} open={dialog === "delete"} onClose={closeDialog} given={dependents} />}
        {can.logo && dialog === "logo" && <ExamLogoDrawer examId={exam.id} examTitle={exam.title} bodyName={exam.bodyName ?? "its conducting body"} current={exam.logoOverride} onClose={closeDialog} onDone={done} />}
      </>
    </div>
  );
}
