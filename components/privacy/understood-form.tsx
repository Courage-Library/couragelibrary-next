"use client";

import { useState } from "react";
import Link from "next/link";
import { DELETE_CONFIRM_PATH, UNDERSTOOD_FIELD, UNDO_DAYS } from "@/lib/privacy/account-deletion";
import { DANGER_OUTLINE_CLASS, QUIET_CLASS } from "@/components/privacy/deletion-ui";
import { FieldError } from "@/components/forms/form-error";

/**
 * PRIVACY-1 screen 2's one tick, FORM-VALIDATION-STYLE (owner 24 Dec 2026): noValidate, so an unticked "Continue to
 * delete" shows OUR line under the tick (error style B, focus on the box) instead of the browser tooltip. Still a plain
 * GET form: the tick travels to the confirm screen as ?understood=1, and the confirm page and action still refuse
 * without it (unchanged).
 */
/** owner-approved with the screenshots, 24 Dec 2026 */
export const UNDERSTOOD_ERROR = "Tick the box to confirm you understand";

export function UnderstoodForm() {
  const [error, setError] = useState(false);
  return (
    <form
      action={DELETE_CONFIRM_PATH}
      method="get"
      noValidate
      onSubmit={(e) => {
        const box = e.currentTarget.elements.namedItem(UNDERSTOOD_FIELD) as HTMLInputElement;
        if (!box.checked) {
          e.preventDefault();
          setError(true);
          box.focus();
        }
      }}
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col gap-1.5">
        <label className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-control border px-3.5 py-3 text-body text-cl-charcoal ${error ? "border-cl-red ring-1 ring-cl-red" : "border-line"}`}>
          <input
            type="checkbox"
            name={UNDERSTOOD_FIELD}
            value="1"
            required
            aria-invalid={error || undefined}
            aria-describedby={error ? "understood-error" : undefined}
            onChange={(e) => e.target.checked && setError(false)}
            className={`mt-1 size-5 shrink-0 accent-cl-coral-text ${error ? "outline outline-2 outline-offset-2 outline-cl-red" : ""}`}
            data-understood=""
          />
          <span>I understand this can&apos;t be undone after {UNDO_DAYS} days</span>
        </label>
        {error && <FieldError id="understood-error">{UNDERSTOOD_ERROR}</FieldError>}
      </div>
      <button type="submit" className={DANGER_OUTLINE_CLASS} data-continue-delete="">
        Continue to delete
      </button>
      <Link href="/settings/privacy" className={QUIET_CLASS} data-keep-account="">
        Keep my account
      </Link>
    </form>
  );
}
