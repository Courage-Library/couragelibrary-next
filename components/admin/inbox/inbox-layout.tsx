"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { field } from "@/components/admin/exam-onboarding/exams-ui";
import { ChipButton, EmptyState, chipRow, panelCard } from "@/components/admin/inbox/ui";
import { chipCounts, CHIPS, type InboxKind, type WaitingCounts } from "@/lib/admin/support-inbox";

/**
 * ADMIN-UX-13 (item 150): THE inbox layout of Reports & support — the same frame for Tickets, Question reports and Community
 * flags: H1 + waiting counts, status chips (with counts), search, the list, and the right panel (StudioDrawer).
 * Sentence case; no icon in the title, no counter boxes. Each kind passes its rows + how to draw a row and its panel.
 */
const KIND_HREF: Record<InboxKind, string> = { tickets: "/admin/support", reports: "/admin/support/question-reports", flags: "/admin/support/flags" };
const KIND_LABEL: Record<InboxKind, string> = { tickets: "Tickets", reports: "Question reports", flags: "Community flags" };

export function WaitingLine({ kind, waiting }: { kind: InboxKind; waiting: WaitingCounts }) {
  const kinds = (["tickets", "reports", "flags"] as const).filter((k) => !(k === "reports" && waiting.reports === null && kind !== "reports"));
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-cl-slate" data-waiting-counts="">
      <span>Waiting:</span>
      {kinds.map((k) => {
        const n = waiting[k];
        return (
          <Link key={k} href={KIND_HREF[k]} aria-current={k === kind ? "page" : undefined} className={`focus-ring rounded-control ${k === kind ? "font-semibold text-cl-charcoal" : "text-cl-blue-text underline"}`} data-waiting={k}>
            {KIND_LABEL[k]} {n === null ? "—" : n}
          </Link>
        );
      })}
    </p>
  );
}

export function InboxLayout<T>({
  kind,
  waiting,
  items,
  idOf,
  statusOf,
  searchOf,
  searchLabel,
  renderRow,
  panelTitle,
  panelSubtitle,
  renderPanel,
  initialChip,
  initialOpenId = null,
  notice,
}: {
  kind: InboxKind;
  waiting: WaitingCounts;
  items: T[];
  idOf: (t: T) => string;
  statusOf: (t: T) => string;
  /** texts the search looks in */
  searchOf: (t: T) => Array<string | null | undefined>;
  searchLabel: string;
  renderRow: (t: T) => ReactNode;
  panelTitle: (t: T) => string;
  panelSubtitle?: (t: T) => ReactNode;
  renderPanel: (t: T, close: () => void) => ReactNode;
  initialChip?: string;
  initialOpenId?: string | null;
  notice?: ReactNode;
}) {
  const chips = CHIPS[kind];
  const [chip, setChip] = useState(chips.some((c) => c.key === initialChip) ? (initialChip as string) : chips[0].key);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const counts = useMemo(() => chipCounts(kind, items.map(statusOf)), [kind, items, statusOf]);
  const current = chips.find((c) => c.key === chip) ?? chips[0];
  const s = q.trim().toLowerCase();
  const shown = items.filter((t) => current.statuses.includes(statusOf(t)) && (!s || searchOf(t).some((x) => typeof x === "string" && x.toLowerCase().includes(s))));
  const open = items.find((t) => idOf(t) === openId) ?? null;

  return (
    <div className="flex flex-col gap-4" data-inbox={kind}>
      <header className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold text-cl-charcoal">Reports &amp; support</h1>
        <WaitingLine kind={kind} waiting={waiting} />
      </header>
      {notice}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className={chipRow} role="group" aria-label={`${KIND_LABEL[kind]} by status`} data-inbox-chips="">
          {chips.map((c) => (
            <ChipButton key={c.key} on={c.key === chip} label={c.label} count={counts[c.key] ?? 0} onClick={() => setChip(c.key)} />
          ))}
        </div>
        <div className="relative w-full lg:w-80">
          <label htmlFor={`inbox-q-${kind}`} className="sr-only">
            {searchLabel}
          </label>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
          <input id={`inbox-q-${kind}`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel} autoComplete="off" className={`${field} w-full pl-9`} data-inbox-search="" />
        </div>
      </div>

      <div className={`${panelCard} overflow-hidden`}>
        {shown.length === 0 ? (
          s ? <EmptyState title="No match">Nothing in “{current.label}” matches your search.</EmptyState> : <EmptyState title={chip === chips[0].key ? "Nothing waiting" : `Nothing in “${current.label}”`} />
        ) : (
          <ul className="divide-y divide-cl-line" data-inbox-list="">
            {shown.map((t) => (
              <li key={idOf(t)}>
                <button type="button" onClick={() => setOpenId(idOf(t))} className="focus-ring flex min-h-12 w-full flex-col gap-1 px-4 py-3 text-left hover:bg-cl-cloud" data-inbox-row="">
                  {renderRow(t)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <StudioDrawer open={!!open} onClose={() => setOpenId(null)} title={open ? panelTitle(open) : ""} subtitle={open && panelSubtitle ? panelSubtitle(open) : undefined} wide>
        {open && renderPanel(open, () => setOpenId(null))}
      </StudioDrawer>
    </div>
  );
}
