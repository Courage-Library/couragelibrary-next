"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ComponentType, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import {
  BookOpen, Building2, CalendarRange, ChevronDown, CircleHelp, ClipboardCheck, Coins, Gift, GraduationCap, Hourglass, Inbox,
  Gem, LayoutDashboard, LibraryBig, Menu, MessageSquareHeart, MessageSquareText, Network, Newspaper, Palette, PanelLeftClose,
  PanelLeftOpen, Radio, Rocket, ScrollText, Settings, ShieldCheck, Sparkles, Trophy, UserCog, Users, X,
} from "lucide-react";
import { cn } from "@/components/ui/cn";
import { activeHref, type NavBadge, type NavBadges, type NavGroup, type NavIcon, type NavItem } from "@/lib/admin/nav";
import { DEFAULT_SIDEBAR_PREFS, SIDEBAR_PREFS_COOKIE, SIDEBAR_PREFS_MAX_AGE_S, serializeSidebarPrefs, type SidebarPrefs } from "@/lib/admin/sidebar-prefs";
import "./admin-sidebar.css";

/**
 * ADMIN-UX-16 (owner design 153) — the WHITE admin sidebar. Links come ONLY from lib/admin/nav.ts, already filtered for
 * the role + flags on the server (visibility is UI only — every page keeps its own guard).
 *   ≥ 768 px: ONE <aside data-admin-sidebar>: full (248 px, labels) or narrow (68 px icon rail: tooltip on hover / focus,
 *             a dot where a count is > 0). This browser's choice ("Collapse") is a cookie the server reads (no jump);
 *             with no choice: full from 1280 px, narrow below (admin-sidebar.css)
 *   < 768 px: a top bar "Menu" button opens the same list in a white modal drawer (native <dialog>: focus trapped, Esc closes)
 * Order: brand · Dashboard · Exams · Content · Tests · Students · Settings · (foot) Coming later (folded, muted) · Collapse.
 * RBAC-RB follow-up (owner 23 Dec 2026): Settings is a group with direct items (no tab row). On a screen shorter than the
 * tallest (Owner) sidebar the rows tighten (admin-sidebar.css, .cl-nav-fit) so the whole list fits one laptop screen.
 * One aria-current="page" (longest-prefix match), a real <button aria-expanded> for Coming later, visible focus everywhere.
 */
const ICONS: Record<NavIcon, ComponentType<{ className?: string; "aria-hidden"?: boolean; strokeWidth?: number }>> = {
  dashboard: LayoutDashboard, exams: GraduationCap, syllabus: ScrollText, library: LibraryBig, coverage: Rocket,
  learning: BookOpen, questions: CircleHelp, news: Newspaper, tree: Network, mocks: ClipboardCheck, testTypes: CalendarRange,
  users: Users, reports: Inbox, feedback: MessageSquareHeart, settings: Settings, institutes: Building2, rewards: Gift,
  coins: Coins, badge: Trophy, live: Radio, adaptive: Sparkles, team: UserCog, security: ShieldCheck, access: Gem,
  prompts: MessageSquareText, design: Palette,
};

/** what each count means, for assistive tech (the number alone is not enough) */
const BADGE_TEXT: Record<NavBadge, string> = { inReview: "waiting review", caDrafts: "drafts", supportWaiting: "waiting" };

const MARK = "/brand/courage-library-logo-suite/svg/mark.svg";
const POPPINS_600 = { fontFamily: "var(--font-poppins-600), var(--font-poppins), var(--font-inter), sans-serif", fontWeight: 600 } as const;

function savePrefs(p: SidebarPrefs) {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${SIDEBAR_PREFS_COOKIE}=${serializeSidebarPrefs(p)}; Path=/admin; Max-Age=${SIDEBAR_PREFS_MAX_AGE_S}; SameSite=Lax${secure}`;
  } catch {
    /* storage blocked: the choice is simply not remembered */
  }
}

/** A blue count (hidden when 0 or unreadable); in the narrow rail a dot instead. Text, not colour alone. */
function Count({ n, kind }: { n: number | null | undefined; kind: NavBadge }) {
  if (!n) return null;
  const label = n > 99 ? "99+" : String(n);
  return (
    <>
      <span
        className="cl-nav-count ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-cl-blue-text px-1.5 text-[12px] font-semibold leading-none tabular-nums text-white"
        data-nav-count={kind}
      >
        {label}
        <span className="sr-only"> {BADGE_TEXT[kind]}</span>
      </span>
      <span aria-hidden="true" className="cl-nav-dot absolute right-3 top-2 size-2 rounded-full bg-cl-blue-text" data-nav-dot={kind} />
    </>
  );
}

type TipFn = (el: HTMLElement | null, label: string) => void;
const tipHandlers = (onTip: TipFn | undefined, label: string) =>
  onTip
    ? {
        onMouseEnter: (e: MouseEvent<HTMLElement>) => onTip(e.currentTarget, label),
        onMouseLeave: () => onTip(null, ""),
        onFocus: (e: FocusEvent<HTMLElement>) => onTip(e.currentTarget, label),
        onBlur: () => onTip(null, ""),
      }
    : {};

const ROW = "cl-nav-row cl-nav-fit focus-ring relative flex h-10 w-full items-center gap-3 rounded-[10px] px-3 text-[14px] font-medium transition-colors duration-120";

function Row({ item, on, badges, muted, onNavigate, onTip }: { item: NavItem; on: boolean; badges: NavBadges; muted?: boolean; onNavigate?: () => void; onTip?: TipFn }) {
  const Icon = ICONS[item.icon];
  return (
    <li>
      <Link
        href={item.href}
        aria-current={on ? "page" : undefined}
        data-nav-item={item.label}
        className={cn(
          ROW,
          muted ? "text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal" : "text-cl-charcoal hover:bg-cl-cloud",
          on && "bg-cl-blue-tint font-semibold text-cl-blue-text shadow-[inset_3px_0_0_var(--color-cl-blue-text)] hover:bg-cl-blue-tint",
        )}
        onClick={onNavigate}
        {...tipHandlers(onTip, item.label)}
      >
        <Icon aria-hidden={true} strokeWidth={1.75} className={cn("size-[18px] shrink-0", on ? "text-cl-blue-text" : "text-cl-slate")} />
        <span className="cl-nav-text truncate">{item.label}</span>
        {item.badge && <Count n={badges[item.badge]} kind={item.badge} />}
      </Link>
    </li>
  );
}

function NavList({
  nav,
  active,
  badges,
  later,
  onLater,
  onNavigate,
  onTip,
  footer,
}: {
  nav: NavGroup[];
  active: string | null;
  badges: NavBadges;
  later: boolean;
  onLater: () => void;
  onNavigate?: () => void;
  onTip?: TipFn;
  footer?: ReactNode;
}) {
  const top = nav.filter((g) => g.placement !== "bottom");
  const bottom = nav.filter((g) => g.placement === "bottom");
  return (
    <>
      <ul className="flex flex-col" data-nav-top="">
        {top.map((g) => (
          <li key={g.id} className={cn(g.label && "mt-2")} data-nav-group={g.id}>
            {g.label && (
              <>
                <p className="cl-nav-heading px-3 pb-0.5 text-[12px] font-medium leading-4 text-cl-slate">{g.label}</p>
                <div aria-hidden="true" className="cl-nav-divider mx-auto mb-1.5 h-px w-8 bg-cl-line" />
              </>
            )}
            <ul className="flex flex-col gap-0.5" aria-label={g.label ?? undefined}>
              {g.items.map((it) => (
                <Row key={it.href + it.label} item={it} on={it.href === active} badges={badges} onNavigate={onNavigate} onTip={onTip} />
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <ul className="mt-auto flex flex-col gap-0.5 border-t border-cl-line pt-1.5" data-nav-bottom="">
        {bottom.map((g) => {
          if (!g.collapsed)
            return g.items.map((it) => <Row key={it.href + it.label} item={it} on={it.href === active} badges={badges} onNavigate={onNavigate} onTip={onTip} />);
          // Coming later: folded unless this browser opened it (or the current page is inside it)
          const open = later || g.items.some((it) => it.href === active);
          return (
            <li key={g.id} data-nav-group={g.id}>
              <button
                type="button"
                aria-expanded={open}
                onClick={onLater}
                data-nav-later=""
                className={cn(ROW, "text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal")}
                {...tipHandlers(onTip, g.label ?? "")}
              >
                <Hourglass aria-hidden={true} strokeWidth={1.75} className="size-[18px] shrink-0" />
                <span className="cl-nav-text">{g.label}</span>
                <ChevronDown aria-hidden={true} className={cn("cl-nav-text ml-auto size-4 transition-transform", open && "rotate-180")} />
              </button>
              {open && (
                <ul className="flex flex-col gap-0.5 pt-0.5" aria-label={g.label ?? undefined}>
                  {g.items.map((it) => (
                    <Row key={it.href + it.label} item={it} on={it.href === active} badges={badges} muted onNavigate={onNavigate} onTip={onTip} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {footer}
      </ul>
    </>
  );
}

/** The real logo mark (never recoloured or stretched: a square box at its own colours) + "Courage Library" + "Admin". */
function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link href="/admin" onClick={onNavigate} className="cl-nav-row focus-ring flex h-11 min-w-0 shrink-0 items-center gap-2.5 rounded-[10px] px-2" data-admin-brand="">
      {/* eslint-disable-next-line @next/next/no-img-element -- the static SVG mark from /public, square, at its own aspect ratio */}
      <img src={MARK} alt="" width={30} height={30} decoding="async" className="size-[30px] shrink-0 object-contain" />
      <span className="cl-nav-text flex min-w-0 flex-col leading-tight">
        <span className="truncate text-[15px] text-cl-charcoal" style={POPPINS_600}>
          Courage Library
        </span>
        <span className="text-[12px] font-medium text-cl-slate">Admin</span>
      </span>
      <span className="sr-only"> — Dashboard</span>
    </Link>
  );
}

export function AdminSidebar({
  nav,
  badges = {},
  prefs = DEFAULT_SIDEBAR_PREFS,
  pathname: pathnameOverride,
}: {
  nav: NavGroup[];
  badges?: NavBadges;
  /** this browser's choices, read from its cookie on the server (no layout jump) */
  prefs?: SidebarPrefs;
  /** test fixtures only: the page to mark as current (the app uses the real pathname) */
  pathname?: string;
}) {
  const realPath = usePathname();
  const pathname = pathnameOverride ?? (realPath || "/admin");
  const active = activeHref(pathname, nav);
  const [width, setWidth] = useState(prefs.width);
  const [later, setLater] = useState(prefs.later);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    // the modal's first focus is a real control (Close), never the drawer's scroll box
    if (drawerOpen && !d.open) {
      d.showModal();
      closeRef.current?.focus();
    }
    if (!drawerOpen && d.open) d.close();
  }, [drawerOpen]);
  useEffect(() => setDrawerOpen(false), [pathname]);

  /** the rail is narrow when it renders under 120 px (a choice, or "auto" below 1280 px) */
  const narrowNow = () => (asideRef.current?.offsetWidth ?? 248) < 120;

  const toggleWidth = () => {
    const next: SidebarPrefs = { width: narrowNow() ? "full" : "narrow", later };
    setWidth(next.width);
    setTip(null);
    savePrefs(next);
  };
  const toggleLater = () => {
    const next: SidebarPrefs = { width, later: !later };
    setLater(next.later);
    savePrefs(next);
  };
  // narrow rail only: a tooltip beside the icon (position: fixed, so the rail's own scrolling never clips it); visual
  // only — every link keeps its label for assistive tech
  const onTip = useCallback<TipFn>((el, label) => {
    if (!el || !label || (asideRef.current?.offsetWidth ?? 248) >= 120) return setTip(null);
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2, left: r.right + 8 });
  }, []);

  const collapse = (
    <li>
      <button type="button" onClick={toggleWidth} data-nav-collapse="" className={cn(ROW, "text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal")} {...tipHandlers(onTip, "Expand sidebar")}>
        <span className="cl-nav-when-full contents">
          <PanelLeftClose aria-hidden={true} strokeWidth={1.75} className="size-[18px] shrink-0" />
          <span className="cl-nav-text">Collapse</span>
        </span>
        <span className="cl-nav-when-narrow">
          <PanelLeftOpen aria-hidden={true} strokeWidth={1.75} className="size-[18px] shrink-0" />
          <span className="sr-only">Expand sidebar</span>
        </span>
      </button>
    </li>
  );

  return (
    <>
      {/* < 768 px: a white top bar with the menu button */}
      <div className="flex min-h-14 items-center gap-2 border-b border-cl-line bg-white px-3 md:hidden" data-admin-phone-bar="">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="focus-ring inline-flex size-11 items-center justify-center rounded-[10px] text-cl-charcoal hover:bg-cl-cloud"
          aria-label="Open admin menu"
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
        >
          <Menu aria-hidden="true" className="size-6" />
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element -- the static SVG mark, square */}
        <img src={MARK} alt="" width={26} height={26} decoding="async" className="size-[26px] shrink-0 object-contain" />
        <span className="text-[15px] text-cl-charcoal" style={POPPINS_600}>
          Courage Library
        </span>
        <span className="text-[12px] font-medium text-cl-slate">Admin</span>
      </div>

      {/* ≥ 768 px: the ONE sidebar (full or narrow) */}
      <aside
        data-admin-sidebar=""
        ref={asideRef}
        data-nav-width={width}
        aria-label="Admin navigation"
        className="hidden h-dvh shrink-0 flex-col overflow-y-auto border-r border-cl-line bg-white px-2.5 py-2.5 md:flex"
      >
        <Brand />
        <nav aria-label="Admin" className="mt-1 flex flex-1 flex-col">
          <NavList nav={nav} active={active} badges={badges} later={later} onLater={toggleLater} onTip={onTip} footer={collapse} />
        </nav>
        {tip && (
          <span
            aria-hidden="true"
            data-nav-tip=""
            className="pointer-events-none fixed z-80 -translate-y-1/2 whitespace-nowrap rounded-[8px] bg-cl-charcoal px-2.5 py-1.5 text-[13px] font-medium text-white shadow-e2"
            style={{ top: tip.top, left: tip.left }}
          >
            {tip.label}
          </span>
        )}
      </aside>

      {/* the phone drawer: native modal dialog, the same list (always with labels) */}
      <dialog
        ref={dialogRef}
        aria-label="Admin menu"
        onClose={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setDrawerOpen(false);
        }}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-white p-0 backdrop:bg-cl-charcoal/40"
        data-admin-drawer=""
      >
        <div className="flex h-full flex-col overflow-y-auto px-2.5 py-3" data-admin-drawer-scroll="">
          <div className="flex items-center justify-between gap-2">
            <Brand onNavigate={() => setDrawerOpen(false)} />
            <button
              ref={closeRef}
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-cl-charcoal hover:bg-cl-cloud"
              aria-label="Close admin menu"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          <nav aria-label="Admin (menu)" className="mt-2 flex min-h-0 flex-1 flex-col">
            <NavList nav={nav} active={active} badges={badges} later={later} onLater={toggleLater} onNavigate={() => setDrawerOpen(false)} />
          </nav>
        </div>
      </dialog>
    </>
  );
}
