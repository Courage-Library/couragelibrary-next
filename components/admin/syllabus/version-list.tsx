"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ChevronRight, MoreHorizontal } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatDateShort } from "@/lib/format";
import { archiveSyllabusVersionAction } from "@/app/(site)/admin/syllabus/actions";
import type { SyllabusVersionCounts } from "@/lib/syllabus/version-counts";
import type { SyllabusVersionRow } from "@/types/syllabus";
import { SyllabusSetupSteps } from "@/components/admin/syllabus/setup-steps";
import type { SyllabusSetup } from "@/lib/syllabus/setup";
import { Disclosure, SOURCE_LABEL, btnIcon, btnSecondary, card, cycleTierLabel, menuItem, versionLabel } from "@/components/admin/syllabus/syllabus-ui";

/**
 * ADMIN-UX-2 (owner decision 134; mockup admin-syllabus-v2): one exam's syllabus at a glance.
 *   - the newest DRAFT is a "Draft" card (warning tone, per BRAND-1 B-08) with Continue (owner D2); admins archive it from its ⋯ (owner D3)
 *   - every live version (PUBLISHED + active; normally one, one per tier at most) is a card: "Live — students see this",
 *     Open, and for admins ⋯ › Archive behind a confirm that names the version
 *   - four count tiles per live card (read server-side for exactly that version)
 *   - every other version in "Older versions" (collapsed)
 * Visibility is UI only: archiveSyllabusVersionAction is admin-only on the server.
 */
export function SyllabusVersionList({
  exam,
  cycles,
  versions,
  publishers,
  counts,
  isAdmin,
  loadError,
  setup = null,
}: {
  exam: { id: string; slug: string; title: string };
  cycles: Array<{ id: string; cycle_year: number }>;
  versions: SyllabusVersionRow[];
  /** SYLLABUS-UI-1: who published, as a display name (never the e-mail) */
  publishers: Record<string, { name: string; at: string }>;
  /** live version id → its counts (null = could not be read) */
  counts: Record<string, SyllabusVersionCounts | null>;
  isAdmin: boolean;
  loadError: boolean;
  /** ADMIN-UX-2 fixes: the two set-up steps for an exam with no syllabus (null = the pattern check could not be read) */
  setup?: SyllabusSetup | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<SyllabusVersionRow | null>(null);

  const liveVersions = versions.filter((v) => v.status === "PUBLISHED" && v.is_active);
  const draft = versions.filter((v) => v.status === "DRAFT").sort((a, b) => b.version_number - a.version_number)[0] ?? null;
  const carded = new Set([...liveVersions.map((v) => v.id), ...(draft ? [draft.id] : [])]);
  const older = versions.filter((v) => !carded.has(v.id));

  const archive = () =>
    start(async () => {
      if (!archiveTarget) return;
      const r = await archiveSyllabusVersionAction(archiveTarget.id);
      const n = archiveTarget.version_number;
      setArchiveTarget(null);
      if (!r.ok) {
        setMessage({ tone: "danger", text: r.message });
        return;
      }
      setMessage({ tone: "success", text: `Version ${n} archived.` });
      setTimeout(() => router.refresh(), 0);
    });

  const otherLive = archiveTarget ? liveVersions.filter((v) => v.id !== archiveTarget.id) : [];
  const archiveDescription = !archiveTarget
    ? ""
    : archiveTarget.status === "PUBLISHED"
      ? `${exam.title} · Version ${archiveTarget.version_number} is live. ${
          otherLive.length
            ? `Students of its cycle and tier will see ${otherLive.map((v) => `version ${v.version_number}`).join(" or ")} instead.`
            : "Students will have no syllabus until another version is published."
        } Archived versions cannot be edited or restored.`
      : `${exam.title} · Version ${archiveTarget.version_number} becomes read-only. Archived versions cannot be edited or restored.`;

  const moreMenu = (v: SyllabusVersionRow) =>
    isAdmin ? (
      <Disclosure
        id={`more-${v.id}`}
        ariaLabel={`More actions for version ${v.version_number}`}
        buttonClassName={btnIcon}
        panelClassName="w-60"
        button={<MoreHorizontal aria-hidden="true" className="size-5" />}
      >
        {(close) => (
          <button
            type="button"
            className={`${menuItem} items-center text-danger-700`}
            data-archive-version={v.id}
            onClick={() => {
              close();
              setArchiveTarget(v);
            }}
          >
            <Archive aria-hidden="true" className="size-4 shrink-0" />
            Archive version {v.version_number}…
          </button>
        )}
      </Disclosure>
    ) : null;

  return (
    <section aria-label={`Syllabus of ${exam.title}`} className="flex flex-col gap-4" data-syllabus-overview="">
      {loadError && (
        <Alert tone="danger" title="Versions could not be loaded.">
          Reload the page. Nothing was changed.
        </Alert>
      )}
      {message && (
        <Alert tone={message.tone} live>
          {message.text}
        </Alert>
      )}

      {draft && (
        <article
          aria-labelledby={`card-${draft.id}`}
          className="flex flex-wrap items-center gap-4 rounded-card border border-warning-200 bg-warning-50 p-5"
          data-draft-card=""
        >
          <div className="min-w-0 flex-1 basis-64">
            <span className="inline-flex items-center gap-1.5 rounded-badge bg-cl-white px-2.5 py-0.5 text-caption font-semibold text-warning-800">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
              Draft — in progress
            </span>
            <h2 id={`card-${draft.id}`} className="mt-1.5 font-heading text-h3 font-semibold text-cl-charcoal">
              {exam.title} · Version {draft.version_number}
            </h2>
            <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-cl-slate">
              <span>
                Cycle <b className="font-medium text-cl-charcoal">{cycleTierLabel(draft, cycles)}</b>
              </span>
              <span>
                Started <b className="font-medium text-cl-charcoal">{formatDateShort(draft.created_at)}</b>
              </span>
              <span>
                Source <b className="font-medium text-cl-charcoal">{SOURCE_LABEL[draft.source_kind] ?? draft.source_kind}</b>
              </span>
            </p>
          </div>
          <div className="flex gap-2">
            {/* ADMIN-BUTTONS-1: one primary per screen — the header's New draft; Continue is secondary */}
            <Link href={`/admin/syllabus/${draft.id}`} className={btnSecondary}>
              Continue
              <span className="sr-only"> version {draft.version_number}</span>
            </Link>
            {moreMenu(draft)}
          </div>
        </article>
      )}

      {liveVersions.map((v) => {
        const pub = publishers[v.id];
        const c = counts[v.id] ?? null;
        return (
          <div key={v.id} className="flex flex-col gap-3" data-live-version={v.id}>
            <article aria-labelledby={`card-${v.id}`} className={`${card} flex flex-wrap items-center gap-4 p-5`} data-live-card="">
              <div className="min-w-0 flex-1 basis-64">
                <span className="inline-flex items-center gap-1.5 rounded-badge bg-cl-result-green-surface px-2.5 py-0.5 text-caption font-semibold text-cl-result-green-text">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                  Live — students see this
                </span>
                <h2 id={`card-${v.id}`} className="mt-1.5 font-heading text-h3 font-semibold text-cl-charcoal">
                  {exam.title} · Version {v.version_number}
                </h2>
                <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-cl-slate">
                  <span>
                    Cycle <b className="font-medium text-cl-charcoal">{cycleTierLabel(v, cycles)}</b>
                  </span>
                  {v.published_at && (
                    <span>
                      Published <b className="font-medium text-cl-charcoal">{formatDateShort(v.published_at)}</b>
                      {pub ? (
                        <>
                          {" "}
                          by <b className="font-medium text-cl-charcoal">{pub.name}</b>
                        </>
                      ) : null}
                    </span>
                  )}
                  <span>
                    Source <b className="font-medium text-cl-charcoal">{SOURCE_LABEL[v.source_kind] ?? v.source_kind}</b>
                  </span>
                </p>
              </div>
              <div className="flex gap-2">
                <Link href={`/admin/syllabus/${v.id}`} className={btnSecondary}>
                  Open
                  <span className="sr-only"> version {v.version_number}</span>
                </Link>
                {moreMenu(v)}
              </div>
            </article>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={`Version ${v.version_number} in numbers`} data-count-tiles="">
              {(
                [
                  ["Subjects", c?.subjects],
                  ["Topics", c?.topics],
                  ["Subtopics", c?.subtopics],
                  ["Questions linked", c?.questionsLinked],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className={`${card} flex flex-col-reverse gap-1 px-4 py-3.5`}>
                  <dt className="text-body-sm text-cl-slate">{label}</dt>
                  <dd className="font-heading text-h2 font-light tabular-nums text-cl-charcoal">
                    {typeof n === "number" ? (
                      n.toLocaleString("en-IN")
                    ) : (
                      <>
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">not available</span>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}

      {versions.length === 0 && !loadError && setup ? (
        <SyllabusSetupSteps examTitle={exam.title} setup={setup} />
      ) : versions.length === 0 && !loadError ? (
        <div className={`${card} flex flex-col gap-1 border-dashed p-6`} data-empty-state="">
          <h2 className="font-heading text-h3 font-semibold text-cl-charcoal">No syllabus for {exam.title} yet</h2>
          <p className="text-body-sm text-cl-slate">Students see no syllabus for this exam. Start one with New draft.</p>
        </div>
      ) : (
        liveVersions.length === 0 &&
        !loadError && (
          <div className={`${card} border-dashed p-5 text-body-sm text-cl-slate`} data-no-live="">
            <b className="font-semibold text-cl-charcoal">Nothing is live.</b> Students see no syllabus for {exam.title} until a version is
            published.
          </div>
        )
      )}

      {older.length > 0 && (
        <details className={`${card} group`} data-older-versions="">
          <summary className="focus-ring flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-card px-5 py-3 text-body-sm font-semibold text-cl-charcoal [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 text-cl-slate transition-transform duration-120 ease-standard group-open:rotate-90" />
            Older versions ({older.length})
          </summary>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-body-sm">
              <caption className="sr-only">Older syllabus versions of {exam.title}</caption>
              <thead className="text-caption uppercase tracking-wide text-cl-slate">
                <tr className="border-t border-cl-line">
                  <th scope="col" className="px-5 py-2.5 font-medium">Version</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Cycle</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Source</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Published</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {older.map((v) => {
                  const pub = publishers[v.id];
                  return (
                    <tr key={v.id} className="border-t border-cl-line">
                      <th scope="row" className="px-5 py-3 font-medium text-cl-charcoal">
                        {versionLabel(v)}
                      </th>
                      <td className="whitespace-nowrap px-5 py-3">
                        <span
                          className={`inline-flex rounded-badge px-2.5 py-0.5 text-caption font-semibold ${
                            v.status === "DRAFT" ? "bg-warning-50 text-warning-800" : "bg-cl-cloud text-cl-slate"
                          }`}
                        >
                          {v.status === "DRAFT" ? "Draft" : v.status === "PUBLISHED" ? "Published" : "Archived"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-cl-slate">{cycleTierLabel(v, cycles)}</td>
                      <td className="px-5 py-3 text-cl-slate">{SOURCE_LABEL[v.source_kind] ?? v.source_kind}</td>
                      <td className="px-5 py-3 text-cl-slate">
                        {v.published_at ? (
                          <>
                            {formatDateShort(v.published_at)}
                            {pub ? <span className="block text-caption">by {pub.name}</span> : null}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-5 py-1.5">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/admin/syllabus/${v.id}`}
                            className="focus-ring inline-flex min-h-12 items-center rounded-badge px-2 font-medium text-cl-blue-text underline-offset-2 hover:underline"
                          >
                            {v.status === "DRAFT" ? "Open editor" : "View"}
                            <span className="sr-only"> version {v.version_number}</span>
                          </Link>
                          {isAdmin && v.status !== "ARCHIVED" && (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget(v)}
                              aria-label={`Archive version ${v.version_number}`}
                              className="focus-ring inline-flex min-h-12 items-center rounded-badge px-2 font-medium text-danger-700 underline-offset-2 hover:underline"
                            >
                              Archive
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <Dialog
        open={archiveTarget !== null}
        onOpenChange={(o) => !o && setArchiveTarget(null)}
        title={`Archive ${exam.title} · Version ${archiveTarget?.version_number ?? ""}?`}
        description={archiveDescription}
        footer={
          <>
            <Button variant="secondary" className="h-12" onClick={() => setArchiveTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" className="h-12" onClick={archive} loading={pending} data-archive-confirm="">
              Archive version {archiveTarget?.version_number ?? ""}
            </Button>
          </>
        }
      />
    </section>
  );
}
