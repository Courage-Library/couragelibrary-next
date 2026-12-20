"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Search } from "lucide-react";
import { StatusChip } from "@/components/admin/status-chip";
import { plainUnderline } from "@/components/questions/underline-text";
import { adminSearchAction, type AdminSearchResponse } from "@/app/(site)/admin/search/actions";
import { searchEntries, type NavGroup } from "@/lib/admin/nav";
import type { AdminSearchResult } from "@/lib/admin/search-core";
import {
  addRecent,
  countLabel,
  goToPages,
  highlightParts,
  loadRecent,
  pageResults,
  placeholderFor,
  scopeCount,
  scopesFor,
  sectionsFor,
  ticketsOnIn,
  type GroupScope,
  type RecentSearch,
  type Scope,
} from "@/lib/admin/search-ui";

/**
 * ADMIN-UX-8 (owner design 143) — admin search. A compact round button in the top bar opens a panel anchored right
 * under it (page lightly dimmed; native modal <dialog>: focus stays inside, Esc closes, focus returns to the button).
 * Ctrl/Cmd+K opens it. ARIA combobox + listbox: ↑ / ↓ move, Enter opens. Scope chips (All / Questions / Users / Tickets /
 * Pages) with counts; before typing: Recent (this browser, max 5) + Go to pages; from 2 letters: grouped results, the
 * match highlighted, "+N more" opens that scope. Phone: the icon opens the panel full screen with Cancel.
 * The server action (unchanged) enforces every role rule; this component only arranges what it returns. Pages = the
 * role-filtered nav, matched here.
 */
type Option =
  | { key: string; kind: "recent"; recent: RecentSearch }
  | { key: string; kind: "result"; result: AdminSearchResult }
  | { key: string; kind: "more"; scope: GroupScope; more: number };

const PHONE_MAX = 640;

function Highlight({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlightParts(text, q).map((p, i) =>
        p.match ? (
          <mark key={i} className="rounded-sm bg-primary-100 text-fg">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

export function AdminSearch({
  nav,
  searchUsers,
  search = adminSearchAction,
}: {
  nav: NavGroup[];
  /** RBAC-FIX R-A: the viewer may search users (students.view_basic) */
  searchUsers: boolean;
  /** the server search; only the screenshot fixture passes a stand-in (made-up rows, no request) */
  search?: (q: string) => Promise<AdminSearchResponse>;
}) {
  const router = useRouter();
  const ticketsOn = useMemo(() => ticketsOnIn(nav), [nav]);
  const scopes = useMemo(() => scopesFor(searchUsers, ticketsOn), [searchUsers, ticketsOn]);
  const entries = useMemo(() => searchEntries(nav), [nav]);
  const placeholder = placeholderFor(searchUsers, ticketsOn);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("All");
  const [server, setServer] = useState<AdminSearchResult[]>([]);
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const uid = useId();
  const listId = `${uid}-list`;
  const optionId = useCallback((i: number) => `${uid}-opt-${i}`, [uid]);
  const q = query.trim();

  // desktop: right under the button, right edges aligned; phone: full screen (anchor null)
  const place = useCallback(() => {
    const b = triggerRef.current?.getBoundingClientRect();
    if (!b || window.innerWidth < PHONE_MAX) return setAnchor(null);
    setAnchor({ top: Math.round(b.bottom + 8), right: Math.max(16, Math.round(window.innerWidth - b.right)) });
  }, []);

  const openPanel = useCallback(() => {
    place();
    setRecent(loadRecent());
    setOpen(true);
  }, [place]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setScope("All");
    setServer([]);
    setState("idle");
    seq.current++;
  }, []);

  // Ctrl/Cmd+K opens it from anywhere in the admin
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialogRef.current?.open) inputRef.current?.select();
        else openPanel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPanel]);

  // the native dialog follows `open`; focus goes to the input, and back to the button on close
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      inputRef.current?.focus();
    } else if (!open && d.open) {
      d.close();
      triggerRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, place]);

  // the server search from 2 letters (debounced; the newest query wins)
  useEffect(() => {
    if (!open || q.length < 2) {
      setServer([]);
      setState("idle");
      return;
    }
    const my = ++seq.current;
    setState("loading");
    const t = setTimeout(async () => {
      try {
        const r = await search(q);
        if (my !== seq.current) return;
        if (r.ok) {
          setServer(r.results);
          setState("done");
        } else setState("error");
      } catch {
        if (my === seq.current) setState("error");
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, open, search]);

  const results = useMemo(() => (q ? [...pageResults(entries, q), ...server] : []), [entries, q, server]);
  const sections = useMemo(() => (q ? sectionsFor(results, scope, scopes) : []), [q, results, scope, scopes]);
  const goTo = useMemo(() => goToPages(entries), [entries]);

  // every option in DRAW order (the index is the listbox position)
  const options: Option[] = useMemo(() => {
    if (!q)
      return [
        ...recent.map((r, i): Option => ({ key: `recent-${i}`, kind: "recent", recent: r })),
        ...goTo.map((r): Option => ({ key: `goto-${r.id}`, kind: "result", result: r })),
      ];
    return sections.flatMap((s): Option[] => [
      ...s.items.map((r): Option => ({ key: `${r.group}-${r.id}`, kind: "result", result: r })),
      ...(s.more > 0 ? [{ key: `more-${s.scope}`, kind: "more" as const, scope: s.scope, more: s.more }] : []),
    ]);
  }, [q, recent, goTo, sections]);

  useEffect(() => setActiveIdx(0), [q, scope, server]);
  useEffect(() => {
    if (open) document.getElementById(optionId(activeIdx))?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open, optionId]);

  const choose = (o: Option | undefined) => {
    if (!o) return;
    if (o.kind === "recent") {
      setScope(o.recent.scope);
      setQuery(o.recent.q);
      inputRef.current?.focus();
    } else if (o.kind === "more") {
      setScope(o.scope);
      inputRef.current?.focus();
    } else {
      // Recent never keeps a Users search, a user result or an e-mail (lib/admin/search-ui.ts mayRemember)
      if (q.length >= 2) addRecent(q, scope, o.result.group);
      close();
      router.push(o.result.href);
    }
  };

  const shown = sections.reduce((n, s) => n + s.items.length, 0);
  const status =
    state === "loading"
      ? "Searching…"
      : state === "error"
        ? "Search failed. Please try again."
        : q
          ? shown === 0
            ? "No results."
            : `${shown} shown. Use the arrow keys and Enter.`
          : "Type 2 or more letters to search. Use the arrow keys and Enter.";

  const panelStyle: CSSProperties = anchor ? { position: "fixed", top: anchor.top, right: anchor.right, left: "auto", bottom: "auto" } : { position: "fixed", inset: 0 };
  const indexOf = (o: Option) => options.indexOf(o);

  const optionRow = (o: Option, content: ReactNode) => {
    const i = indexOf(o);
    return (
      <div
        key={o.key}
        id={optionId(i)}
        role="option"
        aria-selected={i === activeIdx}
        onMouseMove={() => i !== activeIdx && setActiveIdx(i)}
        onClick={() => choose(o)}
        className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-control px-3 text-body-sm ${i === activeIdx ? "bg-primary-50 text-fg" : "text-fg"}`}
        data-search-option={o.kind}
      >
        {content}
      </div>
    );
  };
  const groupHead = (id: string, label: string) => (
    <p id={id} className="px-3 pb-1 pt-2 text-caption font-semibold text-fg-secondary">
      {label}
    </p>
  );
  const resultRow = (o: Extract<Option, { kind: "result" }>) => {
    const r = o.result;
    return optionRow(
      o,
      <>
        <span className="min-w-0 truncate">
          {/* a question's label is its shortened text: shown without the [[u]] marks */}
          <Highlight text={r.group === "Questions" ? plainUnderline(r.label, { cut: true }) : r.label} q={q} />
        </span>
        {r.detail &&
          (r.group === "Questions" || r.group === "Tickets" ? (
            <StatusChip status={r.detail} className="shrink-0" />
          ) : (
            <span className="shrink-0 text-caption text-fg-secondary">{r.group === "Actions" ? `Action · ${r.detail}` : r.detail}</span>
          ))}
      </>,
    );
  };
  const isResult = (o: Option): o is Extract<Option, { kind: "result" }> => o.kind === "result";
  const isRecent = (o: Option): o is Extract<Option, { kind: "recent" }> => o.kind === "recent";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPanel}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        data-admin-search-trigger=""
        className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-full bg-ink-100 text-body-sm font-medium text-fg-secondary transition-colors hover:bg-ink-200 hover:text-fg sm:w-auto sm:pl-4 sm:pr-2"
      >
        <Search aria-hidden="true" className="size-4" />
        <span className="sr-only sm:not-sr-only">Search</span>
        <kbd className="hidden rounded-full bg-surface px-2 py-0.5 font-sans text-caption text-fg-secondary sm:inline">Ctrl K</kbd>
      </button>

      <dialog
        ref={dialogRef}
        aria-label="Search admin"
        data-admin-search-panel=""
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        // the browser may close a modal dialog itself (a quick second Esc): keep the state in step so it opens again
        onClose={close}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        style={panelStyle}
        className="m-0 max-h-none max-w-none flex-col overflow-hidden bg-surface p-0 text-fg shadow-e3 backdrop:bg-ink-950/20 open:flex max-sm:h-dvh max-sm:w-full sm:max-h-[min(72dvh,640px)] sm:w-[min(600px,calc(100vw-2rem))] sm:rounded-2xl sm:border sm:border-line"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-line px-4 py-1">
            <Search aria-hidden="true" className="size-5 shrink-0 text-fg-secondary" />
            <label htmlFor={`${uid}-input`} className="sr-only">
              {placeholder}
            </label>
            <input
              ref={inputRef}
              id={`${uid}-input`}
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={options.length ? optionId(Math.min(activeIdx, options.length - 1)) : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(options.length - 1, i + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  choose(options[activeIdx]);
                }
              }}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              className="min-h-12 w-full min-w-0 flex-1 bg-transparent text-[16px] text-fg outline-none placeholder:text-fg-secondary"
            />
            <kbd className="hidden shrink-0 rounded-badge border border-line bg-ink-50 px-1.5 font-sans text-caption text-fg-secondary sm:inline">Esc</kbd>
            <button type="button" onClick={close} className="focus-ring inline-flex min-h-11 shrink-0 items-center rounded-control px-2 text-body-sm font-semibold text-primary-700 sm:hidden">
              Cancel
            </button>
          </div>

          <div role="group" aria-label="Search in" className="flex flex-wrap gap-2 border-b border-line px-4 py-2" data-search-scopes="">
            {scopes.map((s) => {
              const on = s === scope;
              const showCount = s === "Pages" ? q.length > 0 : q.length >= 2 && state === "done";
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setScope(s);
                    inputRef.current?.focus();
                  }}
                  data-scope={s}
                  className={`focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors ${on ? "border-primary-500 bg-primary-50 text-primary-700" : "border-line bg-surface text-fg-secondary hover:border-ink-400 hover:text-fg"}`}
                >
                  {s}
                  {showCount && <span className="font-medium tabular-nums opacity-80">{countLabel(scopeCount(results, s, scopes))}</span>}
                </button>
              );
            })}
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {status}
          </p>

          <div id={listId} role="listbox" aria-label="Search results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            {!q ? (
              <>
                {recent.length > 0 && (
                  <div role="group" aria-labelledby={`${uid}-recent`} data-search-recent="">
                    {groupHead(`${uid}-recent`, "Recent")}
                    {options.filter(isRecent).map((o) =>
                      optionRow(
                        o,
                        <>
                          <span className="flex min-w-0 items-center gap-2">
                            <Search aria-hidden="true" className="size-4 shrink-0 text-fg-secondary" />
                            <span className="truncate">{o.recent.q}</span>
                          </span>
                          {o.recent.scope !== "All" && <span className="shrink-0 text-caption text-fg-secondary">{o.recent.scope}</span>}
                        </>,
                      ),
                    )}
                  </div>
                )}
                <div role="group" aria-labelledby={`${uid}-goto`}>
                  {groupHead(`${uid}-goto`, "Go to pages")}
                  {options.filter(isResult).map(resultRow)}
                </div>
              </>
            ) : (
              sections.map((s) => (
                <div key={s.scope} role="group" aria-labelledby={`${uid}-${s.scope}`}>
                  {groupHead(`${uid}-${s.scope}`, s.scope)}
                  {options
                    .filter((o) => (o.kind === "result" && s.items.includes(o.result)) || (o.kind === "more" && o.scope === s.scope))
                    .map((o) => (o.kind === "more" ? optionRow(o, <span className="font-semibold text-primary-700">{`+${o.more} more`}</span>) : isResult(o) ? resultRow(o) : null))}
                </div>
              ))
            )}
            {q && shown === 0 && <p className="px-3 py-6 text-center text-body-sm text-fg-secondary">{state === "loading" ? "Searching…" : state === "error" ? "Search failed. Please try again." : "No results."}</p>}
          </div>

          <p className="hidden border-t border-line px-4 py-2 text-caption text-fg-secondary sm:block" aria-hidden="true">
            ↑ ↓ to move · Enter to open · Esc to close
          </p>
        </div>
      </dialog>
    </>
  );
}
