import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { logoutAction } from "@/app/(site)/auth/actions";
import type { NavLabels } from "@/content/nav/labels";
import { accountLinks, activeStudentKey, bottomItems, studentItems, studentTitle, STUDENT_HOME, type AccountView, type MenuLink, type StudentFlags, type StudentItem } from "@/lib/nav/student-nav";
import { ChevronLeft, CircleHelp, CreditCard, Ellipsis, LayoutDashboard, LogOut, Settings, User } from "lucide-react";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import type { ShellProfile } from "@/lib/settings/server";
import { BrandIcon } from "@/components/icons/brand-icon";
import { Icon } from "@/components/icons/icon";
import { StudentNavEnhancer } from "./student-nav-enhancer";
import { CoinBalance } from "./coin-balance";

/**
 * NAV-1 Stage B — THE student shell (docs/design/NAV_V1_SPEC.md §2, owner-approved 23 Nov 2026) for every per-request
 * page of a signed-in user: a left sidebar ≥ 1024 px (240 / 72 px, collapse remembered client-side and applied before the
 * first paint — lib/ui/nav-prefs.ts), a top bar with the avatar menu, and < 1024 px a top bar + a bottom tab bar with the
 * "More" sheet (LEARN-CANONICAL L2: Home · Learn · Practice · Mocks · More) and an avatar sheet. Exam attempts never get it (exam focus — AppShell).
 * A server component: all markup is HTML (links work without JavaScript; the avatar menu / sheet is a native <details>);
 * StudentNavEnhancer adds the collapse toggle, focus handling, the active item after client navigation and the language
 * preference. It shows only the signed-in user's own name (from the session the shell already read). Sign out = the
 * existing sign-out form (logoutAction), unchanged. Colours: cl-* tokens only (app/nav.css).
 * BRAND-ICONS-1: the nav meanings are THE brand icons (active style on the aria-current item only); More / help /
 * collapse / sign out are Lucide utility icons via <Icon>.
 * ONBOARD-FIX-1 (settings mockup v4, owner 25 Dec 2026): ONE avatar everywhere — the student's Courage animal (streamed:
 * the shell never waits; a neutral circle until it arrives); the menu opens with avatar + name + @Courage ID (a link to the
 * Profile page), then Profile / Settings / Help with icons and Sign out. The language switch left the menu (the content
 * language is in Settings › Preparation).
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

function SideItem({ it, current, paywall }: { it: StudentItem; current: boolean; paywall: Promise<boolean> }) {
  return (
    <li>
      <Link className="cl-ss__it" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key} title={it.label}>
        <BrandIcon name={it.icon} size={20} active="current" />
        <span className="cl-ss__lbl">{it.label}</span>
        {it.key === "mistakeVault" && <ProChip paywall={paywall} />}
      </Link>
    </li>
  );
}

function BarItem({ it, current }: { it: StudentItem; current: boolean }) {
  return (
    <Link className="cl-ss__tab" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key}>
      <BrandIcon name={it.icon} size={22} active="current" />
      <span>{it.label}</span>
    </Link>
  );
}

/** An avatar-menu link. `document` items (Admin studio) are a plain <a>: a full page load, never a client navigation —
 *  the admin workspace must not render inside this shell (ADMIN-SHELL-NESTED, lib/nav/student-nav.ts MenuLink). */
/** ONBOARD-FIX-1 (mockup v4): the account items' utility icons (the brand meanings keep their brand icons elsewhere) */
function MenuIcon({ k }: { k: MenuLink["key"] }) {
  const c = "cl-ss__ic cl-ss__ic--sm";
  switch (k) {
    case "profile":
      return <Icon icon={User} size={18} className={c} />;
    case "settings":
      return <Icon icon={Settings} size={18} className={c} />;
    case "help":
      return <Icon icon={CircleHelp} size={18} className={c} />;
    case "billing":
      return <Icon icon={CreditCard} size={18} className={c} />;
    case "admin":
      return <Icon icon={LayoutDashboard} size={18} className={c} />;
    default:
      return null;
  }
}
function MenuItem({ l }: { l: MenuLink }) {
  const icon = <MenuIcon k={l.key} />;
  if (l.document) {
    return (
      <a className="cl-ss__mi" href={l.href} data-account-item={l.key} data-full-load="">
        {icon}
        {l.label}
      </a>
    );
  }
  return (
    <Link className="cl-ss__mi" href={l.href} data-account-item={l.key}>
      {icon}
      {l.label}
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
      {p?.username && <span className="cl-ss__cid">@{p.username}</span>}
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
  /** COURSE-UX-1 (owner: kept, flag-gated): the coin balance in the top bar while lesson coins are on */
  lessonCoins: boolean;
  /** ONBOARD-FIX-1: the student's own avatar + Courage ID + display name (one own-row read, streamed, never rejects) */
  profile?: Promise<ShellProfile | null>;
  footer: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}

const NO_PROFILE: Promise<ShellProfile | null> = Promise.resolve(null);

export function StudentShell({ t, account, flags, paywall, pathname, lessonCoins, profile = NO_PROFILE, footer, banner, children }: StudentShellProps) {
  // the PRO chip itself streams; the item list never depends on the switch (paywall false here = no layout change)
  const f: StudentFlags = { ...flags, paywall: false };
  const items = studentItems(t, f);
  const bar = bottomItems(t, f);
  const active = activeStudentKey(pathname);
  const title = studentTitle(t, pathname, f);
  const links = accountLinks(t, account, f, false);
  const sheetOnly = accountLinks(t, account, f, true).filter((l) => !links.some((x) => x.key === l.key));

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
          <CoinBalance enabled={lessonCoins} />
          <details className="cl-ss__acct" data-account-menu="">
            <summary className="cl-ss__av cl-ss__av--animal" aria-label={`${t.account}: ${account.name}`} data-account-toggle="">
              <ShellAvatar profile={profile} size={38} />
            </summary>
            <div className="cl-ss__backdrop" data-account-backdrop="" aria-hidden="true" />
            <div className="cl-ss__menu" role="dialog" aria-label={t.account} data-account-panel="">
              <span className="cl-ss__grab" aria-hidden="true" />
              {account.profile ? (
                <Link className="cl-ss__who cl-ss__who--link" href="/profile" data-account-item="who">
                  <ShellAvatar profile={profile} size={48} />
                  <span className="cl-ss__whotx">
                    <Suspense fallback={<b>{account.name}</b>}>
                      <WhoName profile={profile} fallback={account.name} />
                    </Suspense>
                  </span>
                </Link>
              ) : (
                <div className="cl-ss__who">
                  <ShellAvatar profile={profile} size={48} />
                  <span className="cl-ss__whotx">
                    <Suspense fallback={<b>{account.name}</b>}>
                      <WhoName profile={profile} fallback={account.name} />
                    </Suspense>
                  </span>
                </div>
              )}
              <ul className="cl-ss__links">
                {sheetOnly.map((l) => (
                  <li key={l.key} className="cl-ss__sheet-only">
                    <MenuItem l={l} />
                  </li>
                ))}
                {links.map((l) => (
                  <li key={l.key}>
                    <MenuItem l={l} />
                  </li>
                ))}
              </ul>
              {/* the existing sign-out flow, unchanged (app/(site)/auth/actions.ts) */}
              <form action={logoutAction} className="cl-ss__outf">
                <button type="submit" className="cl-ss__out" data-sign-out="">
                  <Icon icon={LogOut} size={18} className="cl-ss__ic cl-ss__ic--sm" />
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
          <BarItem key={it.key} it={it} current={active === it.key} />
        ))}
        {/* LEARN-CANONICAL L2: "More" — a sheet (native <details>, like the avatar sheet) with the other student items */}
        <details className="cl-ss__more" data-more-menu="">
          <summary className="cl-ss__tab" data-more-toggle="" data-more-keys={bar.more.map((it) => it.key).join(",")} data-active={bar.more.some((it) => it.key === active) ? "" : undefined}>
            <Icon icon={Ellipsis} size={22} className="cl-ss__ic" />
            <span>{t.more}</span>
          </summary>
          <div className="cl-ss__backdrop" data-more-backdrop="" aria-hidden="true" />
          <div className="cl-ss__menu" role="dialog" aria-label={t.more} data-more-panel="">
            <span className="cl-ss__grab" aria-hidden="true" />
            <ul className="cl-ss__links">
              {bar.more.map((it) => (
                <li key={it.key}>
                  <Link className="cl-ss__mi" href={it.href} aria-current={active === it.key ? "page" : undefined} data-student-key={it.key}>
                    <BrandIcon name={it.icon} size={20} active="current" />
                    {it.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </details>
      </nav>
      <StudentNavEnhancer />
    </div>
  );
}
