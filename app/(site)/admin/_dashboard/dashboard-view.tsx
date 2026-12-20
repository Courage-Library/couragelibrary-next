import React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";
import {
  allClear,
  changeText,
  formatRupees,
  GUIDE_TARGET,
  PERIODS,
  type Change,
  type NeedItem,
  type PeriodDays,
  type ReadinessRow,
} from "@/lib/admin/dashboard-core";
import type { DashboardAdmin } from "@/lib/admin/dashboard";
import { StudioPageHeader, studioSectionTitle, tileClass, tileLabelClass, tileNoteClass, tileNumberClass } from "@/components/admin/studio/studio-page";

/**
 * ADMIN-UX-15 — the admin Dashboard screen (server component, READ ONLY: links only, no forms, no actions). Rendered by
 * /admin (app/(site)/admin/page.tsx) with real data and by the screenshot fixture with invented data. `admin` is null
 * for staff: the page never reads the admin block for them, so staff see Needs you + Content readiness only.
 * Colours: a positive change is coral (cl-coral-text); flat / negative is slate — never red. Short = orange (warning),
 * ready = green ✓. No amber anywhere. Every unreadable value says "Not available".
 */

export const NA = "Not available";
const READINESS_ROWS = 8;

export interface DashboardViewProps {
  /** RBAC-FIX R-A: what this viewer may see — stats (analytics.view), the ₹ line (payments.view, Owner only), the coverage link (system.view) */
  view: { stats: boolean; money: boolean; coverage: boolean };
  period: PeriodDays;
  /** e.g. "Monday, 14 Dec" (IST) */
  todayLabel: string;
  needs: NeedItem[];
  readiness: ReadinessRow[] | null;
  /** only when view.stats; null otherwise (never read for that viewer) */
  admin: (DashboardAdmin & { version: string }) | null;
}

const ist = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...opts }).format(new Date(iso));
const dayLabel = (day: string) => ist(`${day}T12:00:00+05:30`, { day: "numeric", month: "short" });
const n = (v: number) => v.toLocaleString("en-IN");

export function DashboardView({ view, period, todayLabel, needs, readiness, admin }: DashboardViewProps) {
  const isAdmin = view.stats && admin !== null;
  return (
    <div className="flex flex-col gap-4" data-dashboard="" data-dashboard-role={isAdmin ? "admin" : "staff"}>
      <StudioPageHeader
        title="Dashboard"
        description={
          <>
            {todayLabel} · times in IST
            {isAdmin && <> · updated {ist(admin.readAt, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</>}
          </>
        }
        actions={isAdmin && <PeriodChips period={period} />}
      />

      {isAdmin && (
        <>
          <section aria-label="Key numbers" className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-4" data-dashboard-kpis="">
            <KpiCard id="students" label="Students" value={admin.students?.value ?? null}
              note={admin.students ? <ChangeLine change={admin.students.change} text={`+${n(admin.students.newInPeriod)} new in ${period} days`} /> : null} />
            <KpiCard id="active" label="Active students" value={admin.active?.value ?? null}
              note={admin.active ? <ChangeLine change={admin.active.change} text={changeText(admin.active.change, period)} /> : null} />
            <KpiCard id="mocks" label="Mocks taken" value={admin.mocks?.value ?? null}
              note={admin.mocks ? <ChangeLine change={admin.mocks.change} text={changeText(admin.mocks.change, period)} /> : null} />
            <KpiCard id="pro" label="Pro members" value={admin.pro?.value ?? null}
              note={admin.pro ? <ChangeLine change={admin.pro.change} text={changeText(admin.pro.change, period)} /> : null}
              extra={
                view.money && <p className="pt-2 text-caption text-cl-slate" data-dashboard-money="">
                  {admin.paidThisMonth === null ? `Paid this month: ${NA.toLowerCase()}` : <><span className="font-semibold text-cl-charcoal">{formatRupees(admin.paidThisMonth)}</span> paid this month</>}
                </p>
              } />
          </section>
          <ActivityChart chart={admin.chart} period={period} />
        </>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Readiness rows={readiness} canOpenCoverage={view.coverage} />
        <NeedsYou items={needs} />
      </div>

      {isAdmin && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Recent rows={admin.recent} />
          <Site version={admin.version} feedback={admin.feedback} />
        </div>
      )}
    </div>
  );
}

function PeriodChips({ period }: { period: PeriodDays }) {
  return (
    <nav aria-label="Period" className="inline-flex rounded-control border border-line bg-surface p-1" data-dashboard-period="">
      {PERIODS.map((p) => (
        <Link
          key={p}
          href={`/admin?period=${p}`}
          aria-current={p === period ? "page" : undefined}
          className={cn(
            "focus-ring inline-flex min-h-9 items-center rounded-[8px] px-3 text-[13px] font-semibold",
            p === period ? "bg-primary-700 text-white" : "text-fg-secondary hover:bg-slate-100 hover:text-fg",
          )}
        >
          Last {p} days
        </Link>
      ))}
    </nav>
  );
}

const card = "rounded-card border border-line bg-surface p-[18px]";
/** ADMIN-CONSISTENCY-1: a panel's title in sentence case (was the uppercase eyebrow) */
const cardTitle = studioSectionTitle;

/** note = the change line (only beside a number); extra = an independent line (₹ this month) shown whatever the value.
 * ADMIN-CONSISTENCY-1 (owner answer 6): the shared Syllabus tile — the number on top, the sentence-case label (the card's
 * h2, first in the reading order) below it, then the small secondary lines. */
function KpiCard({ id, label, value, note, extra }: { id: string; label: string; value: number | null; note: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section aria-labelledby={`kpi-${id}`} className={cn(tileClass(), "min-h-[132px]")} data-dashboard-kpi={id}>
      <h2 id={`kpi-${id}`} className={cn(tileLabelClass, "order-2 font-normal")}>
        {label}
      </h2>
      <p className={cn("order-1", value === null ? "text-body font-semibold text-cl-slate" : tileNumberClass)}>{value === null ? NA : n(value)}</p>
      {value !== null && note && <div className={cn(tileNoteClass, "order-3")}>{note}</div>}
      {extra && <div className="order-4 mt-auto">{extra}</div>}
    </section>
  );
}

/** positive = coral; flat or negative = slate (never red) */
function ChangeLine({ change, text }: { change: Change | null; text: string | null }) {
  if (!text) return null;
  const up = change !== null && change.delta > 0;
  return (
    <p className={cn("text-[13px] font-semibold", up ? "text-cl-coral-text" : "text-slate-600")} data-change={up ? "up" : change?.delta === 0 ? "flat" : "down"}>
      {text}
    </p>
  );
}

const LINE = "var(--color-primary-700)";
const BARS = "var(--color-accent-600)";

function niceMax(v: number): number {
  if (v <= 4) return Math.max(1, Math.ceil(v));
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function ActivityChart({ chart, period }: { chart: DashboardAdmin["chart"]; period: PeriodDays }) {
  return (
    <section aria-labelledby="dash-chart" className={card} data-dashboard-chart="">
      <p className={cardTitle}>Students per day · last {period} days</p>
      {!chart ? (
        <>
          <h2 id="dash-chart" className="mt-1 text-[17px] font-bold text-fg">
            Activity chart
          </h2>
          <p className="mt-2 text-[13px] text-fg-secondary">{NA}</p>
        </>
      ) : (
        <ChartBody chart={chart} />
      )}
    </section>
  );
}

function ChartBody({ chart }: { chart: NonNullable<DashboardAdmin["chart"]> }) {
  const days = chart.dayKeys.length;
  const top = niceMax(Math.max(...chart.active, ...chart.signups, 1));
  const W = days * 10;
  const y = (v: number) => 100 - (v / top) * 100;
  const points = chart.active.map((v, i) => `${i * 10 + 5},${y(v)}`).join(" ");
  const last = chart.active[days - 1] ?? 0;
  const ticks = [0, Math.round(top / 2), top];
  const xIdx = [0, Math.floor((days - 1) / 2), days - 1];
  return (
    <>
      <h2 id="dash-chart" className="mt-1 text-[17px] font-bold leading-snug text-fg">
        {chart.finding}
      </h2>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-fg-secondary" aria-label="Legend">
        <li className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-5 rounded-full" style={{ background: LINE }} />
          Active students (line)
        </li>
        <li className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 rounded-[2px]" style={{ background: BARS }} />
          New sign-ups (bars)
        </li>
      </ul>
      <div className="mt-3 flex gap-2">
        {/* y axis (HTML text, so it stays readable at phone width) */}
        <div aria-hidden="true" className="relative h-[180px] w-7 shrink-0 text-right text-[11.5px] tabular-nums text-ink-500">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(t)}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-[180px]">
            <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label={`${chart.finding}. Active students per day and new sign-ups per day; the table below has every value.`}>
              {ticks.map((t) => (
                <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} stroke="var(--color-slate-200)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ))}
              {chart.signups.map((v, i) =>
                v > 0 ? <rect key={i} x={i * 10 + 2} width="6" y={y(v)} height={100 - y(v)} fill={BARS} /> : null,
              )}
              <polyline points={points} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              {chart.dayKeys.map((d, i) => (
                <rect key={d} x={i * 10} width="10" y="0" height="100" fill="transparent">
                  <title>{`${dayLabel(d)}: ${chart.active[i]} active, ${chart.signups[i]} new sign-up${chart.signups[i] === 1 ? "" : "s"}`}</title>
                </rect>
              ))}
            </svg>
            {/* the end point + its direct label */}
            <span aria-hidden="true" className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface" style={{ left: `${((days - 0.5) / days) * 100}%`, top: `${y(last)}%`, background: LINE }} />
            <span aria-hidden="true" className="absolute right-0 -translate-y-[130%] whitespace-nowrap text-[11.5px] font-semibold text-fg" style={{ top: `${y(last)}%` }}>
              {last} active today
            </span>
          </div>
          <div aria-hidden="true" className="relative mt-1 h-4 text-[11.5px] text-ink-500">
            {xIdx.map((i) => (
              // every date sits under its own bar (the edge ones may hang a little into the card padding)
              <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${((i + 0.5) / days) * 100}%` }}>
                {dayLabel(chart.dayKeys[i])}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="mt-3 text-[13px]">
        <summary className="focus-ring inline-flex min-h-9 cursor-pointer items-center font-semibold text-link">Show as a table</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-left text-[12.5px] tabular-nums">
            <caption className="sr-only">Active students and new sign-ups per day (IST)</caption>
            <thead>
              <tr className="text-ink-500">
                <th scope="col" className="py-1 pr-3 font-semibold">Day</th>
                <th scope="col" className="py-1 pr-3 font-semibold">Active students</th>
                <th scope="col" className="py-1 font-semibold">New sign-ups</th>
              </tr>
            </thead>
            <tbody>
              {chart.dayKeys.map((d, i) => (
                <tr key={d} className="border-t border-line">
                  <th scope="row" className="py-1 pr-3 font-normal">{dayLabel(d)}</th>
                  <td className="py-1 pr-3">{chart.active[i]}</td>
                  <td className="py-1">{chart.signups[i]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function Readiness({ rows, canOpenCoverage }: { rows: ReadinessRow[] | null; canOpenCoverage: boolean }) {
  const shown = rows ? rows.slice(0, READINESS_ROWS) : [];
  const more = rows ? rows.length - shown.length : 0;
  return (
    <section aria-labelledby="dash-readiness" className={card} data-dashboard-readiness="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dash-readiness" className={cardTitle}>
          Content readiness
        </h2>
        {canOpenCoverage && (
          <Link href="/admin/coverage" className="focus-ring inline-flex min-h-9 items-center text-[13px] font-semibold text-link hover:underline">
            Coverage &amp; launch&nbsp;→
          </Link>
        )}
      </div>
      <p className="mt-1 text-[12.5px] text-fg-secondary">Live exams first, then drafts closest to launch. Questions count toward the first full mock of the active pattern.</p>
      {rows === null ? (
        <p className="mt-3 text-[13px] text-fg-secondary">{NA}</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-[13px] text-fg-secondary">No exams yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {shown.map((r) => (
            <li key={r.examId} className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 py-2.5 text-[13px] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_auto]" data-readiness-exam="">
              <span className="min-w-0 font-semibold text-fg">
                {r.title}
                <span className={cn("ml-2 whitespace-nowrap rounded-badge px-1.5 py-0.5 text-[11.5px] font-semibold", r.live ? "bg-success-50 text-success-700" : "bg-slate-100 text-slate-600")}>{r.live ? "Live" : "Draft"}</span>
              </span>
              <QuestionsCell q={r.questions} />
              <span className="whitespace-nowrap text-fg-secondary tabular-nums">
                {n(r.lessons)} lesson{r.lessons === 1 ? "" : "s"} · {r.guides}/{GUIDE_TARGET} guides
              </span>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="mt-2 text-[12.5px] text-fg-secondary">+{more} more exam{more === 1 ? "" : "s"}{canOpenCoverage ? " on Coverage & launch" : ""}</p>}
    </section>
  );
}

function QuestionsCell({ q }: { q: ReadinessRow["questions"] }) {
  if (!q) return <span className="text-fg-secondary" data-readiness-q="none">No pattern yet</span>;
  const pct = q.needed > 0 ? Math.min(1, q.published / q.needed) : 0;
  return (
    <span className="flex min-w-0 items-center gap-2" data-readiness-q={q.ready ? "ready" : "short"}>
      <span className={cn("inline-flex items-center gap-1 whitespace-nowrap font-semibold tabular-nums", q.ready ? "text-success-700" : "text-warning-700")}>
        {q.ready && <Check aria-hidden="true" className="size-3.5" />}
        {n(q.published)} / {n(q.needed)}
        <span className="font-normal text-fg-secondary">questions{q.ready ? "" : ` · ${n(q.needed - q.published)} short`}</span>
      </span>
      <span aria-hidden="true" className="hidden h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-slate-100 md:block">
        <span className={cn("block h-full rounded-full", q.ready ? "bg-success-600" : "bg-warning-500")} style={{ width: `${Math.round(pct * 100)}%` }} />
      </span>
    </span>
  );
}

function NeedsYou({ items }: { items: NeedItem[] }) {
  const clear = allClear(items);
  return (
    <section aria-labelledby="dash-needs" className={card} data-dashboard-needs="">
      <h2 id="dash-needs" className={cardTitle}>
        Needs you
      </h2>
      {clear ? (
        <p className="mt-3 inline-flex items-center gap-2 text-[15px] font-semibold text-success-700" data-needs-clear="">
          <Check aria-hidden="true" className="size-4" /> All clear
          <span className="text-[13px] font-normal text-fg-secondary">— nothing is waiting for you.</span>
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {items.map((i) => (
            <li key={i.key} data-need={i.key}>
              <Link href={i.href} className="focus-ring flex min-h-11 items-center gap-3 rounded-control py-2 text-[13.5px] hover:underline">
                <span className={cn("w-10 shrink-0 text-right font-semibold tabular-nums", i.count ? "text-fg" : "text-slate-500")}>{i.count === null ? "–" : n(i.count)}</span>
                <span className="min-w-0 flex-1 text-fg">
                  {i.label}
                  {i.count === null && <span className="text-fg-secondary"> · {NA.toLowerCase()}</span>}
                </span>
                <span aria-hidden="true" className="text-link">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Recent({ rows }: { rows: DashboardAdmin["recent"] }) {
  return (
    <section aria-labelledby="dash-recent" className={card} data-dashboard-recent="">
      <h2 id="dash-recent" className={cardTitle}>
        Recent admin activity
      </h2>
      {rows === null ? (
        <p className="mt-2 text-[13px] text-fg-secondary">{NA}</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-[13px] text-fg-secondary">No admin activity yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {rows.map((r, i) => (
            <li key={i} className="flex items-baseline gap-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 text-fg">{r.sentence}</span>
              <time dateTime={r.at} className="shrink-0 text-[12px] tabular-nums text-ink-500">
                {ist(r.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Site({ version, feedback }: { version: string; feedback: DashboardAdmin["feedback"] }) {
  return (
    <section aria-labelledby="dash-site" className={card} data-dashboard-site="">
      <h2 id="dash-site" className={cardTitle}>
        Site
      </h2>
      <dl className="mt-2 divide-y divide-line text-[13px]">
        <div className="flex items-baseline justify-between gap-3 py-2">
          <dt className="text-fg-secondary">Live version</dt>
          <dd className="font-mono font-semibold text-fg">{version}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 py-2">
          <dt className="text-fg-secondary">Feedback, last 7 days</dt>
          <dd className="text-right font-semibold text-fg">
            {feedback === null ? NA : feedback.count === 0 || feedback.average === null ? "No feedback yet" : `${feedback.average} / 5 · ${n(feedback.count)} response${feedback.count === 1 ? "" : "s"}`}
          </dd>
        </div>
      </dl>
    </section>
  );
}
