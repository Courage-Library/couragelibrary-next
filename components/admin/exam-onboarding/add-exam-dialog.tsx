"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookOpen, CheckCircle2, Plus, RefreshCw, X } from "lucide-react";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { createExamDraftAction } from "@/app/(site)/admin/exams/actions";
import type { ConductingOrgItem } from "@/services/exam-onboarding/exam-onboarding.service";
import { cn } from "@/components/ui/cn";
import { btnPrimary, btnSecondary, field } from "./exams-ui";

/**
 * ADMIN-UX-3: "+ Add exam" — the same form and the same server action as before (createExamDraftAction, staff + admin,
 * which re-checks the conducting body's logo and the category on the server). Only the look changed (Design System v2)
 * and the "Conducting bodies" link now opens its own tab.
 */
export function AddExamButton({ conductingOrgs, categoryOptions }: { conductingOrgs: ConductingOrgItem[]; categoryOptions: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [isSlugCustomized, setIsSlugCustomized] = useState(false);
  // EXAM-LOGO-1: only an active body WITH its logo can conduct a new exam (the server enforces the same rule)
  const usableOrgs = conductingOrgs.filter((o) => o.isActive && o.logoPath);
  const [orgId, setOrgId] = useState(usableOrgs[0]?.id || "");
  const [categoryId, setCategoryId] = useState("");
  const [description, setDescription] = useState("");
  const [cycleYear, setCycleYear] = useState<number>(new Date().getFullYear());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{ examId: string; slug: string; title: string; cycleId?: string; orgName?: string } | null>(null);

  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!isSlugCustomized) setSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
  };
  const reset = () => {
    setTitle("");
    setSlug("");
    setIsSlugCustomized(false);
    setOrgId(usableOrgs[0]?.id || "");
    setCategoryId("");
    setDescription("");
    setCycleYear(new Date().getFullYear());
    setFormError(null);
    setCreatedResult(null);
  };
  const close = () => {
    setOpen(false);
    reset();
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) {
      setFormError("The exam name is required.");
      return;
    }
    if (!orgId) {
      setFormError("Choose the conducting body. A body needs its official logo first (Conducting bodies tab).");
      return;
    }
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("title", title.trim());
      formData.append("slug", slug.trim());
      formData.append("orgId", orgId);
      formData.append("categoryId", categoryId);
      formData.append("description", description.trim());
      if (cycleYear) formData.append("cycleYear", cycleYear.toString());
      const res = await createExamDraftAction(null, formData);
      if (res.error) {
        setFormError(actionErrorMessage(res));
      } else if (res.success && res.data) {
        setCreatedResult({
          examId: res.data.examId,
          slug: res.data.slug,
          title: res.data.title,
          cycleId: res.data.cycleId,
          orgName: conductingOrgs.find((o) => o.id === orgId)?.name || "Conducting body",
        });
        router.refresh();
      }
    } catch (err: any) {
      setFormError(err.message || "The exam could not be added.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const label = "block text-caption font-semibold text-cl-charcoal";
  return (
    <>
      <button
        type="button"
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className={cn(btnPrimary, "w-full sm:w-auto")}
        data-add-exam=""
      >
        <Plus aria-hidden="true" className="size-4" /> Add exam
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-cl-charcoal/50 p-4" data-add-exam-dialog="">
          <div role="dialog" aria-modal="true" aria-labelledby="add-exam-title" className="max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-card border border-cl-line bg-cl-white shadow-e2">
            <div className="flex items-center justify-between gap-3 border-b border-cl-line p-5">
              <div>
                <h2 id="add-exam-title" className="text-body font-semibold text-cl-charcoal">
                  Add exam
                </h2>
                <p className="text-caption text-cl-slate">It starts as a draft; students see it only after it is published.</p>
              </div>
              <button type="button" onClick={close} aria-label="Close" className="focus-ring inline-flex size-12 shrink-0 items-center justify-center rounded-control text-cl-slate hover:bg-cl-cloud">
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>

            {!createdResult ? (
              <form onSubmit={handleCreateExam} className="space-y-4 p-5">
                {formError && (
                  <div role="alert" className="flex items-center gap-2 rounded-control border border-danger-200 bg-danger-50 p-3 text-body-sm text-danger-800">
                    <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}
                <div className="space-y-1.5">
                  <label htmlFor="new-exam-title" className={label}>
                    Exam name (required)
                  </label>
                  <input id="new-exam-title" type="text" value={title} onChange={(e) => handleTitleChange(e.target.value)} placeholder="e.g. IBPS Probationary Officer (PO)" autoFocus required className={cn(field, "w-full")} />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="new-exam-slug" className={label}>
                      Address (required)
                    </label>
                    <span className="truncate font-mono text-caption text-cl-slate">/exams/{slug || "address"}</span>
                  </div>
                  <input
                    id="new-exam-slug"
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setIsSlugCustomized(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, ""));
                    }}
                    placeholder="e.g. ibps-po"
                    required
                    className={cn(field, "w-full font-mono")}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="exam-org" className={label}>
                      Conducting body (required)
                    </label>
                    <Link href="/admin/exams/bodies" className="focus-ring inline-flex min-h-12 items-center rounded-badge text-caption font-semibold text-cl-blue-text hover:underline">
                      Conducting bodies
                    </Link>
                  </div>
                  <select id="exam-org" value={orgId} onChange={(e) => setOrgId(e.target.value)} aria-describedby="org-logo-hint" className={cn(field, "w-full")}>
                    {conductingOrgs
                      .filter((o) => o.isActive)
                      .map((o) => (
                        <option key={o.id} value={o.id} disabled={!o.logoPath}>
                          {o.name}
                          {o.logoPath ? "" : " — upload its logo first"}
                        </option>
                      ))}
                  </select>
                  <p id="org-logo-hint" className="text-caption text-cl-slate">
                    Every exam shows its conducting body&apos;s official logo. A new body is added, with its logo, in the Conducting bodies tab.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="quick-exam-category" className={label}>
                      Exam category (required)
                    </label>
                    <select id="quick-exam-category" required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={cn(field, "w-full")}>
                      <option value="">Choose a category…</option>
                      {categoryOptions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-exam-cycle" className={label}>
                      First cycle year
                    </label>
                    <input id="new-exam-cycle" type="number" value={cycleYear} onChange={(e) => setCycleYear(parseInt(e.target.value, 10) || new Date().getFullYear())} className={cn(field, "w-full")} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="new-exam-description" className={label}>
                    Short description (optional)
                  </label>
                  <textarea
                    id="new-exam-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={2}
                    placeholder="What the exam is for…"
                    className="focus-ring w-full resize-none rounded-control border border-cl-line bg-cl-white px-3 py-2 text-body-sm text-cl-charcoal"
                  />
                </div>
                <div className="flex flex-col-reverse gap-2 border-t border-cl-line pt-4 sm:flex-row sm:justify-end">
                  <button type="button" onClick={close} className={btnSecondary}>
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting || !title.trim()} className={btnPrimary}>
                    {isSubmitting ? (
                      <>
                        <RefreshCw aria-hidden="true" className="size-4 animate-spin" /> Adding…
                      </>
                    ) : (
                      "Add exam"
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-5 p-6 text-center" role="status">
                <CheckCircle2 aria-hidden="true" className="mx-auto size-10 text-success-700" />
                <div className="space-y-1">
                  <h3 className="text-body font-semibold text-cl-charcoal">Exam added</h3>
                  <p className="text-body-sm text-cl-slate">
                    <strong>{createdResult.title}</strong> is a draft at <span className="font-mono">/exams/{createdResult.slug}</span> ({createdResult.orgName}).
                  </p>
                </div>
                <div className="flex flex-col justify-center gap-2 sm:flex-row">
                  <Link href={`/admin/exams/knowledge?examId=${createdResult.examId}${createdResult.cycleId ? `&cycleId=${createdResult.cycleId}` : ""}`} className={btnPrimary}>
                    <BookOpen aria-hidden="true" className="size-4" /> Open guides &amp; sources
                  </Link>
                  <button type="button" onClick={close} className={btnSecondary}>
                    Back to exams
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
