import { notFound } from "next/navigation";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { AdminSectionBar } from "@/components/admin/admin-section-bar";
import { pageContext, visibleNav } from "@/lib/admin/nav";
import { presetViewer } from "@/lib/admin/viewer";
import { readSidebarPrefs } from "@/lib/admin/sidebar-prefs";

/**
 * ADMIN-UX-16 test fixture: the REAL white sidebar + the section bar (route tabs) inside the admin shell markup,
 * with made-up counts, for the owner's screenshots — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: the nav is the static config filtered for the chosen role; the counts are invented
 * ?path=/admin/questions (the page marked current) · ?role=owner|admin|staff · ?w=auto|full|narrow · ?later=1 · ?zero=1
 * (role=owner: every key, as the Owner holds them — RBAC-RB follow-up, the tallest sidebar)
 */
export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function AdminSidebarFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const role = one(sp.role);
  const can = role === "owner" ? () => true : presetViewer(role === "staff" ? "staff" : "admin").can;
  const path = /^\/admin(\/[a-z0-9/-]*)?$/.test(one(sp.path)) ? one(sp.path) : "/admin/questions";
  const prefs = readSidebarPrefs(`${one(sp.w) || "auto"}.${one(sp.later) === "1" ? 1 : 0}`);
  const nav = visibleNav(can, { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: true, PAYMENTS: true });
  const badges = one(sp.zero) === "1" ? { inReview: 0, caDrafts: 0, supportWaiting: 0 } : { inReview: 12, caDrafts: 3, supportWaiting: 5 };
  const { title } = pageContext(path, nav);

  return (
    <div data-admin-shell="" data-no-glass="" className="relative flex h-dvh max-h-dvh w-full flex-col overflow-hidden bg-canvas text-fg antialiased md:flex-row">
      <AdminSidebar nav={nav} badges={badges} prefs={prefs} pathname={path} />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* the top bar is ADMIN-UX-8's: a plain stand-in here (title only) */}
        <div className="flex min-h-16 items-center border-b border-line bg-surface px-4 sm:px-6" data-fixture-topbar="">
          <p className="text-[18px] font-semibold text-fg">{title}</p>
        </div>
        <div id="admin-content" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6 xl:px-[30px] xl:py-6">
          <div className="mx-auto w-full max-w-[1500px]">
            <AdminSectionBar nav={nav} pathname={path} />
            <div className="rounded-[12px] border border-dashed border-line bg-surface p-8 text-body-sm text-fg-secondary" data-fixture-content="">
              Page content (unchanged by ADMIN-UX-16): fixture placeholder for {path}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
