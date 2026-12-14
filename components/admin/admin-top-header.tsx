"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { ExternalLink, LogOut } from "lucide-react";
import { breadcrumbs, pageContext, type AdminRole, type NavGroup } from "@/lib/admin/nav";
import { crumbLabelFor, getCrumbLabelState, getServerCrumbLabelState, subscribeCrumbLabel, withCrumbLabel } from "@/lib/admin/crumb-label";
import { clearRecent } from "@/lib/admin/search-ui";
import { logoutAction } from "@/app/(site)/auth/actions";
import { AdminSearch } from "@/components/admin/admin-search";
import type { AdminSearchResponse } from "@/app/(site)/admin/search/actions";

/**
 * ADMIN-UX-8 (owner design 143) top bar, 64 px: the page's path on the left (every part links back, the last is the
 * current page; a page may rename ONLY the last part via <AdminCrumbLabel>); on the right ONLY the round search button
 * (Ctrl/Cmd+K) and the avatar button. The avatar menu holds the first name + the real role (from the session), "View
 * student site" and Sign out (the existing sign-out action; it also clears Recent searches from this browser).
 */
export function AdminTopHeader({
  nav,
  role,
  firstName,
  search,
}: {
  nav: NavGroup[];
  role: AdminRole;
  firstName: string | null;
  /** unused since ADMIN-UX-8 (the panel words it from the role); kept so the layout is unchanged */
  searchPlaceholder?: string;
  /** the screenshot fixture only (made-up rows); the admin layout never passes it, so the real server search runs */
  search?: (q: string) => Promise<AdminSearchResponse>;
}) {
  const pathname = usePathname() || "/admin";
  const { title } = pageContext(pathname, nav);
  // ADMIN-UX-8: a label the page set for THIS pathname only (never another page's)
  const crumbLabel = crumbLabelFor(useSyncExternalStore(subscribeCrumbLabel, getCrumbLabelState, getServerCrumbLabelState), pathname);
  // ADMIN-UX-2 fixes (decision 134): the ONE path of the page — every part links back, the last is the current page
  const crumbs = breadcrumbs(pathname, nav);
  const path = withCrumbLabel(crumbs, crumbLabel);
  return (
    <header data-admin-header="" className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 lg:px-6">
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1" data-admin-location="">
        <ol className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-body-sm text-fg-secondary">
          {path.length === 0 ? (
            <li className="min-w-0 truncate">
              <span aria-current="page" className="font-semibold text-fg">
                {crumbLabel ?? title}
              </span>
            </li>
          ) : (
            path.map((c, i) => {
              const last = i === path.length - 1;
              return (
                <li key={`${c.label}-${i}`} className={`flex items-center gap-1 ${last ? "min-w-0" : "shrink-0"}`}>
                  {i > 0 && <span aria-hidden="true">/</span>}
                  {last || !c.href ? (
                    <span aria-current={last ? "page" : undefined} className={last ? "truncate font-semibold text-fg" : undefined}>
                      {c.label}
                    </span>
                  ) : (
                    <Link href={c.href} className="focus-ring inline-flex min-h-9 items-center rounded-badge text-fg-secondary hover:text-fg hover:underline">
                      {c.label}
                    </Link>
                  )}
                </li>
              );
            })
          )}
        </ol>
      </nav>
      <div className="flex shrink-0 items-center gap-2" data-admin-bar-right="">
        <AdminSearch nav={nav} role={role} search={search} />
        <AccountMenu role={role} firstName={firstName} pathname={pathname} />
      </div>
    </header>
  );
}

/** The avatar button + its menu (menu button pattern: ↑ ↓ Home End move, Esc closes and returns focus, Tab / outside click closes). */
function AccountMenu({ role, firstName, pathname }: { role: AdminRole; firstName: string | null; pathname: string }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `${useId()}-account-menu`;
  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const closeToButton = () => {
    setOpen(false);
    btnRef.current?.focus();
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(list.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      closeToButton();
    } else if (e.key === "Tab") setOpen(false);
  };

  // STUDIO-P2-POLISH: first name + initial avatar (from the own profile; never the address)
  const initial = (firstName ?? (role === "admin" ? "A" : "S")).charAt(0).toUpperCase();
  const itemClass = "focus-ring flex min-h-11 w-full items-center gap-2 rounded-control px-3 text-left text-body-sm font-medium text-fg hover:bg-ink-50 focus:bg-ink-50";
  return (
    <div className="relative" data-admin-person="">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={firstName ? `Account menu, ${firstName}` : "Account menu"}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        data-admin-avatar=""
        className="focus-ring brand-gradient flex size-10 items-center justify-center rounded-full text-[15px] font-bold text-white"
      >
        <span aria-hidden="true">{initial}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKey}
          data-admin-account-menu=""
          className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-e3"
        >
          <div role="none" className="flex items-center justify-between gap-2 px-3 pb-2 pt-1.5">
            {firstName && <span className="min-w-0 truncate text-[14px] font-semibold text-fg">{firstName}</span>}
            <span className="ml-auto shrink-0 rounded-badge border border-line bg-ink-50 px-2 py-0.5 text-caption font-semibold text-fg-secondary" data-admin-role={role} data-badge="">
              {role === "admin" ? "Admin" : "Staff"}
            </span>
          </div>
          <Link href="/" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={itemClass}>
            View student site <ExternalLink aria-hidden="true" className="ml-auto size-4 text-fg-secondary" />
          </Link>
          <div role="separator" className="mx-1 my-1.5 border-t border-line" />
          {/* the existing sign-out flow, unchanged (app/(site)/auth/actions.ts); Recent searches leave this browser first */}
          <form action={logoutAction} onSubmit={() => clearRecent()} role="none">
            <button type="submit" role="menuitem" tabIndex={-1} className={itemClass} data-sign-out="">
              <LogOut aria-hidden="true" className="size-4 text-fg-secondary" />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
