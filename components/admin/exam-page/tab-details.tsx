"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { StudioField } from "@/components/admin/studio/studio-page";
import { field } from "@/components/admin/exam-onboarding/exams-ui";
import { updateExamIdentityAction } from "@/app/(site)/admin/exams/actions";
import { actionErrorMessage } from "@/lib/actions/action-result";
import type { ConductingOrgItem } from "@/services/exam-onboarding/exam-onboarding.service";
import { ErrorLine, SaveRow, TabCard, hint } from "./parts";
import { useDraft } from "./use-draft";

export interface ExamDetails {
  title: string;
  slug: string;
  orgId: string;
  categoryId: string;
  description: string;
}

interface Props {
  examId: string;
  isActive: boolean;
  details: ExamDetails;
  orgs: ConductingOrgItem[];
  categories: { id: string; name: string }[];
  ai: ReactNode;
  onDirty: (dirty: boolean) => void;
  onSaved: (message: string) => void;
}

export function TabDetails({ examId, isActive, details, orgs, categories, ai, onDirty, onSaved }: Props) {
  const router = useRouter();
  const draft = useDraft({ ...details }, onDirty);
  const { form, set, dirty } = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const values = { title: form.title.trim(), slug: form.slug.trim(), orgId: form.orgId, categoryId: form.categoryId, description: form.description.trim() };
    if (!values.title) return setError("The exam name is required.");
    if (!values.slug) return setError("The page address is required.");
    if (!values.orgId) return setError("Choose the conducting body.");
    if (!values.categoryId) return setError("Choose the category.");
    const fd = new FormData();
    fd.append("examId", examId);
    for (const [k, v] of Object.entries(values)) fd.append(k, v);
    setSaving(true);
    const res = await updateExamIdentityAction(null, fd).catch(() => null);
    setSaving(false);
    if (!res?.success) return setError(actionErrorMessage(res, "The details could not be saved. Please try again."));
    draft.saved(values);
    onSaved("Details saved.");
    router.refresh();
  };

  return (
    <TabCard title="Details" description="Name, address and who conducts the exam." actions={ai}>
      <form onSubmit={save} noValidate data-tab-form="details">
        <fieldset disabled={saving} className="flex flex-col gap-4">
          <legend className="sr-only">Exam details</legend>
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="grid gap-4 md:grid-cols-2">
            <StudioField label="Exam name" htmlFor="exam-name">
              <input id="exam-name" type="text" required value={form.title} onChange={(e) => set({ title: e.target.value })} className={cn(field, "w-full")} />
            </StudioField>
            <StudioField label="Page address" htmlFor="exam-address">
              <input
                id="exam-address"
                type="text"
                required
                value={form.slug}
                onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "") })}
                aria-describedby="exam-address-hint"
                className={cn(field, "w-full")}
              />
              <p id="exam-address-hint" className={hint}>
                couragelibrary.in/exams/{form.slug || "…"}
                {isActive && form.slug !== details.slug ? " — this exam is live, so links to the old address will stop working." : ""}
              </p>
            </StudioField>
            <StudioField label="Conducting body" htmlFor="exam-body">
              <select id="exam-body" value={form.orgId} onChange={(e) => set({ orgId: e.target.value })} aria-describedby="exam-body-hint" className={cn(field, "w-full")}>
                {!form.orgId && <option value="">Choose a body…</option>}
                {/* EXAM-LOGO-1: only an active body WITH its logo can be chosen (the same rule as Add exam) */}
                {orgs
                  .filter((o) => o.isActive || o.id === details.orgId)
                  .map((o) => (
                    <option key={o.id} value={o.id} disabled={!(o.isActive && o.logoPath) && o.id !== details.orgId}>
                      {o.name}
                      {!o.isActive ? " — not active" : o.logoPath ? "" : " — upload its logo first"}
                    </option>
                  ))}
              </select>
              <p id="exam-body-hint" className={hint}>
                New bodies are added in{" "}
                <Link href="/admin/exams/bodies" className="focus-ring rounded-badge text-cl-blue-text underline underline-offset-2">
                  Conducting bodies
                </Link>
                .
              </p>
            </StudioField>
            <StudioField label="Category" htmlFor="exam-category">
              <select id="exam-category" required value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} aria-describedby="exam-category-hint" className={cn(field, "w-full")}>
                <option value="">Choose a category…</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <p id="exam-category-hint" className={hint}>
                The home page lists exams by category.
              </p>
            </StudioField>
            <StudioField label="Description" htmlFor="exam-description" className="md:col-span-2">
              <textarea
                id="exam-description"
                rows={4}
                value={form.description}
                onChange={(e) => set({ description: e.target.value })}
                className="focus-ring w-full rounded-control border border-cl-line bg-cl-white px-3 py-2 text-body-sm font-medium text-cl-charcoal"
              />
            </StudioField>
          </div>
          <SaveRow dirty={dirty} saving={saving} />
        </fieldset>
      </form>
    </TabCard>
  );
}
