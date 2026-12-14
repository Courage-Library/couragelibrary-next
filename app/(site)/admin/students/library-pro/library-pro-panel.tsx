"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { btnSecondary, field } from "@/components/admin/exam-onboarding/exams-ui";
import { ChipButton, EmptyState, Initials, PlanTag, TestTag, chipRow, panelCard } from "@/components/admin/inbox/ui";
import { InlineConfirm } from "@/components/admin/inbox/inline-confirm";
import { addMonthsDay, dayLong, DURATION_CHIPS, istDate, istTodayDay, type LibraryGrantView, type MemberMatch } from "@/lib/admin/students-view";
import { grantLibraryProAction, revokeLibraryProAction } from "@/app/(site)/admin/pro-library/actions";
import { searchMembersAction } from "@/app/(site)/admin/students/actions";

/**
 * ADMIN-UX-13 (item 149 B): Library Pro — the grants list (member, from – to, granted by, Active / Ended, "End early…" with an
 * in-page confirm) and the "Give Library Pro" panel (member search, 1 / 3 / 6 months / Custom, ONE confirm). The SAME
 * actions as before (grantLibraryProAction / revokeLibraryProAction, admin only, audited) — the grant rules are unchanged
 * (an end date between tomorrow and 400 days; no payment). No note field (owner decision 2).
 */
export type LibraryGrantRow = LibraryGrantView;
type MemberSearch = (q: string) => Promise<{ ok: true; data: MemberMatch[] } | { ok: false; error?: string; message?: string }>;
type Shown = "active" | "ended" | "all";
const MAX_DAYS = 400;
const DAY_MS = 86400e3;
const errorOf = (r: { error?: string; message?: string }) => r.message || r.error || "Something went wrong. Please try again.";

export function LibraryProPanel({
  grants,
  nowMs,
  initialMember = null,
  search = searchMembersAction as MemberSearch,
}: {
  grants: LibraryGrantView[];
  nowMs: number;
  initialMember?: MemberMatch | null;
  search?: MemberSearch;
}) {
  const router = useRouter();
  const [shown, setShown] = useState<Shown>("active");
  const [msg, setMsg] = useState<string | null>(null);
  const counts = { active: grants.filter((g) => g.active).length, ended: grants.filter((g) => !g.active).length, all: grants.length };
  const list = grants.filter((g) => shown === "all" || (shown === "active" ? g.active : !g.active));

  const endEarly = async (g: LibraryGrantView) => {
    const r = await revokeLibraryProAction({ entitlementId: g.id });
    if (!r.ok) return errorOf(r);
    setMsg(`Library Pro ended for ${g.memberName}.`);
    router.refresh();
    return null;
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]" data-library-pro="">
      <section className={`${panelCard} flex min-w-0 flex-col`} aria-labelledby="lp-grants">
        <div className="flex flex-col gap-3 border-b border-cl-line px-4 py-3">
          <h2 id="lp-grants" className="text-body font-semibold text-cl-charcoal">
            Grants
          </h2>
          <div className={chipRow} role="group" aria-label="Grants by state">
            <ChipButton on={shown === "active"} label="Active" count={counts.active} onClick={() => setShown("active")} />
            <ChipButton on={shown === "ended"} label="Ended" count={counts.ended} onClick={() => setShown("ended")} />
            <ChipButton on={shown === "all"} label="All" count={counts.all} onClick={() => setShown("all")} />
          </div>
        </div>
        {msg && (
          <p role="status" className="mx-4 mt-3 rounded-control border border-success-200 bg-success-50 px-4 py-3 text-body-sm text-success-800">
            {msg}
          </p>
        )}
        {list.length === 0 ? (
          <EmptyState title={shown === "active" ? "No active grants" : "No grants here"}>Give Library Pro to a member with the panel on this page.</EmptyState>
        ) : (
          <ul className="divide-y divide-cl-line" data-grant-list="">
            {list.map((g) => (
              <li key={g.id} className="flex flex-col gap-3 px-4 py-3" data-grant-row={g.active ? "active" : "ended"}>
                <div className="flex flex-wrap items-center gap-3">
                  <Initials text={g.memberInitials} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-cl-charcoal">{g.memberName}</p>
                    <p className="truncate text-caption text-cl-slate">{g.memberEmail || "No e-mail"}</p>
                  </div>
                  <span
                    className={
                      g.active
                        ? "rounded-badge border border-success-200 bg-success-50 px-2 py-0.5 text-caption font-semibold text-success-800"
                        : "rounded-badge border border-cl-line bg-cl-cloud px-2 py-0.5 text-caption font-semibold text-cl-slate"
                    }
                    data-grant-state=""
                  >
                    {g.active ? "Active" : "Ended"}
                  </span>
                </div>
                <dl className="grid grid-cols-1 gap-1 text-body-sm sm:grid-cols-2 sm:pl-12">
                  <div>
                    <dt className="inline text-cl-slate">From – to: </dt>
                    <dd className="inline text-cl-charcoal">
                      {istDate(g.startsAt)} – {g.expiresAt ? istDate(g.expiresAt) : "no end date"}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline text-cl-slate">Granted by: </dt>
                    <dd className="inline text-cl-charcoal">{g.grantedBy}</dd>
                  </div>
                </dl>
                {g.active && (
                  <div className="sm:pl-12">
                    <InlineConfirm trigger="End early…" title={`End ${g.memberName}'s Library Pro today?`} confirmLabel="End Pro now" tone="danger" onConfirm={() => endEarly(g)} data-end-early="">
                      Pro stops now. The grant stays in this list as ended; nothing is deleted.
                    </InlineConfirm>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <GivePanel
        nowMs={nowMs}
        initialMember={initialMember}
        search={search}
        onDone={(text) => {
          setMsg(text);
          setShown("active");
          router.refresh();
        }}
      />
    </div>
  );
}

function GivePanel({ nowMs, initialMember, search, onDone }: { nowMs: number; initialMember: MemberMatch | null; search: MemberSearch; onDone: (text: string) => void }) {
  const today = istTodayDay(nowMs);
  const tomorrow = istTodayDay(nowMs + DAY_MS);
  const lastAllowed = istTodayDay(nowMs + (MAX_DAYS - 1) * DAY_MS);
  const [q, setQ] = useState("");
  const [matches, setMatches] = useState<MemberMatch[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [member, setMember] = useState<MemberMatch | null>(initialMember);
  const [duration, setDuration] = useState<string>("3");
  const [custom, setCustom] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const onSearch = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2) {
      setMatches(null);
      return;
    }
    timer.current = setTimeout(async () => {
      const r = await search(v).catch(() => ({ ok: false as const, error: "Members could not be searched right now." }));
      if (r.ok) {
        setMatches(r.data);
        setSearchError(null);
      } else {
        setMatches([]);
        setSearchError(errorOf(r));
      }
    }, 300);
  };

  const until = useMemo(() => {
    const chip = DURATION_CHIPS.find((c) => c.key === duration);
    if (chip?.months) return addMonthsDay(today, chip.months);
    return /^\d{4}-\d{2}-\d{2}$/.test(custom) && custom >= tomorrow && custom <= lastAllowed ? custom : null;
  }, [duration, custom, today, tomorrow, lastAllowed]);

  return (
    <section className={`${panelCard} flex flex-col gap-4 p-4 lg:sticky lg:top-4`} aria-labelledby="lp-give" data-give-panel="">
      <div>
        <h2 id="lp-give" className="text-body font-semibold text-cl-charcoal">
          Give Library Pro
        </h2>
        <p className="text-body-sm text-cl-slate">For a library member, for a fixed time. No payment is taken.</p>
      </div>

      {member ? (
        <div className="flex items-center gap-3 rounded-control bg-cl-cloud p-3" data-chosen-member="">
          <Initials text={member.initials} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-cl-charcoal">{member.name}</p>
            <p className="truncate text-caption text-cl-slate">{member.email}</p>
          </div>
          <button
            type="button"
            className={btnSecondary}
            onClick={() => {
              setMember(null);
              setQ("");
              setMatches(null);
            }}
          >
            Change
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor="lp-member" className="text-body-sm font-medium text-cl-charcoal">
            Member
          </label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
            <input id="lp-member" type="search" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Name, e-mail or username" autoComplete="off" className={`${field} w-full pl-9`} data-member-search="" />
          </div>
          {searchError && (
            <p role="alert" className="text-body-sm text-danger-800">
              {searchError}
            </p>
          )}
          {matches && !searchError && (
            <ul className="flex flex-col gap-1" aria-label="Matching members" data-member-results="">
              {matches.length === 0 && <li className="px-1 py-2 text-body-sm text-cl-slate">No member matches.</li>}
              {matches.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => setMember(m)} className="focus-ring flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-left hover:bg-cl-cloud">
                    <Initials text={m.initials} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-cl-charcoal">{m.name}</span>
                      <span className="block truncate text-caption text-cl-slate">{m.email}</span>
                    </span>
                    {m.isTest ? <TestTag /> : <PlanTag plan={m.plan} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-body-sm font-medium text-cl-charcoal">How long</legend>
        <div className="flex flex-wrap gap-2" data-duration-chips="">
          {DURATION_CHIPS.map((c) => (
            <ChipButton key={c.key} on={duration === c.key} label={c.label} onClick={() => setDuration(c.key)} />
          ))}
        </div>
        {duration === "custom" && (
          <div className="flex flex-col gap-1">
            <label htmlFor="lp-until" className="text-body-sm font-medium text-cl-charcoal">
              Last day of Pro (India time)
            </label>
            <input id="lp-until" type="date" min={tomorrow} max={lastAllowed} value={custom} onChange={(e) => setCustom(e.target.value)} className={field} />
            <span className="text-caption text-cl-slate">Between tomorrow and {dayLong(lastAllowed)}.</span>
          </div>
        )}
      </fieldset>

      <InlineConfirm
        trigger={until ? `Give Pro until ${dayLong(until)}…` : "Give Pro…"}
        title={member && until ? `Give Library Pro to ${member.name} until ${dayLong(until)}?` : "Give Library Pro"}
        confirmLabel="Give Pro"
        disabled={!member || !until}
        triggerClass="adm-btn-primary focus-ring inline-flex h-12 w-full items-center justify-center rounded-control bg-cl-blue px-4 text-body-sm font-semibold text-cl-white hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:bg-cl-fog disabled:text-cl-slate"
        onConfirm={async () => {
          if (!member || !until) return "Choose a member and an end date first.";
          const r = await grantLibraryProAction({ userId: member.id, validUntil: until });
          if (!r.ok) return errorOf(r);
          onDone(`Library Pro given to ${member.name} until ${dayLong(until)}.`);
          setMember(null);
          setQ("");
          setMatches(null);
          return null;
        }}
        data-give-pro-confirm=""
      >
        Pro starts now and ends after {until ? dayLong(until) : "the chosen day"} (India time). No payment is taken; you can end it early.
      </InlineConfirm>
      {!member && <p className="text-caption text-cl-slate">Choose a member first.</p>}
    </section>
  );
}
