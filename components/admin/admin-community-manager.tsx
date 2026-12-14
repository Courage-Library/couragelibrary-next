"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { resolveCommunityFlagAction } from "@/app/(site)/admin/actions";
import { InboxLayout } from "@/components/admin/inbox/inbox-layout";
import { InlineConfirm } from "@/components/admin/inbox/inline-confirm";
import { PanelSection } from "@/components/admin/inbox/ui";
import { btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";
import { chipOf, FLAG_REASONS, type WaitingCounts } from "@/lib/admin/support-inbox";
import { istStamp } from "@/lib/admin/students-view";
import type { FlagInboxItem } from "@/lib/admin/support-inbox.server";

/**
 * D-1 / ADMIN-UX-13 (#150): community flags in the shared inbox layout (Waiting = PENDING · Kept = RESOLVED_DISMISSED ·
 * Hidden = RESOLVED_REMOVED). The panel shows the post in context (the discussion, the message it replied to, the flagged
 * post), the reason and how many flags the post has; Keep / Hide post… / Open thread. The decision is the SAME
 * resolveCommunityFlagAction (Keep = DISMISSED, Hide = RESOLVED: removes a message, locks a thread) — no rule change.
 */
const reasonLabel = (r: string) => FLAG_REASONS[r] ?? r;

export function AdminCommunityManager({ flags, waiting, loadError = false }: { flags: FlagInboxItem[]; waiting: WaitingCounts; loadError?: boolean }) {
  return (
    <InboxLayout
      kind="flags"
      waiting={waiting}
      items={flags}
      idOf={(f) => f.id}
      statusOf={(f) => f.status}
      searchOf={(f) => [f.threadTitle, f.post?.text, f.post?.author, reasonLabel(f.reason), f.details]}
      searchLabel="Search post, discussion or reason"
      notice={
        loadError ? (
          <p role="alert" className="rounded-control border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm font-medium text-danger-800">
            The flags could not be loaded. Please reload the page.
          </p>
        ) : null
      }
      renderRow={(f) => (
        <>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-cl-charcoal">{reasonLabel(f.reason)}</span>
            <span className="text-caption text-cl-slate">
              {f.flagCount > 1 ? `${f.flagCount} flags · ` : ""}
              {istStamp(f.createdAt)}
            </span>
          </span>
          <span className="text-body-sm text-cl-slate">
            {f.targetType === "THREAD" ? "Discussion" : "Reply"} in “{f.threadTitle}”
          </span>
          {f.post && <span className="line-clamp-2 text-body-sm text-cl-charcoal">{f.post.text}</span>}
        </>
      )}
      panelTitle={(f) => reasonLabel(f.reason)}
      panelSubtitle={(f) => `${f.targetType === "THREAD" ? "Discussion" : "Reply"} · ${chipOf("flags", f.status)?.label ?? f.status}`}
      renderPanel={(f) => <FlagPanel key={f.id} f={f} />}
    />
  );
}

function FlagPanel({ f }: { f: FlagInboxItem }) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const waiting = f.status === "PENDING";

  const handleResolve = async (flagId: string, status: "RESOLVED" | "DISMISSED"): Promise<string | null> => {
    setNotice(null);
    const r = await resolveCommunityFlagAction(flagId, status);
    setNotice({ ok: r.success === true, text: r.message ?? (r.success ? "Done." : "The decision could not be saved.") });
    if (r.success) router.refresh();
    return r.success ? null : (r.message ?? "The decision could not be saved.");
  };

  return (
    <div className="flex flex-col" data-flag-panel="">
      <PanelSection title="Post in context" data-flag-context="">
        <p className="text-body-sm text-cl-slate">
          Discussion: <span className="font-semibold text-cl-charcoal">{f.threadTitle}</span>
          {f.threadLocked ? " · locked" : ""}
        </p>
        {f.before && (
          <div className="flex flex-col gap-1 opacity-80">
            <span className="text-caption text-cl-slate">Replying to {f.before.author}</span>
            <p className="line-clamp-4 whitespace-pre-wrap rounded-control bg-cl-cloud p-3 text-body-sm text-cl-charcoal">{f.before.text}</p>
          </div>
        )}
        {f.post ? (
          <div className="flex flex-col gap-1">
            <span className="text-caption text-cl-slate">
              Flagged {f.targetType === "THREAD" ? "discussion" : "reply"} · {f.post.author}
              {f.post.createdAt ? ` · ${istStamp(f.post.createdAt)}` : ""}
              {f.post.removed ? " · removed" : ""}
            </span>
            <p className="whitespace-pre-wrap rounded-control border border-danger-200 bg-danger-50 p-3 text-body-sm text-cl-charcoal">{f.post.text}</p>
          </div>
        ) : (
          <p className="text-body-sm text-cl-slate">The post is no longer there.</p>
        )}
      </PanelSection>

      <PanelSection title="Flag" data-flag-reason="">
        <dl className="flex flex-col gap-2 text-body-sm">
          <div>
            <dt className="text-cl-slate">Reason</dt>
            <dd className="font-medium text-cl-charcoal">{reasonLabel(f.reason)}</dd>
          </div>
          {f.details && (
            <div>
              <dt className="text-cl-slate">What the student wrote</dt>
              <dd className="whitespace-pre-wrap text-cl-charcoal">{f.details}</dd>
            </div>
          )}
          <div>
            <dt className="text-cl-slate">Flags on this post</dt>
            <dd className="text-cl-charcoal" data-flag-count="">
              {f.flagCount}
            </dd>
          </div>
        </dl>
      </PanelSection>

      <PanelSection title="Decision" data-flag-actions="">
        {waiting ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnSecondary} onClick={() => void handleResolve(f.id, "DISMISSED")} data-flag-keep="">
                Keep
              </button>
              {f.threadId && (
                <Link href={`/community/${encodeURIComponent(f.threadId)}`} className={btnSecondary} target="_blank" rel="noopener" data-flag-open-thread="">
                  Open thread
                </Link>
              )}
            </div>
            <InlineConfirm trigger="Hide post…" title={f.targetType === "THREAD" ? "Hide this discussion?" : "Hide this reply?"} confirmLabel="Hide post" tone="danger" onConfirm={() => handleResolve(f.id, "RESOLVED")} data-flag-hide="">
              {f.targetType === "THREAD" ? "The discussion is locked: students can still read it but cannot reply." : "The reply is removed from the discussion."} Other flags on it stay as they are.
            </InlineConfirm>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-body-sm text-cl-slate">{f.status === "RESOLVED_REMOVED" ? "This post was hidden." : "This post was kept."}</p>
            {f.threadId && (
              <Link href={`/community/${encodeURIComponent(f.threadId)}`} className={btnSecondary} target="_blank" rel="noopener" data-flag-open-thread="">
                Open thread
              </Link>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className={`text-body-sm ${notice.ok ? "text-cl-slate" : "text-danger-800"}`}>
            {notice.text}
          </p>
        )}
      </PanelSection>
    </div>
  );
}
