"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { btnPrimary } from "@/components/admin/exam-onboarding/exams-ui";
import { Facts, Initials, PanelSection, PlanTag, RoleTag, TestTag } from "@/components/admin/inbox/ui";
import { istDate, relativeDay, type StudentDetail } from "@/lib/admin/students-view";

/**
 * ADMIN-UX-13 (item 149): the Students right panel — plan + "Give Library Pro…", read-only activity from existing data, open
 * tickets, account basics and history. NO role change anywhere (owner scope). The detail is read on open through the
 * admin-only getStudentDetailAction (one student, no per-row reads).
 */
export type DetailLoader = (id: string) => Promise<{ ok: true; data: StudentDetail } | { ok: false; error?: string; message?: string }>;

const NA = "Not available";
const num = (n: number | null, unit = "") => (n === null ? NA : `${n.toLocaleString("en-IN")}${unit}`);

export function StudentPanel({ studentId, load, nowMs }: { studentId: string; load: DetailLoader; nowMs: number }) {
  const [state, setState] = useState<{ id: string; detail: StudentDetail | null; error: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    load(studentId)
      .then((r) => live && setState({ id: studentId, detail: r.ok ? r.data : null, error: r.ok ? null : (r.error ?? r.message ?? "This account could not be loaded.") }))
      .catch(() => live && setState({ id: studentId, detail: null, error: "This account could not be loaded." }));
    return () => {
      live = false;
    };
  }, [studentId, load]);

  if (!state || state.id !== studentId) {
    return (
      <p role="status" className="py-8 text-body-sm text-cl-slate">
        Loading…
      </p>
    );
  }
  if (!state.detail) {
    return (
      <p role="alert" className="py-8 text-body-sm font-medium text-danger-800">
        {state.error}
      </p>
    );
  }
  const d = state.detail;
  const a = d.activity;
  return (
    <div className="flex flex-col" data-student-panel={d.id}>
      <div className="flex items-center gap-3 pb-2">
        <Initials text={d.name.slice(0, 1).toUpperCase() + (d.name.split(/\s+/)[1]?.[0] ?? "").toUpperCase()} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-body font-semibold text-cl-charcoal">{d.name}</p>
          <p className="truncate text-body-sm text-cl-slate">{d.email || "No e-mail"}</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <RoleTag role={d.role} />
          {d.isTest && <TestTag />}
        </div>
      </div>

      <PanelSection title="Plan" data-panel-plan="">
        {d.plan === null ? (
          <p className="text-body-sm text-cl-slate">{NA}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-body-sm text-cl-charcoal">
            <PlanTag plan={d.plan.kind} />
            {d.plan.kind === "pro" && (
              <span>
                {d.plan.source === "LIBRARY" ? "Library Pro" : "Pro"} {d.plan.until ? `until ${istDate(d.plan.until)}` : "with no end date"}
              </span>
            )}
          </div>
        )}
        <Link href={`/admin/students/library-pro?member=${encodeURIComponent(d.id)}`} className={`${btnPrimary} self-start`} data-give-pro="">
          Give Library Pro…
        </Link>
      </PanelSection>

      <PanelSection title="Activity" data-panel-activity="">
        <dl className="grid grid-cols-2 gap-3">
          {(
            [
              ["Mocks taken", num(a.mocksTaken)],
              ["Average accuracy", a.mocksTaken === 0 ? "No mocks yet" : a.averageAccuracy === null ? NA : `${a.averageAccuracy}%`],
              ["Mistake Vault", a.mistakeVault === null ? NA : `${a.mistakeVault} ${a.mistakeVault === 1 ? "question" : "questions"}`],
              ["Exam preparing", a.examPreparing === null ? NA : a.examPreparing || "Not chosen"],
              ["Last active", relativeDay(a.lastActiveAt, nowMs)],
            ] as Array<[string, string]>
          ).map(([k, v]) => (
            <div key={k} className="rounded-control bg-cl-cloud p-3">
              <dt className="text-caption text-cl-slate">{k}</dt>
              <dd className="text-body-sm font-semibold text-cl-charcoal">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-caption text-cl-slate">Read-only. Last active is the last sign-in.</p>
      </PanelSection>

      <PanelSection title="Support" data-panel-tickets="">
        <p className="text-body-sm text-cl-charcoal">
          {d.openTickets === null ? NA : d.openTickets === 0 ? "No open tickets." : `${d.openTickets} open ${d.openTickets === 1 ? "ticket" : "tickets"}.`}{" "}
          {d.openTickets ? (
            <Link href="/admin/support" className="focus-ring font-semibold text-cl-blue-text underline">
              Open tickets
            </Link>
          ) : null}
        </p>
      </PanelSection>

      <PanelSection title="Account" data-panel-account="">
        <Facts
          rows={[
            ["Username", d.username ? `@${d.username}` : "Not set"],
            ["Joined", istDate(d.joinedAt)],
            ["Last sign-in", d.lastActiveAt ? istDate(d.lastActiveAt) : "Never"],
            ["Language", d.language ?? NA],
            ["Profile", d.hasProfile ? "Complete" : "Missing — the student has not finished sign-up"],
          ]}
        />
      </PanelSection>

      <PanelSection title="History" data-panel-history="">
        {d.history === null ? (
          <p className="text-body-sm text-cl-slate">{NA}</p>
        ) : (
          <ol className="flex flex-col gap-2 text-body-sm">
            {d.history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-2">
                <span className="text-cl-charcoal">
                  {h.kind} · {istDate(h.from)} – {h.to ? istDate(h.to) : "no end date"}
                </span>
                <span className="text-cl-slate">{h.state === "active" ? "Active" : h.state === "ended early" ? "Ended early" : "Ended"}</span>
              </li>
            ))}
            <li className="flex justify-between gap-2">
              <span className="text-cl-charcoal">Joined Courage Library</span>
              <span className="text-cl-slate">{istDate(d.joinedAt)}</span>
            </li>
          </ol>
        )}
      </PanelSection>
    </div>
  );
}
