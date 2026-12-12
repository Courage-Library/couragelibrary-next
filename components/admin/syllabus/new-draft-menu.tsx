"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Copy, FilePlus2, FileUp, Layers, Plus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Dialog } from "@/components/ui/dialog";
import { createSyllabusDraftAction } from "@/app/(site)/admin/syllabus/actions";
import { SyllabusImportDraft } from "@/components/admin/syllabus/import-draft";
import { Disclosure, btnPrimary, menuItem } from "@/components/admin/syllabus/syllabus-ui";
import type { SyllabusVersionRow } from "@/types/syllabus";
import type { SyllabusSetup } from "@/lib/syllabus/setup";

/**
 * ADMIN-UX-2 (owner decision 134): the page's one primary button. Its choices, in order:
 *   - Add subjects from pattern (exam by exam) — admin only, as the old "Exam by exam" box was (EXAM-INTAKE-1 E2)
 *   - Copy of published (vN) — recommended; Empty draft            → createSyllabusDraftAction (staff + admin)
 *   - Import JSON (advanced, contract v1)                           → the same SyllabusImportDraft as before
 *   - Cycle for the new draft
 * Visibility is UI only: every action authorizes itself on the server.
 */
export function NewDraftMenu({
  exam,
  cycles,
  versions,
  isAdmin,
  setup = null,
}: {
  exam: { id: string; slug: string; title: string };
  cycles: Array<{ id: string; cycle_year: number }>;
  versions: SyllabusVersionRow[];
  isAdmin: boolean;
  /** ADMIN-UX-2 fixes: without a pattern "Add subjects from pattern" is shown disabled, with a way to create one */
  setup?: SyllabusSetup | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // SYLLABUS-UI-1: start on the cycle of the live version (if any), so "copy of published" is available at once
  const live = versions.find((v) => v.status === "PUBLISHED" && v.is_active) ?? null;
  const [cycle, setCycle] = useState(live?.exam_cycle_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const cycleYear = (id: string | null) => cycles.find((c) => c.id === id)?.cycle_year;
  const published = versions.find((v) => v.status === "PUBLISHED" && v.is_active && (v.exam_cycle_id ?? "") === cycle) ?? null;

  const createDraft = (fromPublished: boolean) =>
    start(async () => {
      setError(null);
      const r = await createSyllabusDraftAction(exam.id, cycle || null, fromPublished && published ? published.id : null);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      // navigate outside the transition so a slow load never leaves the buttons pending
      setTimeout(() => router.push(`/admin/syllabus/${r.versionId}`), 0);
    });

  const copyNote = published
    ? "Start from what students see now — recommended"
    : live
      ? `Version ${live.version_number} is published for ${live.exam_cycle_id ? `the ${cycleYear(live.exam_cycle_id) ?? ""} cycle` : "all cycles"}. Choose that cycle below to copy it.`
      : "Nothing is published yet.";

  return (
    <div className="w-full sm:w-auto" data-new-draft-menu="">
      <Disclosure
        id="new-draft-panel"
        buttonClassName={`${btnPrimary} w-full sm:w-auto`}
        button={
          <>
            <Plus aria-hidden="true" className="size-4" />
            New draft
            <ChevronDown aria-hidden="true" className="size-4" />
          </>
        }
      >
        {(close) => (
          <div className="flex flex-col gap-0.5">
            {isAdmin && (
              <>
                {setup && !setup.hasPattern ? (
                  // ADMIN-UX-2 fixes (decision 134): not a dead link — say what is missing and offer the way to it
                  <div className={`${menuItem} cursor-default hover:bg-transparent`} aria-disabled="true" data-exam-intake-entry="" data-disabled="">
                    <Layers aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-fog" />
                    <span>
                      <span className="block font-medium text-cl-slate">Add subjects from pattern</span>
                      <span className="block text-caption text-cl-slate">
                        Needs a pattern first
                        {(setup.createPatternHref ?? setup.addCycleHref) && (
                          <>
                            {" · "}
                            <Link
                              href={(setup.createPatternHref ?? setup.addCycleHref)!}
                              onClick={close}
                              className="focus-ring rounded-badge font-semibold text-cl-blue-text underline underline-offset-2"
                              data-menu-create-pattern=""
                            >
                              {setup.createPatternHref ? "Create pattern" : "Add a cycle first"}
                            </Link>
                          </>
                        )}
                      </span>
                    </span>
                  </div>
                ) : (
                  <Link href={`/admin/syllabus/exams/${exam.id}`} className={menuItem} data-exam-intake-entry="" onClick={close}>
                    <Layers aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-slate" />
                    <span>
                      <span className="block font-medium">Add subjects from pattern</span>
                      <span className="block text-caption text-cl-slate">Build {exam.title} one subject at a time</span>
                    </span>
                  </Link>
                )}
                <hr className="my-1 border-cl-line" />
              </>
            )}
            <button type="button" className={menuItem} disabled={pending || !published} onClick={() => createDraft(true)} data-copy-published="">
              <Copy aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-slate" />
              <span>
                <span className="block font-medium">Copy of published{published ? ` (v${published.version_number})` : ""}</span>
                <span className="block text-caption text-cl-slate" data-cycle-note="">
                  {copyNote}
                </span>
              </span>
            </button>
            <button type="button" className={menuItem} disabled={pending} onClick={() => createDraft(false)}>
              <FilePlus2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-slate" />
              <span>
                <span className="block font-medium">Empty draft</span>
                <span className="block text-caption text-cl-slate">Start from nothing</span>
              </span>
            </button>
            <hr className="my-1 border-cl-line" />
            <button
              type="button"
              className={menuItem}
              disabled={pending}
              data-advanced-import=""
              onClick={() => {
                close();
                setImportOpen(true);
              }}
            >
              <FileUp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-slate" />
              <span>
                <span className="block font-medium">Import JSON</span>
                <span className="block text-caption text-cl-slate">Advanced · syllabus contract v1</span>
              </span>
            </button>
            <hr className="my-1 border-cl-line" />
            <div className="flex flex-col gap-1.5 px-3 py-2">
              <label htmlFor="new-draft-cycle" className="text-caption font-medium text-cl-slate">
                Cycle for the new draft
              </label>
              <select
                id="new-draft-cycle"
                value={cycle}
                onChange={(e) => setCycle(e.target.value)}
                disabled={pending}
                className="focus-ring h-12 w-full rounded-control border border-cl-line bg-cl-white px-3 text-body-sm font-medium text-cl-charcoal"
              >
                <option value="">All cycles (exam-wide)</option>
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.cycle_year} cycle
                  </option>
                ))}
              </select>
            </div>
            {pending && (
              <p className="px-3 pb-2 text-caption text-cl-slate" role="status">
                Creating the draft…
              </p>
            )}
            {error && (
              <div className="px-1.5 pb-1.5">
                <Alert tone="danger" live>
                  {error}
                </Alert>
              </div>
            )}
          </div>
        )}
      </Disclosure>
      <Dialog
        open={importOpen}
        onOpenChange={setImportOpen}
        variant="fullscreen"
        title="Import a syllabus JSON (contract v1)"
        description={`Creates one draft of ${exam.title}. Nothing is written until you choose Create draft.`}
      >
        <div className="mx-auto w-full max-w-4xl">
          <SyllabusImportDraft exam={exam} cycles={cycles} versions={versions} />
        </div>
      </Dialog>
    </div>
  );
}
