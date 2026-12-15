"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { CountTiles, StudioField } from "@/components/admin/studio/studio-page";
import { btnPrimary, btnSecondary, field } from "@/components/admin/exam-onboarding/exams-ui";
import { archiveExamAction, deleteExamDraftAction, evaluateExamDeletionEligibilityAction, publishExamAction } from "@/app/(site)/admin/exams/actions";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { deleteReasons } from "@/lib/admin/exam-page";
import type { ExamDeletionEligibilityReport } from "@/services/exam-onboarding/exam-onboarding.service";
import { ErrorLine } from "./parts";

interface ExamRef {
  id: string;
  title: string;
  slug: string;
  isActive: boolean;
}
interface ConfirmProps {
  exam: ExamRef;
  open: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** what depends on the exam, read by the server (admin only) each time a confirm opens; `given` = test fixtures only */
function useDependents(examId: string, open: boolean, given?: ExamDeletionEligibilityReport) {
  const [report, setReport] = useState<ExamDeletionEligibilityReport | null>(given ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || given) return;
    let current = true;
    setReport(null);
    setError(null);
    evaluateExamDeletionEligibilityAction(examId)
      .catch(() => null)
      .then((res) => {
        if (!current) return;
        if (res?.success && res.report) setReport(res.report);
        else setError(actionErrorMessage(res, "The numbers could not be read. Close this and try again."));
      });
    return () => {
      current = false;
    };
  }, [examId, open, given]);
  return { report, error };
}

export function PublishConfirm({ exam, cycleId, open, onClose, onDone }: ConfirmProps & { cycleId: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publish = async () => {
    setError(null);
    setBusy(true);
    const res = await publishExamAction(exam.id, cycleId).catch(() => null);
    setBusy(false);
    if (!res?.success) return setError(actionErrorMessage(res, "The exam could not be published. Please try again."));
    onDone(`${exam.title} is live.`);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Publish ${exam.title}?`}
      description={`Students can open /exams/${exam.slug} right away. The server checks everything once more first.`}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={btnPrimary} onClick={publish} disabled={busy} data-publish-confirm="">
            {busy ? "Publishing…" : "Publish exam"}
          </button>
        </>
      }
    >
      {error && <ErrorLine>{error}</ErrorLine>}
    </Dialog>
  );
}

export function ArchiveConfirm({ exam, open, onClose, onDone, given }: ConfirmProps & { given?: ExamDeletionEligibilityReport }) {
  const { report, error: readError } = useDependents(exam.id, open, given);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archive = async () => {
    setError(null);
    setBusy(true);
    const res = await archiveExamAction(exam.id).catch(() => null);
    setBusy(false);
    if (!res?.success) return setError(actionErrorMessage(res, "The exam could not be archived. Please try again."));
    onDone(`${exam.title} is archived. Students no longer see it.`);
  };
  const preparing = report?.dependencies.userExamGoals;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Archive ${exam.title}?`}
      description={exam.isActive ? "Students stop seeing this exam. Nothing is deleted, and you can publish it again." : "This exam is a draft, so students don't see it. There is nothing to archive."}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>
            {exam.isActive ? "Cancel" : "Close"}
          </button>
          {exam.isActive && (
            <button type="button" className={btnPrimary} onClick={archive} disabled={busy} data-archive-confirm="">
              {busy ? "Archiving…" : "Archive exam"}
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3" data-archive-facts="">
        <CountTiles
          label="Before you archive"
          className="lg:grid-cols-2"
          tiles={[
            { key: "status", label: "Status now", value: exam.isActive ? "Live" : "Draft" },
            { key: "preparing", label: "Students preparing", value: preparing },
          ]}
        />
        {readError && <ErrorLine>{readError}</ErrorLine>}
        {error && <ErrorLine>{error}</ErrorLine>}
      </div>
    </Dialog>
  );
}

/**
 * Delete: the server decides whether it is allowed (and re-checks, with the typed address, when it runs). The typed
 * confirm and the red button exist only here, and only when nothing depends on the exam (X-04).
 */
export function DeleteConfirm({ exam, open, onClose, given }: Omit<ConfirmProps, "onDone"> & { given?: ExamDeletionEligibilityReport }) {
  const router = useRouter();
  const { report, error: readError } = useDependents(exam.id, open, given);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) return;
    setTyped("");
    setError(null);
  }, [open]);
  const matches = typed.trim() === exam.slug;
  const remove = async (e: FormEvent) => {
    e.preventDefault();
    if (!report?.eligible || !matches) return;
    setError(null);
    setBusy(true);
    const res = await deleteExamDraftAction(exam.id, typed.trim()).catch(() => null);
    if (!res?.success) {
      setBusy(false);
      return setError(actionErrorMessage(res, "The exam could not be deleted. Please try again."));
    }
    router.push("/admin/exams");
    router.refresh();
  };
  const d = report?.dependencies;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Delete ${exam.title}?`}
      description={!report ? "Checking what depends on this exam…" : report.eligible ? "This removes the exam for good. It is allowed only because nothing depends on it:" : "This exam can't be deleted, because something depends on it:"}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>
            {report && !report.eligible ? "Close" : "Cancel"}
          </button>
          {report?.eligible && (
            // the admin button style has no solid red (its "danger" is red text): this one button carries the colour itself
            <button type="submit" form="delete-exam-form" className={btnPrimary} style={{ backgroundColor: "var(--color-danger-700)" }} disabled={!matches || busy} data-delete-confirm="">
              {busy ? "Deleting…" : "Delete exam"}
            </button>
          )}
        </>
      }
    >
      <form id="delete-exam-form" onSubmit={remove} noValidate className="flex flex-col gap-4">
        <CountTiles
          label="What depends on this exam"
          className="lg:grid-cols-2"
          tiles={[
            { key: "attempts", label: "Student attempts", value: d?.testAttempts },
            { key: "preparing", label: "Students preparing", value: d?.userExamGoals },
            { key: "mocks", label: "Mock tests", value: d?.mockTemplates },
            { key: "questions", label: "Questions", value: d?.questionMappings },
          ]}
        />
        {readError && <ErrorLine>{readError}</ErrorLine>}
        {report && !report.eligible && (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body-sm text-cl-charcoal" data-delete-reasons="">
            {deleteReasons(report).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {report?.eligible && (
          <>
            {(d?.knowledgeDocuments ?? 0) > 0 && <p className="text-body-sm text-cl-charcoal">Its {d?.knowledgeDocuments === 1 ? "guide is" : `${d?.knowledgeDocuments} guides are`} deleted too.</p>}
            <StudioField label={`Type ${exam.slug} to confirm`} htmlFor="delete-exam-typed">
              <input id="delete-exam-typed" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={exam.slug} className={cn(field, "w-full")} />
            </StudioField>
          </>
        )}
        {error && <ErrorLine>{error}</ErrorLine>}
      </form>
    </Dialog>
  );
}
