"use client";

/**
 * F11 admin: support queue — set status and reply (audited server action); the student's text is read-only.
 * ADMIN-UX-13 (item 150): drawn in THE shared inbox layout (Open = OPEN + IN_PROGRESS · Answered = RESOLVED · Closed = CLOSED,
 * a display mapping only). The panel: subject, student (name; e-mail + "Open in Students" only when the server sent them
 * — admins), the conversation (the student's message + the one staff reply the ticket stores), reply + status after
 * sending. ONLY the existing updateTicketAction; one reply per ticket, so sending replaces the previous reply.
 */
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { InboxLayout } from "@/components/admin/inbox/inbox-layout";
import { btnPrimary, btnSecondary, field } from "@/components/admin/exam-onboarding/exams-ui";
import { PanelSection } from "@/components/admin/inbox/ui";
import { updateTicketAction } from "@/app/(site)/help/tickets/actions";
import { TICKET_CATEGORIES } from "@/lib/support/tickets";
import { chipOf, TICKET_SEND_STATUSES, type WaitingCounts } from "@/lib/admin/support-inbox";
import { istStamp } from "@/lib/admin/students-view";

export interface QueueTicket {
  id: string;
  ref: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  staffReply: string | null;
  createdAt: string;
  updatedAt: string | null;
  /** id + email are null unless the viewer is an admin (decided on the server) */
  student: { id: string | null; name: string; email: string | null } | null;
}

const categoryLabel = (v: string) => TICKET_CATEGORIES.find((c) => c.value === v)?.label ?? v;

export function SupportQueue({ tickets, waiting, initialChip, filter = null }: { tickets: QueueTicket[]; waiting: WaitingCounts; initialChip?: string; filter?: string | null }) {
  return (
    <InboxLayout
      kind="tickets"
      waiting={waiting}
      items={tickets}
      idOf={(t) => t.id}
      statusOf={(t) => t.status}
      searchOf={(t) => [t.subject, t.ref, t.message, t.student?.name, t.student?.email]}
      searchLabel="Search subject, ref or student"
      initialChip={initialChip}
      notice={
        filter ? (
          <p className="text-body-sm text-cl-slate">
            Showing: {filter} ·{" "}
            <Link href="/admin/support" className="focus-ring font-semibold text-cl-blue-text underline">
              Show all tickets
            </Link>
          </p>
        ) : null
      }
      renderRow={(t) => (
        <>
          <span className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold text-cl-charcoal">{t.subject}</span>
            <span className="text-caption text-cl-slate">{istStamp(t.createdAt)}</span>
          </span>
          <span className="text-body-sm text-cl-slate">
            {t.ref} · {categoryLabel(t.category)} · {t.student?.name ?? "A student"}
            {t.status === "IN_PROGRESS" ? " · being looked at" : ""}
            {t.staffReply ? " · replied" : ""}
          </span>
        </>
      )}
      panelTitle={(t) => t.subject}
      panelSubtitle={(t) => `${t.ref} · ${categoryLabel(t.category)} · ${chipOf("tickets", t.status)?.label ?? t.status}`}
      renderPanel={(t) => <TicketPanel key={t.id} t={t} />}
    />
  );
}

function TicketPanel({ t }: { t: QueueTicket }) {
  const router = useRouter();
  const [reply, setReply] = useState("");
  const [after, setAfter] = useState<string>("RESOLVED");
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (status: string, text: string, done: string) => {
    setPending(true);
    setNote(null);
    const r = await updateTicketAction({ id: t.id, status, reply: text }).catch(() => ({ ok: false }));
    setPending(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: "Could not save. Nothing was changed." });
    if (r.ok) {
      setReply("");
      router.refresh();
    }
  };

  return (
    <div className="flex flex-col" data-ticket-panel="">
      <PanelSection title="Student" data-ticket-student="">
        <p className="text-body-sm text-cl-charcoal">
          {t.student?.name ?? "A student"}
          {t.student?.email ? <span className="text-cl-slate"> · {t.student.email}</span> : null}
        </p>
        {t.student?.id && (
          <Link href={`/admin/students?student=${encodeURIComponent(t.student.id)}`} className="focus-ring self-start text-body-sm font-semibold text-cl-blue-text underline" data-ticket-student-link="">
            Open in Students
          </Link>
        )}
      </PanelSection>

      <PanelSection title="Conversation" data-ticket-conversation="">
        <div className="flex flex-col gap-1">
          <span className="text-caption text-cl-slate">Student · {istStamp(t.createdAt)}</span>
          <p className="whitespace-pre-line rounded-control bg-cl-cloud p-3 text-body-sm text-cl-charcoal">{t.message}</p>
        </div>
        {t.staffReply && (
          <div className="flex flex-col gap-1 sm:ml-8">
            <span className="text-caption text-cl-slate">Our reply{t.updatedAt ? ` · ${istStamp(t.updatedAt)}` : ""}</span>
            <p className="whitespace-pre-line rounded-control border border-cl-blue-line bg-cl-blue-tint p-3 text-body-sm text-cl-charcoal">{t.staffReply}</p>
          </div>
        )}
      </PanelSection>

      <PanelSection title="Reply" data-ticket-reply="">
        <div className="flex flex-col gap-1">
          <label htmlFor={`re-${t.id}`} className="text-body-sm font-medium text-cl-charcoal">
            Reply to the student
          </label>
          <textarea id={`re-${t.id}`} rows={5} maxLength={3000} className={`${field} h-auto py-2`} value={reply} onChange={(e) => setReply(e.target.value)} aria-describedby={`re-h-${t.id}`} />
          <span id={`re-h-${t.id}`} className="text-caption text-cl-slate" data-replace-note="">
            {t.staffReply ? "Sending replaces your previous reply." : "The student sees this under My support tickets and by e-mail."}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`st-${t.id}`} className="text-body-sm font-medium text-cl-charcoal">
            Status after sending
          </label>
          <select id={`st-${t.id}`} className={field} value={after} onChange={(e) => setAfter(e.target.value)}>
            {TICKET_SEND_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={pending || !reply.trim()} onClick={() => save(after, reply.trim(), "Reply sent.")} data-ticket-send="">
            {pending ? "Sending…" : "Send reply"}
          </button>
          {t.status !== "CLOSED" ? (
            <button type="button" className={btnSecondary} disabled={pending} onClick={() => save("CLOSED", t.staffReply ?? "", "Ticket closed.")}>
              Close without reply
            </button>
          ) : (
            <button type="button" className={btnSecondary} disabled={pending} onClick={() => save("IN_PROGRESS", t.staffReply ?? "", "Ticket reopened.")}>
              Reopen
            </button>
          )}
        </div>
        <p role="status" className={`text-body-sm ${note?.ok === false ? "text-danger-800" : "text-cl-slate"}`}>
          {note?.text}
        </p>
      </PanelSection>
    </div>
  );
}
