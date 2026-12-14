"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { field } from "@/components/admin/exam-onboarding/exams-ui";
import { EmptyState, Initials, PlanTag, RoleTag, TestTag, panelCard } from "@/components/admin/inbox/ui";
import { JOINED_OPTIONS, PLAN_OPTIONS, ROLE_OPTIONS, studentsHref, type StudentDirectoryView, type StudentQuery } from "@/lib/admin/students-core";
import { istDate, relativeDay, relativeDayInline } from "@/lib/admin/students-view";
import { getStudentDetailAction } from "@/app/(site)/admin/students/actions";
import { StudentPanel, type DetailLoader } from "./student-panel";

/**
 * ADMIN-UX-13 (item 149): the Students list — live search (name, e-mail, username), Plan / Role / Joined filters, "Show test
 * accounts" (off by default), the table (student, plan, role tag for Staff / Admin only, joined, last active) and the
 * right panel. The query lives in the URL (the server filters the same rows it counts); no Auth ID, no sync column.
 */
const SEARCH_DELAY_MS = 300;

export function StudentsBrowser({ view, nowMs, initialStudentId = null, load = getStudentDetailAction as DetailLoader }: { view: StudentDirectoryView; nowMs: number; initialStudentId?: string | null; load?: DetailLoader }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(view.query.q);
  const [open, setOpen] = useState<string | null>(initialStudentId);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const query = view.query;

  const go = useCallback((next: Partial<StudentQuery>) => start(() => router.replace(studentsHref({ ...query, page: 1, ...next }), { scroll: false })), [query, router]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const onSearch = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: v.trim().toLowerCase() }), SEARCH_DELAY_MS);
  };

  const pages = Math.max(1, Math.ceil(view.total / view.perPage));
  const from = view.total === 0 ? 0 : (query.page - 1) * view.perPage + 1;
  const to = Math.min(view.total, query.page * view.perPage);
  const active = view.rows.find((r) => r.id === open);

  return (
    <div className="flex flex-col gap-4" data-students-browser="">
      <div className={`${panelCard} flex flex-col gap-3 p-4`} role="search" aria-label="Find students">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor="students-q" className="text-body-sm font-medium text-cl-charcoal">
              Search
            </label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
              <input
                id="students-q"
                type="search"
                value={q}
                onChange={(e) => onSearch(e.target.value)}
                placeholder="Name, e-mail or username"
                autoComplete="off"
                className={`${field} w-full pl-9`}
                data-students-search=""
              />
            </div>
          </div>
          {(
            [
              ["students-plan", "Plan", "plan", PLAN_OPTIONS],
              ["students-role", "Role", "role", ROLE_OPTIONS],
              ["students-joined", "Joined", "joined", JOINED_OPTIONS],
            ] as const
          ).map(([id, label, key, options]) => (
            <div key={id} className="flex flex-col gap-1">
              <label htmlFor={id} className="text-body-sm font-medium text-cl-charcoal">
                {label}
              </label>
              <select id={id} className={`${field} min-w-36`} value={query[key]} onChange={(e) => go({ [key]: e.target.value } as Partial<StudentQuery>)} data-students-filter={key}>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <label className="flex min-h-10 items-center gap-2 self-start text-body-sm text-cl-charcoal">
          <input type="checkbox" className="focus-ring size-5 accent-cl-blue" checked={query.test} onChange={(e) => go({ test: e.target.checked })} data-show-test="" />
          Show test accounts
        </label>
      </div>

      {view.loadError && (
        <p role="alert" className="rounded-control border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm font-medium text-danger-800">
          The student list could not be loaded. Please reload the page.
        </p>
      )}
      {view.capped && (
        <p role="status" className="rounded-control border border-cl-line bg-cl-white px-4 py-3 text-body-sm text-cl-charcoal">
          There are more accounts than this page can read at once (50,000), so the list may be incomplete and the counts are not shown.
        </p>
      )}

      <div className={`${panelCard} overflow-hidden`} aria-busy={pending}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cl-line px-4 py-3">
          <p className="text-body-sm font-semibold text-cl-charcoal" role="status" data-students-total="">
            {view.total.toLocaleString("en-IN")} {view.total === 1 ? "account" : "accounts"}
            {view.total > 0 ? ` · showing ${from}–${to}` : ""}
          </p>
          {view.testHidden > 0 && (
            <p className="text-caption text-cl-slate" data-test-hidden="">
              {view.testHidden} test {view.testHidden === 1 ? "account" : "accounts"} hidden
            </p>
          )}
        </div>

        {view.rows.length === 0 ? (
          <EmptyState title={query.q ? "No student matches" : "No students here"}>{query.q ? "Try a shorter name, part of the e-mail, or a username." : "Change the filters to see more accounts."}</EmptyState>
        ) : (
          <table className="w-full text-left text-body-sm" data-students-table="">
            <caption className="sr-only">Students</caption>
            <thead className="hidden border-b border-cl-line bg-cl-cloud text-caption font-semibold text-cl-slate md:table-header-group">
              <tr>
                <th scope="col" className="px-4 py-2.5">Student</th>
                <th scope="col" className="px-3 py-2.5">Plan</th>
                <th scope="col" className="px-3 py-2.5">Role</th>
                <th scope="col" className="px-3 py-2.5">Joined</th>
                <th scope="col" className="px-4 py-2.5">Last active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cl-line">
              {view.rows.map((r) => (
                <tr key={r.id} className="grid grid-cols-[1fr_auto] gap-x-3 px-4 py-3 hover:bg-cl-cloud md:table-row md:p-0" data-student-row="">
                  <td className="min-w-0 md:px-4 md:py-3">
                    <button type="button" onClick={() => setOpen(r.id)} className="focus-ring flex min-h-12 w-full min-w-0 items-center gap-3 rounded-control text-left" aria-label={`Open ${r.name}`}>
                      <Initials text={r.initials} />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-cl-charcoal">{r.name}</span>
                        <span className="block truncate text-caption text-cl-slate">{r.email || "No e-mail"}</span>
                      </span>
                      {r.isTest && <TestTag />}
                    </button>
                  </td>
                  <td className="self-center md:px-3 md:py-3">
                    <PlanTag plan={r.plan} />
                  </td>
                  <td className="col-span-2 flex flex-wrap gap-x-3 gap-y-1 pl-12 text-caption text-cl-slate md:hidden">
                    <RoleTag role={r.role} />
                    <span>Joined {istDate(r.joinedAt)}</span>
                    <span>Active {relativeDayInline(r.lastActiveAt, nowMs)}</span>
                  </td>
                  <td className="hidden md:table-cell md:px-3 md:py-3">
                    <RoleTag role={r.role} />
                  </td>
                  <td className="hidden whitespace-nowrap text-cl-charcoal md:table-cell md:px-3 md:py-3">{istDate(r.joinedAt)}</td>
                  <td className="hidden whitespace-nowrap text-cl-charcoal md:table-cell md:px-4 md:py-3">{relativeDay(r.lastActiveAt, nowMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-body-sm">
          <span className="text-cl-slate">
            Page {query.page} of {pages}
          </span>
          <span className="flex gap-2">
            {query.page > 1 && (
              <Link href={studentsHref({ ...query, page: query.page - 1 })} className="focus-ring inline-flex min-h-12 items-center rounded-control border border-cl-line bg-cl-white px-4 font-semibold text-cl-charcoal">
                Previous
              </Link>
            )}
            {query.page < pages && (
              <Link href={studentsHref({ ...query, page: query.page + 1 })} className="focus-ring inline-flex min-h-12 items-center rounded-control border border-cl-line bg-cl-white px-4 font-semibold text-cl-charcoal">
                Next
              </Link>
            )}
          </span>
        </nav>
      )}

      <StudioDrawer open={open !== null} onClose={() => setOpen(null)} title={active?.name ?? "Student"} subtitle={active ? <PlanTag plan={active.plan} /> : undefined}>
        {open && <StudentPanel studentId={open} load={load} nowMs={nowMs} />}
      </StudioDrawer>
    </div>
  );
}
