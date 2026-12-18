"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { StudioEmpty, StudioField } from "@/components/admin/studio/studio-page";
import { btnIcon, btnPrimary, btnSecondary, field } from "@/components/admin/exam-onboarding/exams-ui";
import { deleteExamPostAction, saveExamPostAction } from "@/app/(site)/admin/exams/actions";
import { actionErrorMessage } from "@/lib/actions/action-result";
import type { ExamPostItem } from "@/services/exam-onboarding/exam-onboarding.service";
import { ErrorLine, TabCard, Unreadable, hint } from "./parts";

const GROUPS = ["Group A", "Group B", "Group C"];
const EMPTY = { postName: "", postCode: "", payLevel: "", department: "", classificationGroup: "Group B" };
const formOf = (p: ExamPostItem) => ({
  postName: p.postName,
  postCode: p.postCode ?? "",
  payLevel: p.payLevel ? String(p.payLevel) : "",
  department: p.department ?? "",
  classificationGroup: p.classificationGroup ?? "Group B",
});

/** posts null = they could not be read */
export function TabPosts({ examId, posts, ai, onSaved, onReload, checking }: { examId: string; posts: ExamPostItem[] | null; ai: ReactNode; onSaved: (message: string) => void; onReload: () => void; checking: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ExamPostItem | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const changed = JSON.stringify(form) !== JSON.stringify(editing ? formOf(editing) : EMPTY);

  const show = (post: ExamPostItem | null) => {
    setEditing(post);
    setForm(post ? formOf(post) : EMPTY);
    setError(null);
    setOpen(true);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.postName.trim()) return setError("The post name is required.");
    const level = form.payLevel ? Number(form.payLevel) : null;
    if (level !== null && (!Number.isInteger(level) || level < 1 || level > 18)) return setError("The pay level is a number from 1 to 18.");
    const fd = new FormData();
    fd.append("examId", examId);
    if (editing?.id) fd.append("postId", editing.id);
    for (const [k, v] of Object.entries(form)) if (v.trim()) fd.append(k, v.trim());
    // not shown here, kept as they are
    if (editing?.ministry) fd.append("ministry", editing.ministry);
    fd.append("isGazetted", editing?.isGazetted ? "true" : "false");
    setBusy(true);
    const res = await saveExamPostAction(null, fd).catch(() => null);
    setBusy(false);
    if (!res?.success) return setError(actionErrorMessage(res, "The post could not be saved. Please try again."));
    setOpen(false);
    onSaved(editing ? "Post saved." : "Post added.");
    router.refresh();
  };
  const onDeletePost = async (postId: string) => {
    setListError(null);
    setBusy(true);
    const res = await deleteExamPostAction(postId, examId).catch(() => null);
    setBusy(false);
    if (!res?.success) return setListError(actionErrorMessage(res, "The post could not be deleted. Please try again."));
    onSaved("Post deleted.");
    router.refresh();
  };

  return (
    <TabCard
      title="Posts"
      description="The jobs this exam recruits for, with pay level if known."
      actions={ai}
      primary={
        <button type="button" className={btnPrimary} onClick={() => show(null)} data-add-post="">
          <Plus aria-hidden="true" className="size-4" /> Add post
        </button>
      }
    >
      {listError && <ErrorLine>{listError}</ErrorLine>}
      {!posts ? (
        <Unreadable onReload={onReload} checking={checking}>Couldn&apos;t read the posts</Unreadable>
      ) : posts.length === 0 ? (
        <StudioEmpty title="No posts yet" body="Add posts such as LDC/JSA, PA/SA and DEO. Optional, but students look for them." />
      ) : (
        <ul className="flex flex-col gap-2">
          {posts.map((p) => (
            <li key={p.id ?? p.postName} className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-cl-line px-4 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-body-sm font-semibold text-cl-charcoal">
                  {p.postName}
                  {p.postCode && <span className="font-normal text-cl-slate"> · {p.postCode}</span>}
                </p>
                <p className="text-body-sm text-cl-slate">
                  {[p.department || p.ministry, p.classificationGroup, p.isGazetted ? "Gazetted" : null, p.payLevel ? `Pay level ${p.payLevel}` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" className={cn(btnIcon, "adm-btn-sm")} onClick={() => show(p)} disabled={busy} aria-label={`Edit post ${p.postName}`}>
                  <Pencil aria-hidden="true" className="size-4" />
                </button>
                {p.id && (
                  <button
                    type="button"
                    className="adm-btn-danger adm-btn-icon adm-btn-sm focus-ring inline-flex items-center justify-center rounded-control text-danger-700"
                    disabled={busy}
                    onClick={() => {
                      // ADMIN-BUTTONS-1: every admin delete asks first (UI only; the server action is unchanged)
                      if (window.confirm(`Delete the post "${p.postName}"?`)) void onDeletePost(p.id!);
                    }}
                    aria-label={`Delete post ${p.postName}`}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={editing ? "Edit post" : "Add post"}
        footer={
          <>
            <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="exam-post-form" className={btnPrimary} disabled={!changed || busy} data-post-save="">
              {busy ? "Saving…" : "Save post"}
            </button>
          </>
        }
      >
        <form id="exam-post-form" onSubmit={save} noValidate className="flex flex-col gap-4">
          {error && <ErrorLine>{error}</ErrorLine>}
          <StudioField label="Post name" htmlFor="post-name">
            <input id="post-name" type="text" required value={form.postName} onChange={(e) => set({ postName: e.target.value })} placeholder="e.g. Lower Division Clerk" className={cn(field, "w-full")} />
          </StudioField>
          <div className="grid gap-4 sm:grid-cols-2">
            <StudioField label="Post code (optional)" htmlFor="post-code">
              <input id="post-code" type="text" value={form.postCode} onChange={(e) => set({ postCode: e.target.value })} placeholder="e.g. B01" className={cn(field, "w-full")} />
            </StudioField>
            <StudioField label="Pay level" htmlFor="post-pay">
              <input id="post-pay" type="number" inputMode="numeric" min={1} max={18} value={form.payLevel} onChange={(e) => set({ payLevel: e.target.value })} aria-describedby="post-pay-hint" className={cn(field, "w-full")} />
              {/* the server stores 7 for an empty pay level; say so instead of hiding it */}
              <p id="post-pay-hint" className={hint}>
                Left empty, it is saved as level 7.
              </p>
            </StudioField>
            <StudioField label="Group" htmlFor="post-group">
              <select id="post-group" value={form.classificationGroup} onChange={(e) => set({ classificationGroup: e.target.value })} className={cn(field, "w-full")}>
                {[...new Set([...GROUPS, form.classificationGroup])].map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </StudioField>
            <StudioField label="Department (optional)" htmlFor="post-department">
              <input id="post-department" type="text" value={form.department} onChange={(e) => set({ department: e.target.value })} className={cn(field, "w-full")} />
            </StudioField>
          </div>
        </form>
      </Dialog>
    </TabCard>
  );
}
