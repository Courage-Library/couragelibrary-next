"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { breadcrumbs, pageContext, type AdminRole, type NavGroup } from "@/lib/admin/nav";
import { AdminSearch } from "@/components/admin/admin-search";

/**
 * ADMIN-UX-1 phase B header: where you are (group / page, from the same nav config), global search (Ctrl/Cmd+K), the
 * real role (no hard-coded "Super Admin", no e-mail, no decorative badges or dead bell), and a link to the student site.
 */
export function AdminTopHeader({ nav, role, firstName, searchPlaceholder }: { nav: NavGroup[]; role: AdminRole; firstName: string | null; searchPlaceholder: string }) {
  const pathname = usePathname() || "/admin";
  const { title } = pageContext(pathname, nav);
  // ADMIN-UX-2 fixes (decision 134): the ONE path of the page — every part links back, the last is the current page
  const crumbs = breadcrumbs(pathname, nav);
  return (
    <header data-admin-header="" className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2 lg:px-6">
      <nav aria-label="Breadcrumb" className="min-w-0" data-admin-location="">
        <ol className="flex flex-wrap items-center gap-1 text-body-sm text-fg-secondary">
          {crumbs.length === 0 ? (
            <li>
              <span aria-current="page" className="font-semibold text-fg">
                {title}
              </span>
            </li>
          ) : (
            crumbs.map((c, i) => {
              const last = i === crumbs.length - 1;
              return (
                <li key={`${c.label}-${i}`} className="flex items-center gap-1">
                  {i > 0 && <span aria-hidden="true">/</span>}
                  {last || !c.href ? (
                    <span aria-current={last ? "page" : undefined} className={last ? "font-semibold text-fg" : undefined}>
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
      <div className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
        <AdminSearch placeholder={searchPlaceholder} nav={nav} />
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Link href="/" className="focus-ring inline-flex min-h-9 items-center gap-1 rounded-control px-2 text-[13px] font-semibold text-primary-700 hover:bg-primary-50">
          Student site <ExternalLink aria-hidden="true" className="size-3.5" />
        </Link>
        <span className="rounded-badge border border-line bg-ink-50 px-2 py-0.5 text-[11.5px] font-semibold text-fg-secondary" data-admin-role={role}>
          {role === "admin" ? "Admin" : "Staff"}
        </span>
        {/* STUDIO-P2-POLISH: first name + initial avatar (from the own profile; never the e-mail) */}
        <span className="flex items-center gap-2" data-admin-person="">
          {firstName && <span className="text-[14px] font-semibold text-fg">{firstName}</span>}
          <span aria-hidden="true" className="brand-gradient flex size-9 items-center justify-center rounded-full text-[14px] font-bold text-white">
            {(firstName ?? (role === "admin" ? "A" : "S")).charAt(0).toUpperCase()}
          </span>
        </span>
      </div>
    </header>
  );
}
