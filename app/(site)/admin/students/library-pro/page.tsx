import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { loadStudentRows } from "@/lib/admin/students-directory";
import { isProEntitlement } from "@/lib/admin/students-core";
import type { LibraryGrantView, MemberMatch } from "@/lib/admin/students-view";
import { LibraryProPanel } from "./library-pro-panel";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * F9-B: Pro for library members, granted by an admin (no payment). Admin only; every grant / revoke is audited.
 * ADMIN-UX-13 (item 149 B): the grants list shows the member and who granted it (names from the same account scan as
 * Students — one read, no per-grant lookups); ?member=<id> (from a Students panel) pre-fills the "Give Library Pro" panel.
 */
export default async function AdminProLibraryPage({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  await requireAdminPage({ path: "/admin/students/library-pro" });
  const sp = await searchParams;
  const now = Date.now();
  const [{ data }, accounts] = await Promise.all([
    createAdminServerSupabaseClient()
      .from("user_entitlements")
      .select("id, user_id, entitlement_type, starts_at, expires_at, is_active, revoked_at, granted_by")
      .eq("source", "LIBRARY")
      .order("created_at", { ascending: false })
      .limit(200),
    loadStudentRows(now),
  ]);
  const byId = new Map((accounts?.rows ?? []).map((r) => [r.id, r]));
  const grants: LibraryGrantView[] = (data ?? []).map((g) => {
    const m = byId.get(g.user_id);
    const by = g.granted_by ? byId.get(g.granted_by) : undefined;
    return {
      id: g.id,
      memberId: g.user_id,
      memberName: m?.name ?? "Unknown member",
      memberEmail: m?.email ?? "",
      memberInitials: m?.initials ?? "?",
      startsAt: g.starts_at,
      expiresAt: g.expires_at,
      grantedBy: by?.name ?? (g.granted_by ? "An admin" : "—"),
      // the ONE app-side Pro rule (= fn_has_pro; ADMIN-UX-13 U-11)
      active: isProEntitlement(g, now),
    };
  });
  const pre = typeof sp.member === "string" && UUID.test(sp.member) ? byId.get(sp.member) : undefined;
  const initialMember: MemberMatch | null = pre ? { id: pre.id, name: pre.name, email: pre.email, initials: pre.initials, plan: pre.plan, isTest: pre.isTest } : null;
  return (
    <div className="flex max-w-6xl flex-col gap-5 pb-12" data-library-pro-page="">
      <header>
        <h1 className="text-h1 font-semibold text-cl-charcoal">Library Pro</h1>
        <p className="mt-1 text-body-sm text-cl-slate">Give Pro to a library member for a fixed time. No payment is taken. Ending a grant early keeps it in the list.</p>
      </header>
      {!accounts && (
        <p role="status" className="rounded-control border border-cl-line bg-cl-white px-4 py-3 text-body-sm text-cl-charcoal">
          Member names could not be loaded right now; the grants are still listed.
        </p>
      )}
      <LibraryProPanel grants={grants} nowMs={now} initialMember={initialMember} />
    </div>
  );
}
