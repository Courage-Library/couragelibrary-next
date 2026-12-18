"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { StudioField } from "@/components/admin/studio/studio-page";
import { field } from "@/components/admin/exam-onboarding/exams-ui";
import { createOrUpdateExamCycleAction } from "@/app/(site)/admin/exams/actions";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { ErrorLine, SaveRow, TabCard, Unreadable, hint } from "./parts";
import { useDraft } from "./use-draft";

export interface ExamCycle {
  id: string;
  cycleYear: number;
  notificationDate: string | null;
  applicationStartDate: string | null;
  applicationEndDate: string | null;
}

interface Props {
  examId: string;
  cycle: ExamCycle | null;
  /** the cycles could not be read: no form, so that a save cannot add a second cycle by mistake */
  unreadable: boolean;
  ai: ReactNode;
  onDirty: (dirty: boolean) => void;
  onSaved: (message: string) => void;
  onReload: () => void;
  checking: boolean;
}

/**
 * ADMIN-UX-17. There is no "cycle name" field: the database has no place for it, so anything typed there was lost
 * (the old wizard asked for it all the same).
 */
export function TabCycle({ examId, cycle, unreadable, ai, onDirty, onSaved, onReload, checking }: Props) {
  const router = useRouter();
  const draft = useDraft(
    {
      cycleYear: cycle ? String(cycle.cycleYear) : "",
      notificationDate: cycle?.notificationDate ?? "",
      applicationStartDate: cycle?.applicationStartDate ?? "",
      applicationEndDate: cycle?.applicationEndDate ?? "",
    },
    onDirty,
  );
  const { form, set, dirty } = draft;
  // a cycle just added: the next save must update it, even before the page has reloaded
  const [addedId, setAddedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const year = Number(form.cycleYear);
    if (!Number.isInteger(year) || year < 2020 || year > 2040) return setError("Enter a cycle year between 2020 and 2040, e.g. 2026.");
    if (form.applicationStartDate && form.applicationEndDate && form.applicationEndDate < form.applicationStartDate) return setError("Applications close before they open. Check the two dates.");
    const fd = new FormData();
    fd.append("examId", examId);
    const cycleId = cycle?.id ?? addedId;
    if (cycleId) fd.append("cycleId", cycleId);
    for (const [k, v] of Object.entries(form)) if (v) fd.append(k, v);
    setSaving(true);
    const res = await createOrUpdateExamCycleAction(null, fd).catch(() => null);
    setSaving(false);
    if (!res?.success) return setError(actionErrorMessage(res, "The cycle could not be saved. Please try again."));
    if (typeof res.data?.cycleId === "string") setAddedId(res.data.cycleId);
    draft.saved({ ...form });
    onSaved("Cycle and dates saved.");
    router.refresh();
  };

  if (unreadable) {
    return (
      <TabCard title="Cycle & dates" description="The current recruitment cycle and its key dates.">
        <Unreadable onReload={onReload} checking={checking}>Couldn&apos;t read the cycles</Unreadable>
      </TabCard>
    );
  }
  return (
    <TabCard title="Cycle & dates" description="The current recruitment cycle and its key dates." actions={ai}>
      <form onSubmit={save} noValidate data-tab-form="cycle">
        <fieldset disabled={saving} className="flex flex-col gap-4">
          <legend className="sr-only">Cycle and dates</legend>
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="grid gap-4 md:grid-cols-2">
            <StudioField label="Cycle year" htmlFor="cycle-year">
              <input id="cycle-year" type="number" inputMode="numeric" min={2020} max={2040} required value={form.cycleYear} onChange={(e) => set({ cycleYear: e.target.value })} placeholder="e.g. 2026" className={cn(field, "w-full")} />
              {!cycle && <p className={hint}>This exam has no cycle yet. Saving adds one.</p>}
            </StudioField>
            <StudioField label="Notification date" htmlFor="cycle-notification">
              <input id="cycle-notification" type="date" value={form.notificationDate} onChange={(e) => set({ notificationDate: e.target.value })} className={cn(field, "w-full")} />
            </StudioField>
            <StudioField label="Applications open" htmlFor="cycle-open">
              <input id="cycle-open" type="date" value={form.applicationStartDate} onChange={(e) => set({ applicationStartDate: e.target.value })} className={cn(field, "w-full")} />
            </StudioField>
            <StudioField label="Applications close" htmlFor="cycle-close">
              <input id="cycle-close" type="date" value={form.applicationEndDate} onChange={(e) => set({ applicationEndDate: e.target.value })} className={cn(field, "w-full")} />
            </StudioField>
          </div>
          <SaveRow dirty={dirty} saving={saving} note="Dates are optional — students see only the ones you fill in." />
        </fieldset>
      </form>
    </TabCard>
  );
}
