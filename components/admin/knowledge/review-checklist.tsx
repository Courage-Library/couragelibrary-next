"use client";

import { useId, useState } from "react";
import { CheckSquare, Square } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { btnPrimary, btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";
import { CHECKLIST_ITEMS, canBulkCheck } from "@/lib/admin/knowledge-view";

/**
 * ADMIN-UX-6: the 10-point review checklist (plain words). Each point is a real checkbox. "Mark all 10 as checked…" only
 * opens a confirm; its "Mark all checked" button turns on only after "I have checked all 10 points myself" is ticked. The
 * parent sends the checked ids (and whether the bulk confirm was used) with Approve; the approve action refuses anything
 * but all 10 and records reviewer + time server-side (admin_audit_logs EXAM_KNOWLEDGE_APPROVE).
 */
export function ReviewChecklist({
  checked,
  onChange,
  readOnly,
}: {
  checked: Set<string>;
  onChange: (next: Set<string>, bulkConfirmed: boolean) => void;
  readOnly: boolean;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(false);
  const toggle = (id: string) => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next, false);
  };
  const all = checked.size === CHECKLIST_ITEMS.length;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-knowledge-checklist={`${checked.size}/${CHECKLIST_ITEMS.length}`}>
      <fieldset className="min-w-0" disabled={readOnly}>
        <legend className="sr-only">Review checklist</legend>
        <ul className="grid min-w-0 gap-2 md:grid-cols-2">
          {CHECKLIST_ITEMS.map((item) => {
            const on = checked.has(item.id);
            return (
              <li key={item.id}>
                <label
                  className={cn(
                    "flex min-h-12 cursor-pointer select-none items-start gap-2.5 rounded-badge border p-2.5 text-body-sm transition-colors duration-120",
                    on ? "border-success-200 bg-success-50 text-cl-charcoal" : "border-cl-line bg-cl-white text-cl-charcoal hover:bg-cl-cloud",
                    readOnly && "cursor-default",
                  )}
                  data-check-item={item.id}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(item.id)} />
                  {on ? <CheckSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success-800" /> : <Square aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cl-slate" />}
                  <span>{item.label}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={btnSecondary}
            disabled={all}
            onClick={() => {
              setTick(false);
              setOpen(true);
            }}
            data-bulk-open=""
          >
            Mark all 10 as checked…
          </button>
          <span className="text-caption text-cl-slate">“Approve” stays off until all 10 are ticked.</span>
        </div>
      )}

      <Dialog
        open={open}
        onOpenChange={(o) => setOpen(o)}
        variant="sheet"
        title="Mark all 10 as checked?"
        description="Only do this if you have checked every point against the official sources. Your name and the time are saved with this review."
      >
        <div className="flex flex-col gap-3" data-bulk-confirm="">
          <label htmlFor={`${uid}-tick`} className="flex min-h-12 cursor-pointer items-center gap-2.5 text-body-sm text-cl-charcoal">
            <input id={`${uid}-tick`} type="checkbox" className="size-5 accent-cl-blue" checked={tick} onChange={(e) => setTick(e.target.checked)} data-bulk-tick="" />I have checked all 10 points myself
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={btnPrimary}
              disabled={!canBulkCheck(tick)}
              onClick={() => {
                if (!canBulkCheck(tick)) return;
                onChange(new Set(CHECKLIST_ITEMS.map((i) => i.id)), true);
                setOpen(false);
              }}
              data-bulk-yes=""
            >
              Mark all checked
            </button>
          </div>
          <p className="text-caption text-cl-slate">The button turns on only after the box is ticked.</p>
        </div>
      </Dialog>
    </div>
  );
}
