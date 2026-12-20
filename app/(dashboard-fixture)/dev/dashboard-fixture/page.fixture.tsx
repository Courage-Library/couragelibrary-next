import { notFound } from "next/navigation";
import { DashboardView } from "@/app/(site)/admin/_dashboard/dashboard-view";
import { parsePeriod, periodBounds, chartFinding, change, type NeedItem, type ReadinessRow } from "@/lib/admin/dashboard-core";
import type { DashboardAdmin } from "@/lib/admin/dashboard";

/**
 * ADMIN-UX-15 test fixture: the REAL Dashboard screen (DashboardView) with made-up numbers, for the owner's screenshots
 * (screenshots-prefer-fixtures) — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every value below is invented (fake ids); the links only navigate
 * ?role= admin (default) | staff · ?state= busy (default) | clear · ?period= 7 | 30 | 90
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const wave = (len: number, base: number, amp: number, seed: number) => Array.from({ length: len }, (_, i) => Math.max(0, Math.round(base + amp * Math.sin((i + seed) / 2.3) + ((i * 7 + seed) % 5) - 2 + i * (base / len / 2))));

const READINESS: ReadinessRow[] = [
  { examId: id(1), title: "SSC CGL", live: true, questions: { published: 214, needed: 200, ready: true }, lessons: 46, guides: 18 },
  { examId: id(2), title: "SSC GD Constable", live: true, questions: { published: 137, needed: 160, ready: false }, lessons: 21, guides: 12 },
  { examId: id(3), title: "SSC CHSL", live: false, questions: { published: 152, needed: 200, ready: false }, lessons: 9, guides: 6 },
  { examId: id(4), title: "SSC MTS", live: false, questions: { published: 40, needed: 90, ready: false }, lessons: 3, guides: 2 },
  { examId: id(5), title: "RRB NTPC", live: false, questions: null, lessons: 0, guides: 0 },
];

function needs(role: "admin" | "staff", clear: boolean): NeedItem[] {
  const c = (n: number) => (clear ? 0 : n);
  const all: NeedItem[] = [
    { key: "tickets", label: "Support tickets open", count: c(3), href: "#" },
    { key: "reports", label: "Question reports open", count: c(2), href: "#" },
    { key: "review", label: "Questions waiting for review", count: c(14), href: "#" },
    { key: "flags", label: "Community flags waiting", count: c(0), href: "#" },
    { key: "ca", label: "Current-affairs drafts", count: c(5), href: "#" },
    { key: "library", label: "Library Pro ending in 7 days", count: c(1), href: "#" },
  ];
  const list = role === "admin" ? all : all.filter((i) => i.key !== "reports" && i.key !== "library");
  return clear ? list : [...list, { key: "logos", label: "Exams without a logo", count: 2, href: "#" }];
}

export default async function DashboardFixturePage({ searchParams }: { searchParams: Promise<{ role?: string; state?: string; period?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const role = sp.role === "staff" ? "staff" : "admin";
  const clear = sp.state === "clear";
  const period = parsePeriod(sp.period);
  const now = new Date("2026-12-14T06:30:00.000Z");
  const b = periodBounds(now, period);
  const active = wave(period, period === 7 ? 30 : 24, 6, 1);
  const signups = wave(period, 3, 2, 4);
  const activeChange = change(118, 97);
  const admin: DashboardAdmin & { version: string } = {
    readAt: now.toISOString(),
    // the KPI's "new" is the chart's sign-ups, as in the real read model
    students: { value: 1284, newInPeriod: signups.reduce((a, n) => a + n, 0), change: change(1284, 1284 - signups.reduce((a, n) => a + n, 0)) },
    active: { value: 118, change: activeChange },
    mocks: { value: 342, change: change(342, 342) },
    pro: { value: 57, change: change(57, 59) },
    paidThisMonth: 12643,
    chart: { dayKeys: b.dayKeys, active, signups, finding: chartFinding(active, signups, activeChange, period) },
    recent: [
      { sentence: "Question approved — Asha", at: "2026-12-14T05:58:00.000Z" },
      { sentence: "Question published — Asha", at: "2026-12-14T05:41:00.000Z" },
      { sentence: "Questions imported as drafts — Ravi", at: "2026-12-14T04:12:00.000Z" },
      { sentence: "Syllabus topics mapped — Ravi", at: "2026-12-13T12:20:00.000Z" },
      { sentence: "Lesson created — Asha", at: "2026-12-13T09:05:00.000Z" },
      { sentence: "Exam cycle update — Asha", at: "2026-12-12T15:47:00.000Z" },
    ],
    feedback: { average: 4.4, count: 23 },
    version: "c34883e",
  };
  return (
    <DashboardView
      view={role === "admin" ? { stats: true, money: true, coverage: true } : { stats: false, money: false, coverage: false }}
      period={period}
      todayLabel="Monday, 14 Dec"
      needs={needs(role, clear)}
      readiness={READINESS}
      admin={role === "admin" ? admin : null}
    />
  );
}
