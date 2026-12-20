"use client";

import { useEffect, useMemo } from "react";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { AdminTopHeader } from "@/components/admin/admin-top-header";
import { AdminCrumbLabel } from "@/components/admin/admin-crumb-label";
import { visibleNav, type NavGroup } from "@/lib/admin/nav";
import { presetViewer } from "@/lib/admin/viewer";
import { addRecent, clearRecent } from "@/lib/admin/search-ui";
import type { AdminSearchResult } from "@/lib/admin/search-core";
import type { AdminSearchResponse } from "@/app/(site)/admin/search/actions";

const FIXTURE_PATH = "/dev/admin-ux8-fixture";
const ALL_ON = { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true };

// invented rows only (no people: example.test addresses)
const QUESTIONS: Array<[string, string]> = [
  ["Which body conducts the SSC CGL exam every year?", "PUBLISHED"],
  ["In the IBPS PO exam pattern, how many sections are in Prelims?", "IN_REVIEW"],
  ["Negative marking in the RRB NTPC exam is…", "PUBLISHED"],
  ["The UPSC prelims exam has how many papers?", "DRAFT"],
  ["Which exam uses normalisation across shifts?", "APPROVED"],
  ["Minimum age for the SSC GD exam is…", "PUBLISHED"],
  ["Which Schedule lists the anti-defection law?", "PUBLISHED"],
];
const USERS: Array<[string, string]> = [
  ["exam.ace@example.test", "student"],
  ["priya.exams@example.test", "@exam_topper"],
];

async function fixtureSearch(q: string): Promise<AdminSearchResponse> {
  await new Promise((r) => setTimeout(r, 250));
  const l = q.toLowerCase();
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const out: AdminSearchResult[] = [];
  QUESTIONS.filter(([t]) => t.toLowerCase().includes(l))
    .slice(0, 6)
    .forEach(([t, s], i) => out.push({ group: "Questions", id: id(i + 1), label: t, detail: s, href: `${FIXTURE_PATH}?opened=question` }));
  USERS.filter(([e, d]) => e.includes(l) || d.includes(l)).forEach(([e, d], i) => out.push({ group: "Users", id: id(50 + i), label: e, detail: d, href: `${FIXTURE_PATH}?opened=user` }));
  if (/^CL-\d{6}-[A-Z0-9]{6}$/i.test(q)) out.push({ group: "Tickets", id: id(90), label: `${q.toUpperCase()} · Mock score not shown`, detail: "OPEN", href: `${FIXTURE_PATH}?opened=ticket` });
  return { ok: true, results: out };
}

/** The role's real nav, with the Exams › Cycles tab pointed at this page so the bar shows a real path. */
function fixtureNav(role: "admin" | "staff"): NavGroup[] {
  return visibleNav(presetViewer(role).can, ALL_ON).map((g) => ({
    ...g,
    items: g.items.map((it) => ({ ...it, tabs: it.tabs?.map((t) => (t.href === "/admin/exams/cycles" ? { ...t, href: FIXTURE_PATH } : t)) })),
  }));
}

export function AdminUx8FixtureShell({ role, label, seedRecent }: { role: "admin" | "staff"; label: boolean; seedRecent: boolean }) {
  const nav = useMemo(() => fixtureNav(role), [role]);
  useEffect(() => {
    clearRecent();
    if (seedRecent) for (const [q, s] of [["ssc gd age", "Questions"], ["tier 2 pattern", "All"], ["CL-261212-ELEC01", "Tickets"]] as const) addRecent(q, s, null);
  }, [seedRecent]);
  return (
    <div data-admin-shell="" data-no-glass="" className="relative flex h-dvh max-h-dvh w-full flex-col overflow-hidden bg-canvas text-fg antialiased md:flex-row">
      <AdminSidebar nav={nav} badges={{ inReview: 12 }} />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <AdminTopHeader nav={nav} viewer={presetViewer(role).viewer} firstName="Asha" search={fixtureSearch} />
        {label && <AdminCrumbLabel label="SSC CGL 2026" />}
        <div id="admin-content" className="relative min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 xl:px-[30px] xl:py-6">
          <div className="mx-auto grid w-full max-w-[1500px] gap-4 md:grid-cols-3">
            {["Cycle 2026", "Cycle 2025", "Cycle 2024"].map((t) => (
              <div key={t} className="rounded-xl border border-line bg-surface p-5">
                <p className="text-body font-semibold">{t}</p>
                <p className="mt-1 text-body-sm text-fg-secondary">Fixture content (made-up).</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
