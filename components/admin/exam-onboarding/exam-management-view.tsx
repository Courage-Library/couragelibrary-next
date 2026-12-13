"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { ConductingOrgItem } from "@/services/exam-onboarding/exam-onboarding.service";
import { ExamLogoBadge } from "@/components/exams/exam-logo-badge";
import { examLogo } from "@/lib/logos/exam-logo";
import { cn } from "@/components/ui/cn";
import { examsHref, type CategoryOption, type ExamListFilters, type ExamListRow, type ExamStatusFilter } from "@/lib/admin/exams-list-core";
import { AddExamButton } from "./add-exam-dialog";
import { ExamRowMenu } from "./exam-row-menu";
import { ExamsFilterBar } from "./exams-filter-bar";
import { btnSecondary, card, chipOff, chipOn, pillDraft, pillLive } from "./exams-ui";

/**
 * ADMIN-UX-3 (owner, approved design admin-exams-v2): /admin/exams as one compact table — one row per exam with its
 * logo, name (→ Manage) and address, conducting body, category, cycle, Setup chips (Pattern · Syllabus · questions ·
 * mocks), status, a "Manage" button and a ⋯ menu. The server has already filtered and sorted the rows from the URL
 * (internal QA exams only with ?internal=1). Conducting bodies moved to their own tab (/admin/exams/bodies).
 */
interface Props {
  rows: ExamListRow[];
  counts: Record<ExamStatusFilter, number>;
  filters: ExamListFilters;
  categories: CategoryOption[];
  conductingOrgs?: ConductingOrgItem[];
  /** EXAM-LOGO-1: admins manage logos; staff see them read-only */
  canEditLogos?: boolean;
  /** HOME-1 (128): the categories a new exam may be put in */
  categoryOptions?: { id: string; name: string }[];
  /** the exams read failed: say so, never an empty list */
  loadFailed?: boolean;
}

const cycleQuery = (e: ExamListRow) => (e.cycle ? `&cycleId=${e.cycle.id}` : "");
const manageHref = (e: ExamListRow) => `/admin/exams/onboarding?examId=${e.id}${cycleQuery(e)}`;
const guidesHref = (e: ExamListRow) => `/admin/exams/knowledge?examId=${e.id}${cycleQuery(e)}`;

function SetupChip({ on, text, srText }: { on: boolean | null; text: string; srText: string }) {
  return (
    <span className={on ? chipOn : chipOff} data-setup={on === null ? "unknown" : on ? "on" : "off"}>
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{srText}</span>
    </span>
  );
}

function SetupCell({ s }: { s: ExamListRow["setup"] }) {
  const n = (v: number | null, one: string, many: string) => (v === null ? `— ${many}` : `${v} ${v === 1 ? one : many}`);
  return (
    <div className="flex flex-nowrap gap-1.5" data-setup-cell="">
      <SetupChip on={s.pattern} text={`${s.pattern ? "✓" : "○"} Pattern`} srText={s.pattern === null ? "Pattern: could not be read" : s.pattern ? "Pattern: set" : "Pattern: missing"} />
      <SetupChip on={s.syllabus} text={`${s.syllabus ? "✓" : "○"} Syllabus`} srText={s.syllabus === null ? "Syllabus: could not be read" : s.syllabus ? "Syllabus: published" : "Syllabus: not published"} />
      <SetupChip on={s.questions === null ? null : s.questions > 0} text={n(s.questions, "Q", "Q")} srText={s.questions === null ? "Questions: could not be read" : `${s.questions} published questions`} />
      <SetupChip on={s.mocks === null ? null : s.mocks > 0} text={n(s.mocks, "mock", "mocks")} srText={s.mocks === null ? "Mocks: could not be read" : `${s.mocks} published mocks`} />
    </div>
  );
}

export function ExamManagementView({ rows, counts, filters, categories, conductingOrgs = [], canEditLogos = false, categoryOptions = [], loadFailed = false }: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const filtered = filters.q !== "" || filters.category !== "" || filters.status !== "all";

  return (
    <div className="flex w-full min-w-0 flex-col gap-5 pb-10" data-admin-exams="">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-h1 font-semibold text-cl-charcoal">Exams</h1>
          <p className="mt-1 text-body-sm text-cl-slate">Every exam, its setup progress, and where to manage it.</p>
        </div>
        <AddExamButton conductingOrgs={conductingOrgs} categoryOptions={categoryOptions} />
      </div>

      <ExamsFilterBar filters={filters} counts={counts} categories={categories} />

      {notice && (
        <p role="status" className="rounded-control border border-success-200 bg-success-50 px-3 py-3 text-body-sm text-success-800">
          {notice}
        </p>
      )}

      {loadFailed ? (
        <div role="alert" className={cn(card, "p-6 text-body-sm text-cl-charcoal")} data-exams-error="">
          The exams could not be loaded. Reload the page to try again.
        </div>
      ) : (
        <div className={cn(card, "min-w-0 overflow-hidden")}>
          <div className="relative overflow-x-auto" data-exams-scroller="">
            <table className="w-full min-w-[60rem] border-collapse text-body-sm" data-exams-table="">
              <caption className="sr-only">
                Exams{filters.internal ? ", internal (QA) exams included" : ""} — {rows.length} shown
              </caption>
              <thead>
                <tr className="border-b border-cl-line text-left">
                  {["Exam", "Conducting body", "Category", "Cycle", "Setup", "Status"].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-3 py-3 text-caption font-medium uppercase tracking-wide text-cl-slate">
                      {h}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((exam) => {
                  const logo = examLogo({ override: { path: exam.logoOverridePath, alt: exam.logoOverrideAlt }, org: { path: exam.body.logoPath, alt: exam.body.logoAlt } });
                  return (
                    <tr key={exam.id} className="border-b border-cl-line last:border-b-0" data-exam-row={exam.slug} data-internal={exam.isInternal ? "" : undefined}>
                      <td className="px-3 py-3 align-middle">
                        <div className="flex items-center gap-3">
                          {/* LOGO-PLACEMENT: the logo immediately before the exam name */}
                          <ExamLogoBadge logo={logo} name={exam.body.name} size="xs" />
                          <div className="min-w-0">
                            <Link href={manageHref(exam)} className="focus-ring rounded-badge font-semibold text-cl-charcoal hover:text-cl-blue-text hover:underline" data-exam-name="">
                              {exam.title}
                            </Link>
                            <div className="font-mono text-caption text-cl-slate">/exams/{exam.slug}</div>
                            {!exam.logoOverridePath && !exam.body.logoPath && (
                              <span className="mt-1 inline-flex rounded-badge border border-danger-200 bg-danger-50 px-2 py-0.5 text-caption font-semibold text-danger-800" data-logo-missing="">
                                Logo missing
                              </span>
                            )}
                            {exam.isInternal && (
                              <span className={cn(pillDraft, "mt-1")} data-internal-tag="">
                                Internal (QA)
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 align-middle text-cl-slate">{exam.body.name}</td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle text-cl-charcoal">{exam.category.name}</td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle text-cl-charcoal">{exam.cycle ? exam.cycle.year : <span className="text-cl-slate">—</span>}</td>
                      <td className="px-3 py-3 align-middle">
                        <SetupCell s={exam.setup} />
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <span className={exam.isActive ? pillLive : pillDraft} data-status-pill={exam.isActive ? "live" : "draft"}>
                          {exam.isActive ? "Live" : "Draft"}
                        </span>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <div className="flex items-center justify-end gap-2">
                          <Link href={manageHref(exam)} className={btnSecondary} aria-label={`Manage ${exam.title}`} data-exam-manage="">
                            Manage
                          </Link>
                          <ExamRowMenu
                            exam={{ id: exam.id, title: exam.title, slug: exam.slug, isActive: exam.isActive, bodyName: exam.body.name, guides: exam.guides }}
                            guidesHref={guidesHref(exam)}
                            canEditLogos={canEditLogos}
                            currentOverride={examLogo({ override: { path: exam.logoOverridePath, alt: exam.logoOverrideAlt } })}
                            onNotice={setNotice}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center" data-exams-empty="">
                      <p className="text-body-sm font-semibold text-cl-charcoal">{filtered ? "No exams match these filters." : "No exams yet."}</p>
                      {filtered && (
                        <Link href={examsHref(filters, { q: "", category: "", status: "all" })} className={cn(btnSecondary, "mt-3")}>
                          Clear filters
                        </Link>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
