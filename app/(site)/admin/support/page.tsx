import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { isSupportTicketsEnabled, TICKET_CATEGORIES, TICKET_STATUSES } from "@/lib/support/tickets";
import { loadWaitingCounts } from "@/lib/admin/support-inbox.server";
import { loadStudentRows } from "@/lib/admin/students-directory";
import { SupportQueue, type QueueTicket } from "@/components/admin/support-queue";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

export const dynamic = "force-dynamic";

/**
 * F11 (#79): staff support queue — status + reply only (the student's message is never edited).
 * ADMIN-UX-13 (item 150): the shared inbox layout (Open · Answered · Closed). The student's NAME comes from the profiles
 * (staff + admin); the e-mail and the link to the Students panel are added ONLY for an admin, decided here on the server.
 */
export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<{ status?: string; category?: string }> }) {
  const ctx = await requireAdminPage({ permission: "tickets.view", path: "/admin/support" });
  const sp = await searchParams;
  if (!isSupportTicketsEnabled()) {
    return (
      <div className="flex flex-col gap-2">
        <StudioPageHeader title="Reports & support" description="Support tickets are switched off (SUPPORT_TICKETS_ENABLED). Students email us meanwhile." />
      </div>
    );
  }
  // RBAC-FIX R-A: report counts need question_reports.manage; a student's id and e-mail need students.view_basic
  const canReports = ctx.can("question_reports.manage");
  const isAdmin = ctx.can("students.view_basic");
  // ADMIN-UX-1 phase B: Today deep links (?status=OPEN, ?category=GRIEVANCE) — the same columns, known values only
  const status = Object.keys(TICKET_STATUSES).includes(String(sp.status)) ? String(sp.status) : null;
  const category = TICKET_CATEGORIES.some((c) => c.value === sp.category) ? String(sp.category) : null;
  const sb = createAdminServerSupabaseClient();
  let query = sb.from("support_tickets").select("id, ref, category, subject, message, status, staff_reply, created_at, updated_at, user_id").order("created_at", { ascending: false }).limit(200);
  if (category) query = query.eq("category", category);
  const [{ data }, waiting] = await Promise.all([query, loadWaitingCounts(canReports)]);
  const rows = data ?? [];

  // names for everyone who may open the queue; e-mails only for an admin (one read each, never per ticket)
  const ids = [...new Set(rows.map((t) => t.user_id).filter((x): x is string => Boolean(x)))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: profiles } = await sb.from("user_profiles").select("id, full_name").in("id", ids.slice(0, 200));
    for (const p of profiles ?? []) if (p.full_name) names.set(p.id, p.full_name);
  }
  const emails = new Map<string, string>();
  if (isAdmin && ids.length) {
    const accounts = await loadStudentRows();
    for (const r of accounts?.rows ?? []) if (ids.includes(r.id)) emails.set(r.id, r.email);
  }
  const tickets: QueueTicket[] = rows.map((t) => ({
    id: t.id,
    ref: t.ref,
    category: t.category,
    subject: t.subject,
    message: t.message,
    status: t.status,
    staffReply: t.staff_reply,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    student: t.user_id ? { id: isAdmin ? t.user_id : null, name: names.get(t.user_id) ?? "A student", email: isAdmin ? (emails.get(t.user_id) ?? null) : null } : null,
  }));
  const initialChip = status === "RESOLVED" ? "answered" : status === "CLOSED" ? "closed" : "open";
  return <SupportQueue tickets={tickets} waiting={waiting} initialChip={initialChip} filter={category ? (TICKET_CATEGORIES.find((c) => c.value === category)?.label ?? null) : null} />;
}
