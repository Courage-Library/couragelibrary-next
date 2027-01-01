import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { logoutAction } from "@/app/(site)/auth/actions";
import type { NavLabels } from "@/content/nav/labels";
import { accountLinks, activeStudentKey, bottomItems, studentItems, studentTitle, tabLights, STUDENT_HOME, type AccountView, type MenuLink, type StudentFlags, type StudentItem } from "@/lib/nav/student-nav";
import { ChartColumn, ChevronLeft, ChevronRight, CircleHelp, CreditCard, LayoutDashboard, LockKeyhole, LogOut, Settings } from "lucide-react";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import type { ShellProfile } from "@/lib/settings/server";
import { TwinIcon, type TwinName } from "@/components/icons/solid-twins";
import { Icon } from "@/components/icons/icon";
import { StudentNavEnhancer } from "./student-nav-enhancer";
// UI-0: the shell owns its stylesheet (route-level, loaded with the (site) layout) — it is no longer in the root CSS
import "@/app/nav-student.css";

/**
 * NAV-1 Stage B — THE student shell (docs/design/NAV_V1_SPEC.md §2, owner-approved 23 Nov 2026) for every per-request
 * page of a signed-in user: a left sidebar ≥ 1024 px (240 / 72 px, collapse remembered client-side and applied before the
 * first paint — lib/ui/nav-prefs.ts), a top bar with the avatar menu, and < 1024 px a top bar + a bottom tab bar with the
 * "More" sheet (LEARN-CANONICAL L2: Home · Learn · Practice · Mocks · More) and an avatar sheet. Exam attempts never get it (exam focus — AppShell).
 * A server component: all markup is HTML (links work without JavaScript; the avatar menu / sheet is a native <details>);
 * StudentNavEnhancer adds the collapse toggle, focus handling, the active item after client navigation and the language
 * preference. It shows only the signed-in user's own name (from the session the shell already read). Sign out = the
 * existing sign-out form (logoutAction), unchanged. Colours: cl-* tokens only (app/nav.css).
 * UI-0b ICONS (owner decision 202): the nav meanings are Lucide icons drawn from the one twins file
 * (components/icons/solid-twins.tsx) — outline, and the solid twin in Space Blue with a small pop on the aria-current item
 * only (app/nav-student.css); help / collapse / account / sign out are Lucide utility icons via <Icon>. Sizes: phone bar 24,
 * sidebar and avatar sheet 20.
 * ONBOARD-FIX-1 (settings mockup v4, owner 25 Dec 2026): ONE avatar everywhere — the student's Courage animal (streamed:
 * the shell never waits; a neutral circle until it arrives); the menu opens with avatar + name + @Courage ID (a link to the
 * Profile page), then Profile / Settings / Help with icons and Sign out. The language switch left the menu (the content
 * language is in Settings › Preparation).
 * UI-1 AVATAR DRAWER (owner, mockup "Avatar drawer · before / after", 1 Jan 2027): the name row IS the link to Profile
 * (chevron; the main exam before the @Courage ID), a flat row — no boxed card; no separate Profile item. Groups: Study
 * (Current Affairs, Mistake Vault — phone only, the sidebar has them on desktop) and Account (Settings, Help & support,
 * Billing / Admin studio when they apply); the plan line; Sign out last, in red. Rows 50 px, Lucide 20 px. The current
 * page is marked like the bottom bar (aria-current: the solid twin on a light blue row). The honest facts (streak and
 * Memory Lock chips, "N due", "Today", the plan line) are in the HTML as HIDDEN spots: the enhancer loads them from a
 * lazy chunk only when the drawer opens (lib/drawer/facts.ts) — no read on any page render.
 * UI-0 FOUNDATION (owner, 31 Dec 2026): phone bar = Today · Practice · Mocks · Learn (no "More"); Current Affairs and
 * Mistake Vault are the first items of the avatar SHEET on phones (hidden on desktop, where the sidebar has them); no coin
 * balance in the shell (coins wait for their own lane); the lesson page hides the phone bar (reading mode, CSS only:
 * [data-reading] in app/nav-student.css). The shell stylesheet is imported here, not by the root layout.
 */

function Brand({ variant }: { variant: "side" | "phone" }) {
  // static SVGs of the final logo suite (never recoloured): the lock-up expanded / on phones, the mark when collapsed
  return (
    <Link className={`cl-ss__brand cl-ss__brand--${variant}`} href={STUDENT_HOME} aria-label="Courage Library">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="cl-ss__lockup" src="/brand/courage-library-logo-suite/svg/logo-horizontal.svg" alt="" width={variant === "phone" ? 122 : 132} height={variant === "phone" ? 26 : 28} decoding="async" />
      {variant === "side" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="cl-ss__mark" src="/brand/courage-library-logo-suite/svg/mark.svg" alt="" width={28} height={28} decoding="async" />
      )}
    </Link>
  );
}

function ProChip({ paywall }: { paywall: Promise<boolean> }) {
  return (
    <Suspense fallback={null}>
      <ResolvedProChip paywall={paywall} />
    </Suspense>
  );
}
async function ResolvedProChip({ paywall }: { paywall: Promise<boolean> }) {
  return (await paywall) ? <span className="cl-ss__pro" data-pro-chip="">PRO</span> : null;
}

/** UI-0b: each nav meaning → its Lucide twin (Results has no route yet: a plain Lucide outline icon, no twin) */
const NAV_TWIN: Record<Exclude<StudentItem["icon"], "results">, TwinName> = {
  home: "house",
  practice: "square-pen",
  mocks: "clipboard-check",
  learn: "book-open",
  "current-affairs": "newspaper",
  "mistake-vault": "archive",
};
function NavIcon({ icon, size }: { icon: StudentItem["icon"]; size: 20 | 24 }) {
  if (icon === "results") return size === 24 ? <Icon icon={ChartColumn} size={24} /> : <Icon icon={ChartColumn} size={20} />;
  return <TwinIcon name={NAV_TWIN[icon]} size={size} />;
}

function SideItem({ it, current, paywall }: { it: StudentItem; current: boolean; paywall: Promise<boolean> }) {
  return (
    <li>
      <Link className="cl-ss__it" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key} title={it.label}>
        <NavIcon icon={it.icon} size={20} />
        <span className="cl-ss__lbl">{it.label}</span>
        {it.key === "mistakeVault" && <ProChip paywall={paywall} />}
      </Link>
    </li>
  );
}

function BarItem({ it, current }: { it: StudentItem; current: boolean }) {
  return (
    <Link className="cl-ss__tab" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key} data-student-keys={tabLights(it.key)}>
      <NavIcon icon={it.icon} size={24} />
      <span>{it.label}</span>
    </Link>
  );
}

/** An avatar-menu link. `document` items (Admin studio) are a plain <a>: a full page load, never a client navigation —
 *  the admin workspace must not render inside this shell (ADMIN-SHELL-NESTED, lib/nav/student-nav.ts MenuLink). */
/** ONBOARD-FIX-1 (mockup v4): the account items' utility icons (UI-0b: 20 px, like the sheet's nav links) */
function MenuIcon({ k }: { k: MenuLink["key"] }) {
  const c = "cl-ss__ic";
  switch (k) {
    case "settings":
      return <Icon icon={Settings} size={20} className={c} />;
    case "help":
      return <Icon icon={CircleHelp} size={20} className={c} />;
    case "billing":
      return <Icon icon={CreditCard} size={20} className={c} />;
    case "admin":
      return <Icon icon={LayoutDashboard} size={20} className={c} />;
    default:
      return null;
  }
}
/** UI-1: the row's chevron (decorative) */
function Chevron() {
  return <Icon icon={ChevronRight} size={20} className="cl-ss__chev" />;
}
/** UI-1: a hidden fact spot on a row ("N due", "Today") — filled and shown by the lazy chunk only when real */
function FactMeta({ k }: { k: "due" | "caToday" }) {
  return <span className="cl-ss__meta" data-fact={k} hidden />;
}
/** UI-1: a menu link plus whether it is the current page (from the request path) */
type ShellLink = MenuLink & { current?: boolean };
function MenuItem({ l }: { l: ShellLink }) {
  const icon = <MenuIcon k={l.key} />;
  if (l.document) {
    // a full page load into the admin workspace (ADMIN-SHELL-NESTED): never current here, no chevron
    return (
      <a className="cl-ss__mi" href={l.href} data-account-item={l.key} data-full-load="">
        {icon}
        {l.label}
      </a>
    );
  }
  return (
    <Link className="cl-ss__mi" href={l.href} aria-current={l.current ? "page" : undefined} data-account-item={l.key}>
      {icon}
      <span className="cl-ss__lbl2">{l.label}</span>
      <Chevron />
    </Link>
  );
}

/** ONBOARD-FIX-1: the student's Courage animal (or initials from the Courage ID) — streamed; a neutral circle meanwhile */
function ShellAvatar({ profile, size }: { profile: Promise<ShellProfile | null>; size: number }) {
  return (
    <Suspense fallback={<span className="cl-ss__avph" style={{ width: size, height: size }} aria-hidden="true" />}>
      <ResolvedShellAvatar profile={profile} size={size} />
    </Suspense>
  );
}
async function ResolvedShellAvatar({ profile, size }: { profile: Promise<ShellProfile | null>; size: number }) {
  const p = await profile;
  // no row (or the read failed): the neutral circle stays — never a "?" or the real name's initials
  if (!p) return <span className="cl-ss__avph" style={{ width: size, height: size }} aria-hidden="true" />;
  return <CourageAvatar choice={p.avatarChoice} username={p.username} size={size} decorative />;
}
async function WhoName({ profile, fallback }: { profile: Promise<ShellProfile | null>; fallback: string }) {
  const p = await profile;
  return (
    <>
      <b>{p?.displayName || fallback}</b>
      {/* UI-1: the main exam (a hidden spot, filled lazily) before the @Courage ID */}
      <span className="cl-ss__sub">
        <span data-fact="exam" hidden />
        {p?.username && <span className="cl-ss__cid">@{p.username}</span>}
      </span>
    </>
  );
}
function WhoFallback({ name }: { name: string }) {
  return (
    <>
      <b>{name}</b>
      <span className="cl-ss__sub">
        <span data-fact="exam" hidden />
      </span>
    </>
  );
}

export interface StudentShellProps {
  t: NavLabels;
  account: AccountView;
  /** practice / payments are server flags (known); the paywall switch streams (bounded, never rejects) */
  flags: Omit<StudentFlags, "paywall">;
  paywall: Promise<boolean>;
  pathname: string;
  /** ONBOARD-FIX-1: the student's own avatar + Courage ID + display name (one own-row read, streamed, never rejects) */
  profile?: Promise<ShellProfile | null>;
  footer: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}

const NO_PROFILE: Promise<ShellProfile | null> = Promise.resolve(null);

export function StudentShell({ t, account, flags, paywall, pathname, profile = NO_PROFILE, footer, banner, children }: StudentShellProps) {
  // the PRO chip itself streams; the item list never depends on the switch (paywall false here = no layout change)
  const f: StudentFlags = { ...flags, paywall: false };
  const items = studentItems(t, f);
  const bar = bottomItems(t, f);
  const active = activeStudentKey(pathname);
  const lit = (it: StudentItem) => !!active && tabLights(it.key).split(",").includes(active);
  const title = studentTitle(t, pathname, f);
  // UI-1: the Account rows' current page, from the request path (the enhancer keeps the nav rows in step after a client
  // navigation; the drawer itself closes on every route change)
  const here = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  const mark = (l: MenuLink): ShellLink => ({ ...l, label: l.key === "help" ? t.helpSupport : l.label, current: !l.document && (here === l.href || here.startsWith(`${l.href}/`)) });
  const links = accountLinks(t, account, f, false).map(mark);
  const sheetOnly = accountLinks(t, account, f, true).filter((l) => !links.some((x) => x.key === l.key)).map(mark);

  return (
    <div className="cl-ss" data-student-shell="">
      <aside className="cl-ss__side" aria-label={t.studentNav}>
        <Brand variant="side" />
        <nav className="cl-ss__nav" aria-label={t.studentNav}>
          <ul>
            {items.map((it) => (
              <SideItem key={it.key} it={it} current={active === it.key} paywall={paywall} />
            ))}
          </ul>
        </nav>
        <div className="cl-ss__foot">
          <Link className="cl-ss__it" href="/help" title={t.help} aria-current={pathname === "/help" ? "page" : undefined}>
            <Icon icon={CircleHelp} className="cl-ss__ic" />
            <span className="cl-ss__lbl">{t.help}</span>
          </Link>
          <button type="button" className="cl-ss__it cl-ss__toggle" data-sidebar-toggle="" data-label-collapse={t.collapse} data-label-expand={t.expand} aria-label={t.collapse} title={t.collapse}>
            <Icon icon={ChevronLeft} className="cl-ss__ic" />
            <span className="cl-ss__lbl">{t.collapse}</span>
          </button>
        </div>
      </aside>

      <div className="cl-ss__col">
        <header className="cl-ss__top" data-student-top="">
          <Brand variant="phone" />
          {title ? (
            <p className="cl-ss__title" data-student-title="">
              {title}
            </p>
          ) : (
            <p className="cl-ss__title" data-student-title="" />
          )}
          <span className="cl-ss__sp" />
          <details className="cl-ss__acct" data-account-menu="">
            <summary className="cl-ss__av cl-ss__av--animal" aria-label={`${t.account}: ${account.name}`} data-account-toggle="">
              <ShellAvatar profile={profile} size={38} />
            </summary>
            <div className="cl-ss__backdrop" data-account-backdrop="" aria-hidden="true" />
            <div className="cl-ss__menu" role="dialog" aria-label={t.account} data-account-panel="">
              <span className="cl-ss__grab" aria-hidden="true" />
              {account.profile ? (
                <Link className="cl-ss__who cl-ss__who--link" href="/profile" data-account-item="who">
                  <ShellAvatar profile={profile} size={44} />
                  <span className="cl-ss__whotx">
                    <Suspense fallback={<WhoFallback name={account.name} />}>
                      <WhoName profile={profile} fallback={account.name} />
                    </Suspense>
                  </span>
                  <Chevron />
                </Link>
              ) : (
                <div className="cl-ss__who">
                  <ShellAvatar profile={profile} size={44} />
                  <span className="cl-ss__whotx">
                    <Suspense fallback={<WhoFallback name={account.name} />}>
                      <WhoName profile={profile} fallback={account.name} />
                    </Suspense>
                  </span>
                </div>
              )}
              {/* UI-1: the two honest chips — hidden until the lazy facts say they are real (1+) */}
              <p className="cl-ss__chips" data-fact-chips="" hidden>
                <span className="cl-ss__chip" data-fact="streak" hidden>
                  <TwinIcon name="flame" size={16} />
                  <span data-fact-text="" />
                </span>
                <span className="cl-ss__chip" data-fact="locked" hidden>
                  <Icon icon={LockKeyhole} size={16} />
                  <span data-fact-text="" />
                </span>
              </p>
              <p className="cl-ss__sec cl-ss__sheet-only" id="cl-ss-study" aria-hidden="true">
                {t.study}
              </p>
              <ul className="cl-ss__links cl-ss__sheet-only" aria-labelledby="cl-ss-study">
                {bar.sheet.map((it) => (
                  <li key={it.key} className="cl-ss__sheet-only">
                    <Link className="cl-ss__mi" href={it.href} aria-current={active === it.key ? "page" : undefined} data-student-key={it.key} data-account-item={it.key}>
                      <NavIcon icon={it.icon} size={20} />
                      <span className="cl-ss__lbl2">{it.label}</span>
                      <FactMeta k={it.key === "mistakeVault" ? "due" : "caToday"} />
                      <Chevron />
                    </Link>
                  </li>
                ))}
                {sheetOnly.map((l) => (
                  <li key={l.key} className="cl-ss__sheet-only">
                    <MenuItem l={l} />
                  </li>
                ))}
              </ul>
              <p className="cl-ss__sec" id="cl-ss-account" aria-hidden="true">
                {t.account}
              </p>
              <ul className="cl-ss__links" aria-labelledby="cl-ss-account">
                {links.map((l) => (
                  <li key={l.key}>
                    <MenuItem l={l} />
                  </li>
                ))}
              </ul>
              {/* UI-1: "Free during early access" — only while the paywall switch is known to be off (lazy fact) */}
              <p className="cl-ss__plan" data-fact="plan" hidden />
              {/* the existing sign-out flow, unchanged (app/(site)/auth/actions.ts) */}
              <form action={logoutAction} className="cl-ss__outf">
                <button type="submit" className="cl-ss__out" data-sign-out="">
                  <Icon icon={LogOut} size={20} className="cl-ss__ic" />
                  {t.signOut}
                </button>
              </form>
            </div>
          </details>
        </header>
        {banner}
        <main id="main-content" tabIndex={-1} className="cl-ss__main">
          {children}
        </main>
        {footer}
      </div>

      <nav className="cl-ss__bar" aria-label={t.studentNav} data-student-bar="">
        {bar.tabs.map((it) => (
          <BarItem key={it.key} it={it} current={lit(it)} />
        ))}
      </nav>
      <StudentNavEnhancer />
    </div>
  );
}
