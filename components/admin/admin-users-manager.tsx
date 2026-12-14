import React from "react";
import type { StudentDirectoryView } from "@/lib/admin/students-core";
import { CountCard } from "@/components/admin/inbox/ui";
import { StudentsBrowser } from "@/components/admin/students/students-browser";
import type { DetailLoader } from "@/components/admin/students/student-panel";

/**
 * ADMIN-UX-13 (item 149): Admin › Students. Server component: the H1, the four counts and the missing-profile warning; the
 * list + panel is the client StudentsBrowser (plain rows only). The counts and the list come from the SAME scanned rows
 * (lib/admin/students-core.ts) and leave out every test account (isTestAccount, lib/admin/test-accounts.ts); a count
 * that cannot be trusted shows "Not available", never an undercount. No Auth ID, no sync column, no role change.
 */
export function AdminUsersManager({ view, nowMs, initialStudentId = null, load }: { view: StudentDirectoryView; nowMs: number; initialStudentId?: string | null; load?: DetailLoader }) {
  const c = view.counts;
  return (
    <div className="flex max-w-6xl flex-col gap-5 pb-12" data-students-page="">
      <header>
        <h1 className="text-h1 font-semibold text-cl-charcoal">Students</h1>
        <p className="mt-1 text-body-sm text-cl-slate">Everyone who has signed up. Test accounts are left out of the counts.</p>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-student-counts="">
        <CountCard label="Students" value={c ? c.students : null} />
        <CountCard label="Joined this week" value={c ? c.joinedThisWeek : null} hint="Since Monday, India time" />
        <CountCard label="Active in last 7 days" value={c ? c.activeLast7Days : null} hint="Signed in" />
        <CountCard label="On Pro" value={c ? c.onPro : null} />
      </div>

      {c && c.missingProfiles > 0 && (
        <div role="status" className="rounded-card border border-warning-200 bg-warning-50 px-4 py-3 text-body-sm text-warning-800" data-missing-profiles="">
          <p className="font-semibold">
            {c.missingProfiles} {c.missingProfiles === 1 ? "account is" : "accounts are"} missing a profile
          </p>
          <p>They signed in but did not finish sign-up, so their name and settings are not saved yet. They are in the list below.</p>
        </div>
      )}

      <StudentsBrowser view={view} nowMs={nowMs} initialStudentId={initialStudentId} load={load} />
    </div>
  );
}
